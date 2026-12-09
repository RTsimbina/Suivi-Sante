import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import {
  ligneAppelPourDate,
  MODES_APPEL_FONDS,
  PERIODICITES_APPEL_FONDS,
  type ModeCalculAppel,
  type ParametresAppelFonds,
  type PeriodiciteAppel,
} from "@/lib/appels-fonds-moteur";
import {
  PERIODICITE_CALCUL,
  depensesReellesParSocieteMois,
  parserParametres,
  repartirDepensesParPeriode,
} from "@/lib/appels-fonds-service";

// ─── Montant proposé à la CRÉATION d'un appel de fonds ──────────────────────
//
// GET /api/appels-fonds/parametrage/montant
//      ?societeId=…&dateAppel=YYYY-MM-DD
//      [&mode=&periodicite=]      ← couple choisi dans le formulaire
//      [&fondsRoulement=&tauxPourcent=&masseSalarialeTrimestrielle=]
//
// Calcule le montant de l'appel pour la PÉRIODE contenant la date d'appel,
// selon un des 5 couples canoniques (mode + périodicité) :
//   1. DEPENSE_MENSUELLE  / MENSUELLE     → dépenses réelles du mois
//   2. FONDS_ROULEMENT    / TRIMESTRIELLE → fondsRoulement du trimestre
//   3. BUDGET_ANNUEL      / SEMESTRIELLE  → budget annuel ÷ 2 (janv. + juil.)
//   4. DEPENSE_MENSUELLE  / TRIMESTRIELLE → cumul des dépenses du trimestre
//   5. FORMULE_SPECIFIQUE / MENSUELLE     → p % × masse salariale ÷ 3
//
// Sans couple explicite : le paramétrage SAUVEGARDÉ de la société est utilisé
// (avec sa date de début et son statut actif) ; défaut si aucun : dépenses
// réelles mensuelles. Avec couple explicite : le choix du formulaire prime
// (les garde-fous du paramétrage sauvegardé ne s'appliquent pas) et les
// paramètres numériques du formulaire écrasent ceux du paramétrage.

const PARAMETRES_NUMERIQUES = ['fondsRoulement', 'tauxPourcent', 'masseSalarialeTrimestrielle'] as const;

export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const societeId = searchParams.get('societeId');
    const dateAppel = searchParams.get('dateAppel');
    if (!societeId || !dateAppel) {
      return NextResponse.json({ erreur: 'societeId et dateAppel sont requis.' }, { status: 400 });
    }
    const date = `${dateAppel.slice(0, 10)}T00:00:00.000Z`;
    if (Number.isNaN(Date.parse(date))) {
      return NextResponse.json({ erreur: "dateAppel invalide (YYYY-MM-DD attendu)." }, { status: 400 });
    }
    const dAppel = new Date(date);

    const societe = await db.societe.findUnique({
      where: { id: societeId },
      include: {
        modeCalculAppelFonds: true,
        // Contrat ACTIF le plus récent : source du budget annuel (cas 3)
        contrats: { where: { statut: 'ACTIF' }, orderBy: { dateDebut: 'desc' }, take: 1 },
      },
    });
    if (!societe) {
      return NextResponse.json({ erreur: 'Société introuvable.' }, { status: 404 });
    }
    const sauvegarde = societe.modeCalculAppelFonds;

    // Couple (mode, périodicité) : choix explicite > paramétrage sauvegardé >
    // dépenses réelles mensuelles (défaut du modèle).
    const modeDemande = searchParams.get('mode');
    const periodiciteDemandee = searchParams.get('periodicite');
    const modeExplicite =
      !!modeDemande && MODES_APPEL_FONDS.includes(modeDemande as ModeCalculAppel);
    const mode = (
      modeExplicite ? modeDemande : sauvegarde && MODES_APPEL_FONDS.includes(sauvegarde.mode as ModeCalculAppel) ? sauvegarde.mode : 'DEPENSE_MENSUELLE'
    ) as ModeCalculAppel;
    const periodicite = (
      periodiciteDemandee && PERIODICITES_APPEL_FONDS.includes(periodiciteDemandee as PeriodiciteAppel)
        ? periodiciteDemandee
        : sauvegarde
          ? PERIODICITE_CALCUL[sauvegarde.periodicite] ?? 'MENSUELLE'
          : 'MENSUELLE'
    ) as PeriodiciteAppel;

    // Paramètres : sauvegarde (formule notamment) puis overrides numériques du formulaire
    const parametres: ParametresAppelFonds = {
      ...(sauvegarde ? parserParametres(sauvegarde.parametres) : {}),
    };
    for (const cle of PARAMETRES_NUMERIQUES) {
      const brut = searchParams.get(cle);
      if (brut !== null && brut !== '' && Number.isFinite(Number(brut))) {
        parametres[cle] = Number(brut);
      }
    }

    // Dépenses réelles de l'année de la date d'appel, réparties par période
    const annee = dAppel.getUTCFullYear();
    const depenses = await depensesReellesParSocieteMois(
      new Date(Date.UTC(annee, 0, 1)),
      new Date(Date.UTC(annee + 1, 0, 1))
    );

    const ligne = ligneAppelPourDate(
      {
        mode,
        periodicite,
        parametres,
        annee,
        budgetAnnuel: societe.contrats[0] ? Number(societe.contrats[0].budgetAnnuel) : undefined,
        depensesParPeriode: repartirDepensesParPeriode(depenses.get(societeId), periodicite),
        // Garde-fous du paramétrage SAUVEGARDÉ seulement (choix explicite du
        // formulaire = calcul ponctuel, non soumis à la date de début).
        dateDebut: !modeExplicite && sauvegarde?.dateDebut
          ? sauvegarde.dateDebut.toISOString().slice(0, 10)
          : undefined,
        actif: modeExplicite ? true : (sauvegarde?.actif ?? true),
      },
      dateAppel
    );
    if (!ligne) {
      return NextResponse.json(
        { erreur: 'Aucune période de calcul ne contient cette date.' },
        { status: 422 }
      );
    }

    return NextResponse.json({
      mode,
      periodicite,
      periode: { libelle: ligne.libelle, debut: ligne.debut, fin: ligne.fin },
      montant: ligne.montant,
      source: ligne.source,
      note: ligne.note ?? null,
      applicable: ligne.applicable,
    });
  } catch (error) {
    console.error('[APPELS_FONDS_MONTANT] Erreur GET:', error);
    return NextResponse.json({ erreur: "Erreur lors de l'opération." }, { status: 500 });
  }
}

