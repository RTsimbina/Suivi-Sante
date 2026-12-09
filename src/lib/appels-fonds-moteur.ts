// ─── Moteur de calcul des appels de fonds (paramétrage par société) ─────────
//
// Référentiel des 5 couples canoniques (mode + périodicité) de la table de
// paramétrage « Appels de fonds » :
//   1. DEPENSE_MENSUELLE  + MENSUELLE     → dépenses réelles du mois (12 appels variables)
//   2. FONDS_ROULEMENT    + TRIMESTRIELLE → fondsRoulement par trimestre (4 appels fixes)
//   3. BUDGET_ANNUEL      + SEMESTRIELLE  → budget annuel ÷ 2 (janv. + juil.)
//   4. DEPENSE_MENSUELLE  + TRIMESTRIELLE → cumul des dépenses du trimestre (4 appels variables)
//   5. FORMULE_SPECIFIQUE + MENSUELLE     → p % × masse salariale du trimestre ÷ 3 (12 appels)
//
// Le moteur est PUR (aucun accès Prisma) : il reçoit le paramétrage, le
// budget annuel du contrat actif et les dépenses réelles déjà agrégées par
// période. La couche API (route appels-fonds/parametrage) fait l'agrégation.
//
// Proratisation générique : une période de l'année couvre nbMois mois —
//   FONDS_ROULEMENT    → fondsRoulement × nbMois / 3  (référence trimestrielle)
//   BUDGET_ANNUEL      → budgetAnnuel   × nbMois / 12
//   FORMULE_SPECIFIQUE → taux % × masseSalarialeTrimestrielle × nbMois / 3
// Les couples canoniques en tirent exactement les montants de la table.
//
// Montants en nombres (aperçu de consultation) : l'écriture en base d'un
// appel de fonds reste en Decimal(18,2) côté route existante.

export const MODES_APPEL_FONDS = [
  'DEPENSE_MENSUELLE',
  'FONDS_ROULEMENT',
  'BUDGET_ANNUEL',
  'FORMULE_SPECIFIQUE',
] as const;
export type ModeCalculAppel = (typeof MODES_APPEL_FONDS)[number];

export const PERIODICITES_APPEL_FONDS = [
  'MENSUELLE',
  'TRIMESTRIELLE',
  'SEMESTRIELLE',
] as const;
export type PeriodiciteAppel = (typeof PERIODICITES_APPEL_FONDS)[number];

export const MOIS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
] as const;

/** Paramètres libres du mode de calcul (stockés en JSON dans ModeCalculAppelFonds). */
export interface ParametresAppelFonds {
  /** Cas 2 — fonds de roulement trimestriel (Ar). */
  fondsRoulement?: number;
  /** Cas 5 — libellé de la formule (ex : « 2 % masse salariale trimestrielle »). */
  formule?: string;
  /** Cas 5 — taux en % ; sinon extrait de la formule (« N % »). */
  tauxPourcent?: number;
  /** Cas 5 — masse salariale trimestrielle servant de base (Ar). */
  masseSalarialeTrimestrielle?: number;
}

/** Période de l'année de l'aperçu (mois 0-11, bornes inclusives). */
export interface PeriodeAppel {
  index: number;
  libelle: string;
  moisDebut: number;
  nbMois: number;
  debut: string;
  fin: string;
}

/** Découpe l'année selon la périodicité : 12 / 4 / 2 périodes. */
export function periodesPourAnnee(annee: number, periodicite: PeriodiciteAppel): PeriodeAppel[] {
  const nbMoisParPeriode = periodicite === 'MENSUELLE' ? 1 : periodicite === 'TRIMESTRIELLE' ? 3 : 6;
  const periodes: PeriodeAppel[] = [];
  for (let index = 0; index * nbMoisParPeriode < 12; index++) {
    const moisDebut = index * nbMoisParPeriode;
    const debut = new Date(Date.UTC(annee, moisDebut, 1));
    const fin = new Date(Date.UTC(annee, moisDebut + nbMoisParPeriode, 0)); // dernier jour inclus
    periodes.push({
      index,
      libelle: libellePeriode(periodicite, index, annee, moisDebut, nbMoisParPeriode),
      moisDebut,
      nbMois: nbMoisParPeriode,
      debut: debut.toISOString().slice(0, 10),
      fin: fin.toISOString().slice(0, 10),
    });
  }
  return periodes;
}

function libellePeriode(periodicite: PeriodiciteAppel, index: number, annee: number, moisDebut: number, nbMois: number): string {
  if (periodicite === 'MENSUELLE') return `${MOIS_FR[moisDebut]} ${annee}`;
  const moisFin = moisDebut + nbMois - 1;
  return `${periodicite === 'TRIMESTRIELLE' ? 'T' : 'S'}${index + 1} ${annee} (${MOIS_FR[moisDebut]}–${MOIS_FR[moisFin]})`;
}

/** Index de période d'un mois donné (0-11) selon la périodicité. */
export function indexPeriodeDepuisMois(mois: number, periodicite: PeriodiciteAppel): number {
  const nbMoisParPeriode = periodicite === 'MENSUELLE' ? 1 : periodicite === 'TRIMESTRIELLE' ? 3 : 6;
  return Math.floor(mois / nbMoisParPeriode);
}

/**
 * Extrait le taux en % d'une libellé de formule (« 2 % masse salariale
 * trimestrielle » → 2). Retourne null si aucun pourcentage n'est trouvé.
 */
export function extraireTauxPourcent(formule: string | undefined): number | null {
  if (!formule) return null;
  const m = formule.match(/(\d+(?:[.,]\d+)?)\s*%/);
  if (!m) return null;
  const taux = Number(m[1].replace(',', '.'));
  return Number.isFinite(taux) ? taux : null;
}

export interface EntreeCalendrierAppels {
  mode: ModeCalculAppel;
  periodicite: PeriodiciteAppel;
  parametres: ParametresAppelFonds;
  annee: number;
  /** Budget annuel du contrat ACTIF de la société (Ar) — cas 3. */
  budgetAnnuel?: number;
  /**
   * Dépenses réelles déjà agrégées PAR PÉRIODE de la périodicité
   * (index de période → somme des montants payés) — cas 1 et 4.
   */
  depensesParPeriode?: number[];
  /** ISO YYYY-MM-DD — les périodes finies avant ne génèrent pas d'appel. */
  dateDebut?: string;
  /** false → paramétrage inactif : aucun appel. */
  actif?: boolean;
}

export interface LigneCalendrierAppel {
  index: number;
  libelle: string;
  debut: string;
  fin: string;
  montant: number;
  /** Justification du montant (mode + paramètres appliqués). */
  source: string;
  applicable: boolean;
  note?: string;
}

export interface CalendrierAppels {
  lignes: LigneCalendrierAppel[];
  totalAnnuel: number;
  nombreAppels: number;
  notes: string[];
}

/** Arrondi au centime (les montants Ar sont affichés sans décimales côté UI). */
function arrondir(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Format fr-FR avec espaces normaux (les séparateurs insécables gênent tests/comparaisons). */
function fmt(n: number): string {
  return n.toLocaleString('fr-FR').replace(/[\u202F\u00A0]/g, ' ');
}

/**
 * Calcule le calendrier des appels de fonds d'une société pour l'année :
 * une ligne par période, le montant attendu, la justification et le total.
 */
export function calculerCalendrierAppels(entree: EntreeCalendrierAppels): CalendrierAppels {
  const { mode, periodicite, parametres, annee, budgetAnnuel, depensesParPeriode, dateDebut, actif } = entree;
  const periodes = periodesPourAnnee(annee, periodicite);
  const notes: string[] = [];
  const lignes: LigneCalendrierAppel[] = [];

  // Résolution des paramètres selon le mode (les notes expliquent les manques)
  let fonds = parametres.fondsRoulement;
  if (mode === 'FONDS_ROULEMENT' && !(fonds && fonds > 0)) {
    fonds = undefined;
    notes.push('fondsRoulement non renseigné — appels calculés à 0 jusqu\'au paramétrage');
  }
  let budget = budgetAnnuel;
  if (mode === 'BUDGET_ANNUEL' && !(budget && budget > 0)) {
    budget = undefined;
    notes.push('aucun contrat ACTIF avec budget annuel — appels calculés à 0');
  }
  let taux = parametres.tauxPourcent ?? extraireTauxPourcent(parametres.formule);
  if (mode === 'FORMULE_SPECIFIQUE' && taux === null) {
    notes.push('taux introuvable dans la formule (aucun « N % ») — appels calculés à 0');
    taux = 0;
  }
  const masseTrimestrielle = parametres.masseSalarialeTrimestrielle;
  if (mode === 'FORMULE_SPECIFIQUE' && !(masseTrimestrielle && masseTrimestrielle > 0)) {
    notes.push('masseSalarialeTrimestrielle non renseignée — appels calculés à 0 jusqu\'au paramétrage');
  }

  for (const periode of periodes) {
    let montant = 0;
    let source = '';
    switch (mode) {
      case 'DEPENSE_MENSUELLE': {
        const depenses = depensesParPeriode?.[periode.index] ?? 0;
        montant = arrondir(depenses);
        source = `Dépenses réelles de la période (${periode.nbMois === 1 ? 'mois' : periode.nbMois === 3 ? 'cumul trimestre' : 'cumul semestre'})`;
        break;
      }
      case 'FONDS_ROULEMENT': {
        montant = fonds ? arrondir((fonds * periode.nbMois) / 3) : 0;
        source = `Fonds de roulement ${fonds ? `${fmt(fonds)} Ar/trimestre` : 'non paramétré'}`;
        break;
      }
      case 'BUDGET_ANNUEL': {
        montant = budget ? arrondir((budget * periode.nbMois) / 12) : 0;
        source = `Budget annuel ${budget ? `${fmt(budget)} Ar proratisé` : 'non paramétré'}`;
        break;
      }
      case 'FORMULE_SPECIFIQUE': {
        montant = arrondir(((taux ?? 0) / 100) * (masseTrimestrielle ?? 0) * (periode.nbMois / 3));
        source = `${taux ?? 0} % × masse salariale trimestrielle${masseTrimestrielle ? ` (${fmt(masseTrimestrielle)} Ar)` : ''} — prorata ${periode.nbMois}/3`;
        break;
      }
    }

    const active = actif !== false;
    const dansPeriode = !dateDebut || periode.fin >= dateDebut;
    const applicable = active && dansPeriode;
    let note: string | undefined;
    if (!active) note = 'paramétrage inactif';
    else if (!dansPeriode) note = `avant activation (${dateDebut})`;
    if (!applicable) montant = 0;

    lignes.push({
      index: periode.index,
      libelle: periode.libelle,
      debut: periode.debut,
      fin: periode.fin,
      montant: applicable ? montant : 0,
      source,
      applicable,
      note,
    });
  }

  const lignesApplicables = lignes.filter((l) => l.applicable);
  return {
    lignes,
    totalAnnuel: arrondir(lignesApplicables.reduce((s, l) => s + l.montant, 0)),
    nombreAppels: lignesApplicables.length,
    notes,
  };
}

/**
 * Ligne de calendrier de la période CONTENANT la date d'appel : c'est le
 * montant proposé à la création d'un appel de fonds pour un couple
 * (mode, périodicité) choisi dans le formulaire.
 * Retourne null si aucune période ne contient la date (format invalide).
 */
export function ligneAppelPourDate(
  entree: EntreeCalendrierAppels,
  dateAppel: string
): LigneCalendrierAppel | null {
  const date = dateAppel.slice(0, 10);
  return calculerCalendrierAppels(entree).lignes.find(
    (ligne) => ligne.debut <= date && date <= ligne.fin
  ) ?? null;
}

/** Libellés lisibles des modes (UI + audit). */
export const LIBELLES_MODES: Record<ModeCalculAppel, string> = {
  DEPENSE_MENSUELLE: 'Dépenses réelles',
  FONDS_ROULEMENT: 'Fonds de roulement',
  BUDGET_ANNUEL: 'Budget annuel',
  FORMULE_SPECIFIQUE: 'Formule spécifique',
};

/** Libellés lisibles des périodicités (UI + audit). */
export const LIBELLES_PERIODICITES: Record<PeriodiciteAppel, string> = {
  MENSUELLE: 'Mensuelle',
  TRIMESTRIELLE: 'Trimestrielle',
  SEMESTRIELLE: 'Semestrielle',
};

/** Description canonique du couple (mode, périodicité) — cf. table de référence. */
export const DESCRIPTION_MODE: Record<ModeCalculAppel, string> = {
  DEPENSE_MENSUELLE: 'Appel sur les dépenses réelles de la période (mois ou cumul du trimestre)',
  FONDS_ROULEMENT: 'Montant fixe par trimestre (proratisé si autre périodicité)',
  BUDGET_ANNUEL: 'Budget annuel du contrat réparti par périodicité (janv. + juil. en semestriel)',
  FORMULE_SPECIFIQUE: 'Taux % × masse salariale trimestrielle, proratisé sur la période',
};
