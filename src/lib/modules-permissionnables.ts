/**
 * modules-permissionnables.ts — Modules soumis à la matrice des accès (PUR).
 * ────────────────────────────────────────────────────────────────────────────
 * Liste canonique des modules (clés de vue) qui peuvent recevoir une
 * permission individuelle par utilisateur (4 niveaux) posée par
 * l'Administrateur système. Partagé par :
 *   - le serveur (src/lib/permissions-utilisateur.ts : validation, défauts) ;
 *   - l'éditeur de matrice (vue « Accès & Permissions », ADMINISTRATEUR) ;
 *   - la coque (src/app/page.tsx : filtrage des menus).
 *
 * MODULE PUR : aucun import Node (db, fs…), importable côté client ET Edge.
 * Les clés sont les mêmes que les vues de l'URL (/?vue=<clé>).
 * Les espaces personnels (profil, ma-performance) et les portails externes
 * (isolation par liaison serveur) ne sont PAS permissionnables : ils gardent
 * leur logique propre, hors matrice.
 */

export type NiveauPermission = 'AUCUN' | 'CONSULTATION' | 'MODIFICATION' | 'ADMINISTRATION';

/** Ordre croissant des niveaux : AUCUN < CONSULTATION < MODIFICATION < ADMINISTRATION. */
export const ORDRE_NIVEAU: Record<NiveauPermission, number> = {
  AUCUN: 0,
  CONSULTATION: 1,
  MODIFICATION: 2,
  ADMINISTRATION: 3,
};

/** Niveau supérieur ou égal (a >= b). */
export function niveauAuMoins(a: NiveauPermission, b: NiveauPermission): boolean {
  return ORDRE_NIVEAU[a] >= ORDRE_NIVEAU[b];
}

export const NIVEAUX_PERMISSION: NiveauPermission[] = ['AUCUN', 'CONSULTATION', 'MODIFICATION', 'ADMINISTRATION'];

/** Libellés du cahier des charges (§1.1 — quatre niveaux de permission). */
export const NIVEAU_LABELS: Record<NiveauPermission, string> = {
  AUCUN: 'Aucun accès',
  CONSULTATION: 'Consultation',
  MODIFICATION: 'Consultation et modification',
  ADMINISTRATION: 'Administration',
};

export interface ModulePermissionnable {
  /** Clé de vue canonique (paramètre d'URL ?vue=). */
  key: string;
  /** Libellé affiché (identique au menu de navigation). */
  label: string;
  /** Section du menu (pour grouper la matrice comme la navigation). */
  section: string;
}

/**
 * Les 18 modules permissionnables — mêmes clés et libellés que la navigation
 * (src/app/page.tsx allNavItems). Toute évolution du menu doit y être répercutée
 * (garanti par le test permissions-utilisateur.test.ts).
 */
export const MODULES_PERMISSIONNABLES: ModulePermissionnable[] = [
  { key: 'direction', label: 'Direction Générale', section: 'PILOTAGE' },
  { key: 'dossiers', label: 'Table des Dossiers', section: 'PILOTAGE' },
  { key: 'import', label: 'Accueil', section: 'TRAITEMENT' },
  { key: 'technique', label: 'Service Technique', section: 'TRAITEMENT' },
  { key: 'comptabilite', label: 'Comptabilité', section: 'TRAITEMENT' },
  { key: 'reporting', label: 'Reporting', section: 'FINANCE' },
  { key: 'assures', label: 'Assurés', section: 'GESTION' },
  { key: 'prestataires', label: 'Prestataires', section: 'GESTION' },
  { key: 'societes', label: 'Sociétés Client', section: 'GESTION' },
  { key: 'sante', label: 'Contrôle Santé', section: 'SANTE' },
  { key: 'utilisateurs', label: 'Gestion Utilisateurs', section: 'CONFIGURATION' },
  { key: 'permissions', label: 'Accès & Permissions', section: 'CONFIGURATION' },
  { key: 'configuration', label: 'Configuration Bots', section: 'CONFIGURATION' },
  { key: 'journal', label: 'Journal de Bord', section: 'CONFIGURATION' },
  { key: 'kpi-collaborateurs', label: 'KPI – Performance Collaborateurs', section: 'CONFIGURATION' },
  { key: 'ia', label: 'Intelligence IA', section: 'IA' },
  { key: 'chat', label: 'Assistant IA', section: 'IA' },
  { key: 'portail', label: 'Portail Client', section: 'CLIENT' },
  { key: 'aide', label: 'Aide & Prise en main', section: 'AIDE' },
];

/** Vérifie qu'une clé de vue est permissionnable. */
export function estModulePermissionnable(key: string): boolean {
  return MODULES_PERMISSIONNABLES.some(m => m.key === key);
}

// ─── Plafonds par rôle (honnêteté de l'éditeur) ──────────────────────────────
// Une surcharge ne peut JAMAIS accorder plus que ce que le pare-feu Edge
// (api-permissions) laisse passer pour le rôle : l'éditeur désactive les
// niveaux au-dessus du plafond avec un explicite « hors périmètre du rôle ».
// Aucun module sans API n'est plafonné au-delà de MODIFICATION (l'effet est
// alors la visibilité du menu — ex. Aide & Prise en main).

const C: NiveauPermission = 'CONSULTATION';
const MOD: NiveauPermission = 'MODIFICATION';

export const PLAFONDS_PAR_ROLE: Record<string, Record<string, NiveauPermission>> = {
  ADMINISTRATEUR: {}, // vide = ADMINISTRATION partout (branche par défaut)
  DIRECTION_GENERALE: {
    direction: C, dossiers: C, import: C, technique: C, comptabilite: C,
    reporting: C, assures: C, prestataires: C, societes: C, sante: C,
    journal: C, 'kpi-collaborateurs': C, ia: C, chat: C,
    utilisateurs: 'ADMINISTRATION', // baseline Edge complète (écritures possibles sur surcharge)
    aide: MOD,
    permissions: 'AUCUN', configuration: 'AUCUN', portail: 'AUCUN',
  },
  RESPONSABLE_SERVICE: {
    'kpi-collaborateurs': C, aide: MOD,
  },
  ACCUEIL: {
    import: MOD, dossiers: MOD, societes: MOD, sante: MOD,
    direction: C, technique: C, assures: C, prestataires: C,
    portail: C, ia: C, chat: C, aide: MOD,
    comptabilite: 'AUCUN', reporting: 'AUCUN', utilisateurs: 'AUCUN',
    permissions: 'AUCUN', configuration: 'AUCUN', journal: 'AUCUN',
  },
  TECHNIQUE: {
    technique: MOD, dossiers: MOD, assures: MOD, prestataires: MOD,
    societes: MOD, sante: MOD,
    direction: C, comptabilite: C, portail: C, ia: C, chat: C, aide: MOD,
    import: 'AUCUN', reporting: 'AUCUN', utilisateurs: 'AUCUN',
    permissions: 'AUCUN', configuration: 'AUCUN', journal: 'AUCUN',
  },
  COMPTABILITE: {
    comptabilite: MOD, reporting: MOD, dossiers: MOD, societes: MOD,
    direction: C, technique: C, assures: C, prestataires: C, sante: C,
    portail: C, ia: C, chat: C, aide: MOD,
    import: 'AUCUN', utilisateurs: 'AUCUN', permissions: 'AUCUN',
    configuration: 'AUCUN', journal: 'AUCUN',
  },
  SANTE: {
    sante: MOD, dossiers: MOD,
    assures: C, prestataires: C, societes: C, technique: C,
    portail: C, ia: C, chat: C, aide: MOD,
    direction: 'AUCUN', import: 'AUCUN', comptabilite: 'AUCUN',
    reporting: 'AUCUN', utilisateurs: 'AUCUN', permissions: 'AUCUN',
    configuration: 'AUCUN', journal: 'AUCUN',
  },
};

/**
 * Plafond EFFECTIF d'un rôle sur un module : niveau maximal que le pare-feu
 * Edge autorisera, même si une surcharge plus haute est enregistrée.
 * Rôles inconnus / non listés → AUCUN (fail-closed).
 */
export function plafondRole(role: string, vue: string): NiveauPermission {
  if (role === 'ADMINISTRATEUR') return 'ADMINISTRATION';
  return PLAFONDS_PAR_ROLE[role]?.[vue] ?? 'AUCUN';
}
