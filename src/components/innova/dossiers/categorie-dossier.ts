/**
 * Présentation de la catégorie de règlement TP/RD — source unique partagée
 * par l'en-tête du détail dossier et la Table des Dossiers.
 *
 * Cartographie fonctionnelle :
 *   TP – Tiers payant / Règlement prestataire : MCI Care règle directement
 *        le prestataire de santé ;
 *   RD – Remboursement direct / Remboursement assuré : l'assuré avance les
 *        frais médicaux et MCI Care lui rembourse la part couverte.
 * Les valeurs et libellés officiels viennent du référentiel
 * CATEGORIES_DOSSIER (lib/referentiels) ; ce module n'ajoute que le code
 * court (TP/RD), les couleurs de badge (distinctes des couleurs de statut)
 * et le title explicatif.
 */
import { CATEGORIES_DOSSIER } from '@/lib/referentiels';

export interface CategorieDossierUi {
  /** Valeur technique (REMBOURSEMENT_ASSURE | REGLEMENT_PRESTATAIRE). */
  valeur: string;
  /** Libellé officiel du référentiel. */
  label: string;
  /** Code court affiché (vocabulaire de la cartographie). */
  code: string;
  /** Classes Tailwind du badge — dark-mode-safe. */
  badge: string;
  /** Infobulle explicative du circuit de règlement. */
  title: string;
}

/** Codes courts du vocabulaire cartographie (TP / RD). */
const CODES: Record<string, string> = {
  REGLEMENT_PRESTATAIRE: 'TP',
  REMBOURSEMENT_ASSURE: 'RD',
};

const BADGES: Record<string, string> = {
  REGLEMENT_PRESTATAIRE:
    'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
  REMBOURSEMENT_ASSURE:
    'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
};

const TITLES: Record<string, string> = {
  REGLEMENT_PRESTATAIRE:
    'Tiers payant — MCI Care règle directement le prestataire de santé',
  REMBOURSEMENT_ASSURE:
    'Remboursement direct — l\'assuré avance les frais et est remboursé de la part couverte',
};

/** Config UI d'une catégorie, ou undefined si valeur inconnue/null. */
export function categorieDossierUi(
  valeur: string | null | undefined
): CategorieDossierUi | undefined {
  if (!valeur) return undefined;
  const ref = CATEGORIES_DOSSIER.find((c) => c.valeur === valeur);
  if (!ref || !CODES[valeur]) return undefined;
  return {
    valeur,
    label: ref.label,
    code: CODES[valeur],
    badge: BADGES[valeur],
    title: TITLES[valeur],
  };
}
