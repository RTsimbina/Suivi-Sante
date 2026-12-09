import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  calculerCalendrierAppels,
  indexPeriodeDepuisMois,
  MODES_APPEL_FONDS,
  type CalendrierAppels,
  type ModeCalculAppel,
  type ParametresAppelFonds,
  type PeriodiciteAppel,
} from "@/lib/appels-fonds-moteur";

// ─── Service « appels de fonds » : sources de données du calcul ─────────────
// Partagé par les DEUX routes du paramétrage :
//   • /api/appels-fonds/parametrage        → aperçu annuel par société ;
//   • /api/appels-fonds/parametrage/montant → montant proposé à la création
//     d'un appel pour la période contenant sa date (5 couples canoniques).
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
export const PERIODICITE_CALCUL: Record<string, PeriodiciteAppel> = {
  MENSUELLE: 'MENSUELLE',
  TRIMESTRIELLE: 'TRIMESTRIELLE',
  SEMESTRIELLE: 'SEMESTRIELLE',
  PERSONNALISEE: 'MENSUELLE',
};

export function parserParametres(brut: string | null | undefined): ParametresAppelFonds {
  if (!brut) return {};
  try {
    const objet = JSON.parse(brut);
    return objet && typeof objet === 'object' ? (objet as ParametresAppelFonds) : {};
  } catch {
    return {};
  }
}

export type SocieteAvecParametrage = {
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

/** Somme des montants PAYÉS par société et par mois (dépenses réelles). */
export async function depensesReellesParSocieteMois(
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

/** Répartit les dépenses mensuelles d'une société par période de calcul. */
export function repartirDepensesParPeriode(
  parMois: Map<number, number> | undefined,
  periodicite: PeriodiciteAppel
): number[] {
  const nbMoisParPeriode =
    periodicite === 'MENSUELLE' ? 1 : periodicite === 'TRIMESTRIELLE' ? 3 : 6;
  const depensesParPeriode = new Array<number>(12 / nbMoisParPeriode).fill(0);
  for (const [mois, total] of parMois ?? []) {
    depensesParPeriode[indexPeriodeDepuisMois(mois, periodicite)] += total;
  }
  return depensesParPeriode;
}

/** Aperçu calculé pour une société (null si non paramétrée ou mode inconnu). */
export function apercuSociete(
  societe: SocieteAvecParametrage,
  annee: number,
  depenses: Map<string, Map<number, number>>
): CalendrierAppels | null {
  const parametrage = societe.modeCalculAppelFonds;
  if (!parametrage) return null;
  const mode = parametrage.mode as ModeCalculAppel;
  if (!MODES_APPEL_FONDS.includes(mode)) return null;
  const periodicite = PERIODICITE_CALCUL[parametrage.periodicite] ?? 'MENSUELLE';

  return calculerCalendrierAppels({
    mode,
    periodicite,
    parametres: parserParametres(parametrage.parametres),
    annee,
    budgetAnnuel: societe.contrats[0] ? Number(societe.contrats[0].budgetAnnuel) : undefined,
    depensesParPeriode: repartirDepensesParPeriode(depenses.get(societe.id), periodicite),
    dateDebut: parametrage.dateDebut ? parametrage.dateDebut.toISOString().slice(0, 10) : undefined,
    actif: parametrage.actif,
  });
}

export function serialiserParametrage(
  parametrage: NonNullable<SocieteAvecParametrage['modeCalculAppelFonds']> & { id?: string }
) {
  return {
    id: parametrage.id,
    mode: parametrage.mode,
    periodicite: parametrage.periodicite,
    parametres: parserParametres(parametrage.parametres),
    dateDebut: parametrage.dateDebut ? parametrage.dateDebut.toISOString().slice(0, 10) : null,
    actif: parametrage.actif,
  };
}
