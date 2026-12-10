/**
 * ─── Filtres de la Table des Dossiers — état d'URL ─────────────────────────
 *
 * Les filtres de la table principale (recherche, statut, urgents seuls,
 * catégorie TP/RD, page) vivent dans l'URL — même convention que la vue
 * (?vue=), l'onglet (?onglet=) et la période (?periodeMode=...) :
 *
 *   /?vue=dossiers&statut=REGLE&urgents=1&categorie=REMBOURSEMENT_ASSURE&q=...&page=2
 *
 * Après F5/Ctrl+R, retour arrière ou partage de lien, les filtres affichés
 * sont ceux de l'URL : ils ne « reviennent plus à leur état initial » à
 * l'actualisation. Fonctions PURES (testées) — aucun appel React.
 *
 * URL propre : un filtre à sa valeur par défaut n'écrit PAS de paramètre ;
 * un paramètre inconnu/invalide retombe sur le défaut sans être réécrit
 * (pas de boucle de correction).
 * ────────────────────────────────────────────────────────────────────────── */

import { DOSSIER_STATUT_VALEURS } from './statuts';

/** Catégories de règlement admises dans l'URL (référentiel TP/RD). */
const CATEGORIES_URL = ['REGLEMENT_PRESTATAIRE', 'REMBOURSEMENT_ASSURE'] as const;

/** Clés de paramètres d'URL possédées par ce module (miroir et purge). */
export const CLES_FILTRES_DOSSIERS = ['q', 'statut', 'urgents', 'categorie', 'page'] as const;

/** Lecture seule des paramètres d'URL (useSearchParams de Next.js ou URLSearchParams). */
type ParamsLecture = Pick<URLSearchParams, 'get' | 'toString'>;

export interface FiltresDossiersUrl {
  /** Recherche effective (requête envoyée à l'API, propagée avec debounce). */
  recherche: string;
  /** Statut filtré ('' = tous). */
  statut: string;
  /** Priorité URGENTE uniquement. */
  urgentsSeuls: boolean;
  /** Catégorie de règlement TP/RD ('' = toutes). */
  categorie: string;
  /** Page courante (≥ 1). */
  page: number;
}

/** Défaut fonctionnel : tous les dossiers, page 1. */
export const FILTRES_DOSSIERS_DEFAUT: FiltresDossiersUrl = {
  recherche: '',
  statut: '',
  urgentsSeuls: false,
  categorie: '',
  page: 1,
};

/**
 * Lit les filtres depuis les paramètres d'URL. Chaque champ inconnu, invalide
 * ou hors référentiel retombe sur son défaut (fail-safe) sans jamais lever.
 */
export function paramsVersFiltresDossiers(
  searchParams: ParamsLecture,
): FiltresDossiersUrl {
  const q = searchParams.get('q') ?? '';
  const statutBrut = searchParams.get('statut') ?? '';
  const urgentsBrut = searchParams.get('urgents');
  const categorieBrut = searchParams.get('categorie') ?? '';
  const pageBrute = searchParams.get('page');

  const pageNombre = pageBrute === null ? NaN : parseInt(pageBrute, 10);

  return {
    recherche: q,
    // Hors référentiel → tous les statuts (jamais un statut inventé).
    statut: (DOSSIER_STATUT_VALEURS as readonly string[]).includes(statutBrut)
      ? statutBrut
      : '',
    // Seul '1' active le filtre urgent (pas 'true', pas 'oui'...).
    urgentsSeuls: urgentsBrut === '1',
    categorie: (CATEGORIES_URL as readonly string[]).includes(categorieBrut)
      ? categorieBrut
      : '',
    page: Number.isInteger(pageNombre) && pageNombre >= 1 && pageNombre <= 10000
      ? pageNombre
      : 1,
  };
}

/**
 * Sérialise les filtres en paires de paramètres d'URL. Les valeurs par
 * défaut sont omises (URL propre) ; l'ordre des clés est stable pour que la
 * comparaison d'URL (éviter les router.replace superflus) reste fiable.
 */
export function filtresDossiersVersParams(
  filtres: FiltresDossiersUrl,
): [string, string][] {
  const paires: [string, string][] = [];
  if (filtres.recherche) paires.push(['q', filtres.recherche]);
  if (filtres.statut) paires.push(['statut', filtres.statut]);
  if (filtres.urgentsSeuls) paires.push(['urgents', '1']);
  if (filtres.categorie) paires.push(['categorie', filtres.categorie]);
  if (filtres.page !== FILTRES_DOSSIERS_DEFAUT.page) {
    paires.push(['page', String(filtres.page)]);
  }
  return paires;
}

/**
 * Compose l'URL cible : supprime les clés du module, puis applique les
 * filtres fournis, en conservant TOUS les autres paramètres (vue, onglet,
 * periodeMode...). Fonction pure — l'appelant décide de router.replace/push.
 */
export function urlAvecFiltresDossiers(
  searchParams: ParamsLecture,
  filtres: FiltresDossiersUrl,
  pathname: string,
): string {
  const params = new URLSearchParams(searchParams.toString());
  for (const cle of CLES_FILTRES_DOSSIERS) params.delete(cle);
  for (const [cle, valeur] of filtresDossiersVersParams(filtres)) {
    params.set(cle, valeur);
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}
