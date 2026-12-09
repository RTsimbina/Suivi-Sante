import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { logParametreChange, getUserInfoFromRequest } from "@/lib/audit-log";
import { parseJsonBody } from "@/lib/validation/parse";
import { parametrageAppelFondsSchema } from "@/lib/validation";
import {
  calculerCalendrierAppels,
  indexPeriodeDepuisMois,
  MODES_APPEL_FONDS,
  PERIODICITES_APPEL_FONDS,
  type CalendrierAppels,
  type ModeCalculAppel,
  type ParametresAppelFonds,
  type PeriodiciteAppel,
} from "@/lib/appels-fonds-moteur";

// ─── Paramétrage des appels de fonds (mode de calcul par société) ───────────
//
// GET  ?annee=2026 → pour chaque société ACTIVE : son paramétrage (s'il
//      existe), le budget annuel de son contrat ACTIF le plus récent et
//      l'APERÇU calculé (calendrier des appels de l'année, montants par
//      période selon le mode — cf. moteur appels-fonds-moteur.ts).
//
// PUT  { societeId, mode, periodicite, parametres, dateDebut?, actif?, annee? }
//      → upsert du paramétrage (societeId unique) + audit + aperçu recalculé.
//
// Sources des montants :
//   • dépenses réelles (modes DEPENSE_MENSUELLE) : SUM(Dossier.montantPaye)
//     par société et par mois (datePaiement dans l'année) — agrégat SQL ;
//   • budget annuel (mode BUDGET_ANNUEL) : Contrat ACTIF de la société ;
//   • fonds de roulement / formule (FONDS_ROULEMENT, FORMULE_SPECIFIQUE) :
//     paramètres du paramétrage.
// Périodicité « PERSONNALISEE » (ancienne valeur admissible en base) : les
// périodicités calculables sont MENSUELLE/TRIMESTRIELLE/SEMESTRIELLE — un
// paramétrage PERSONNALISEE est calculé en MENSUELLE (défaut du modèle).

/** Périodicités calculables ; PERSONNALISEE retombe sur MENSUELLE. */
const PERIODICITE_CALCUL: Record<string, PeriodiciteAppel> = {
  MENSUELLE: 'MENSUELLE',
  TRIMESTRIELLE: 'TRIMESTRIELLE',
  SEMESTRIELLE: 'SEMESTRIELLE',
  PERSONNALISEE: 'MENSUELLE',
};

function parserParametres(brut: string | null | undefined): ParametresAppelFonds {
  if (!brut) return {};
  try {
    const objet = JSON.parse(brut);
    return objet && typeof objet === 'object' ? (objet as ParametresAppelFonds) : {};
  } catch {
    return {};
  }
}

function anneeDepuisRequest(request: NextRequest): number {
  const brut = new URL(request.url).searchParams.get('annee');
  const annee = Number(brut);
  return Number.isInteger(annee) && annee >= 2000 && annee <= 2100
    ? annee
    : new Date().getFullYear();
}

/** Somme des montants PAYÉS par société et par mois (dépenses réelles). */
async function depensesReellesParSocieteMois(
  debutAnnee: Date,
  finAnnee: Date
): Promise<Map<string, Map<number, number>>> {
  const lignes =
    await db.$queryRaw<{ societeId: string; mois: Date; total: Prisma.Decimal | string | number }[]>`
      SELECT "societeId", date_trunc('month', "datePaiement") AS mois,
             SUM("montantPaye") AS total
      FROM "Dossier"
      WHERE "montantPaye" IS NOT NULL
        AND "datePaiement" >= ${debutAnnee}
        AND "datePaiement" < ${finAnnee}
      GROUP BY "societeId", 1`;
  const parSociete = new Map<string, Map<number, number>>();
  for (const ligne of lignes) {
    const mois = ligne.mois.getUTCMonth();
    const total = Number(ligne.total);
    const parMois = parSociete.get(ligne.societeId) ?? new Map<number, number>();
    parMois.set(mois, (parMois.get(mois) ?? 0) + total);
    parSociete.set(ligne.societeId, parMois);
  }
  return parSociete;
}

type SocieteAvecParametrage = {
  id: string;
  nom: string;
  modeCalculAppelFonds: {
    mode: string;
    periodicite: string;
    parametres: string;
    dateDebut: Date | null;
    actif: boolean;
  } | null;
  contrats: { budgetAnnuel: Prisma.Decimal }[];
};

/** Aperçu calculé pour une société (null si non paramétrée ou mode inconnu). */
function apercuSociete(
  societe: SocieteAvecParametrage,
  annee: number,
  depenses: Map<string, Map<number, number>>
): CalendrierAppels | null {
  const parametrage = societe.modeCalculAppelFonds;
  if (!parametrage) return null;
  const mode = parametrage.mode as ModeCalculAppel;
  if (!MODES_APPEL_FONDS.includes(mode)) return null;
  const periodicite = PERIODICITE_CALCUL[parametrage.periodicite] ?? 'MENSUELLE';

  // Dépenses réelles réparties par période de la périodicité
  const parMois = depenses.get(societe.id) ?? new Map<number, number>();
  const depensesParPeriode = new Array<number>(12 / (periodicite === 'MENSUELLE' ? 1 : periodicite === 'TRIMESTRIELLE' ? 3 : 6)).fill(0);
  for (const [mois, total] of parMois) {
    depensesParPeriode[indexPeriodeDepuisMois(mois, periodicite)] += total;
  }

  return calculerCalendrierAppels({
    mode,
    periodicite,
    parametres: parserParametres(parametrage.parametres),
    annee,
    budgetAnnuel: societe.contrats[0] ? Number(societe.contrats[0].budgetAnnuel) : undefined,
    depensesParPeriode,
    dateDebut: parametrage.dateDebut ? parametrage.dateDebut.toISOString().slice(0, 10) : undefined,
    actif: parametrage.actif,
  });
}

function serialiserParametrage(parametrage: NonNullable<SocieteAvecParametrage['modeCalculAppelFonds']> & { id?: string }) {
  return {
    id: parametrage.id,
    mode: parametrage.mode,
    periodicite: parametrage.periodicite,
    parametres: parserParametres(parametrage.parametres),
    dateDebut: parametrage.dateDebut ? parametrage.dateDebut.toISOString().slice(0, 10) : null,
    actif: parametrage.actif,
  };
}

export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const annee = anneeDepuisRequest(request);

    const societes = await db.societe.findMany({
      where: { actif: true },
      include: {
        modeCalculAppelFonds: true,
        // Contrat ACTIF le plus récent : source du budget annuel (cas 3)
        contrats: { where: { statut: 'ACTIF' }, orderBy: { dateDebut: 'desc' }, take: 1 },
      },
      orderBy: { nom: 'asc' },
    });
    const depenses = await depensesReellesParSocieteMois(
      new Date(Date.UTC(annee, 0, 1)),
      new Date(Date.UTC(annee + 1, 0, 1))
    );

    const resultats = societes.map((societe) => ({
      societe: { id: societe.id, nom: societe.nom },
      budgetAnnuelContratActif: societe.contrats[0] ? Number(societe.contrats[0].budgetAnnuel) : null,
      parametrage: societe.modeCalculAppelFonds ? serialiserParametrage(societe.modeCalculAppelFonds) : null,
      apercu: apercuSociete(societe, annee, depenses),
    }));

    return NextResponse.json({ annee, societes: resultats });
  } catch (error) {
    console.error('[APPELS_FONDS_PARAMETRAGE] Erreur GET:', error);
    return NextResponse.json({ erreur: "Erreur lors de l'opération." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const parsed = await parseJsonBody(request, parametrageAppelFondsSchema);
    if (!parsed.success) return parsed.response;
    const { societeId, mode, periodicite, parametres, dateDebut, actif, annee: anneeApercu } = parsed.data;
    const { nom: userName, id: userId } = await getUserInfoFromRequest(request);

    const societe = await db.societe.findUnique({
      where: { id: societeId },
      include: {
        modeCalculAppelFonds: true,
        // Contrat ACTIF le plus récent : source du budget annuel de l'aperçu
        contrats: { where: { statut: 'ACTIF' }, orderBy: { dateDebut: 'desc' }, take: 1 },
      },
    });
    if (!societe) {
      return NextResponse.json({ erreur: 'Société introuvable.' }, { status: 404 });
    }

    const data = {
      mode,
      periodicite,
      parametres: JSON.stringify(parametres),
      dateDebut: dateDebut ?? null,
      actif,
    };
    const ancien = societe.modeCalculAppelFonds;

    // societeId est @unique → upsert direct (aucune course d'écriture : une
    // seule ligne de paramétrage par société).
    const parametrage = await db.modeCalculAppelFonds.upsert({
      where: { societeId },
      create: { societeId, ...data },
      update: data,
    });

    await logParametreChange({
      entite: 'ModeCalculAppelFonds',
      entiteId: parametrage.id,
      champ: 'PARAMETRAGE_APPEL_FONDS',
      ancienneValeur: ancien
        ? JSON.stringify({
            mode: ancien.mode,
            periodicite: ancien.periodicite,
            parametres: ancien.parametres,
            dateDebut: ancien.dateDebut?.toISOString() ?? null,
            actif: ancien.actif,
          })
        : null,
      nouvelleValeur: JSON.stringify({
        mode: data.mode,
        periodicite: data.periodicite,
        parametres: data.parametres,
        dateDebut: data.dateDebut?.toISOString() ?? null,
        actif: data.actif,
      }),
      modifiePar: userName,
      modifieParId: userId,
      objet: `Mode de calcul des appels de fonds — ${societe.nom}`,
      societeId,
      module: 'Appels de fonds',
      motif: 'Paramétrage du mode de calcul des appels de fonds',
      request,
    });

    // Aperçu immédiat sur la société modifiée (annee du corps ou année courante)
    const annee = anneeApercu ?? new Date().getFullYear();
    const societeComplete: SocieteAvecParametrage = {
      id: societe.id,
      nom: societe.nom,
      modeCalculAppelFonds: {
        mode: parametrage.mode,
        periodicite: parametrage.periodicite,
        parametres: parametrage.parametres,
        dateDebut: parametrage.dateDebut,
        actif: parametrage.actif,
      },
      contrats: societe.contrats.map((c) => ({ budgetAnnuel: c.budgetAnnuel })),
    };
    const depenses = await depensesReellesParSocieteMois(
      new Date(Date.UTC(annee, 0, 1)),
      new Date(Date.UTC(annee + 1, 0, 1))
    );

    return NextResponse.json({
      parametrage: serialiserParametrage(societeComplete.modeCalculAppelFonds!),
      apercu: apercuSociete(societeComplete, annee, depenses),
    });
  } catch (error) {
    console.error('[APPELS_FONDS_PARAMETRAGE] Erreur PUT:', error);
    return NextResponse.json({ erreur: "Erreur lors de l'opération." }, { status: 500 });
  }
}
