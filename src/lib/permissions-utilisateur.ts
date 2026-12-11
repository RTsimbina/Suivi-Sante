/**
 * permissions-utilisateur.ts — Matrice d'accès par utilisateur (serveur).
 * ────────────────────────────────────────────────────────────────────────────
 * Formalisation des DEUX NIVEAUX D'ADMINISTRATION (cahier des charges) :
 *   - ADMINISTRATEUR : administration technique et fonctionnelle globale ;
 *   - DIRECTION_GENERALE : vision transversale en consultation (+ aide éditable).
 *
 * Chaque utilisateur interne peut recevoir, module par module, un NIVEAU :
 *   AUCUN (vue masquée) < CONSULTATION < MODIFICATION < ADMINISTRATION.
 * Absence de surcharge = héritage du RÔLE (niveauDefautRole) : aucun
 * changement de comportement pour les comptes existants.
 *
 * APPLICATION SERVEUR (règle 5 du cahier) : la couche est branchée dans
 * src/lib/authorize.ts (routes qui appellent checkAuth) — le middleware Edge
 * conserve sa garde de rôle (readOnly DG), la matrice raffine ensuite :
 *   - RESTRICTION : AUCUN ou CONSULTATION retirent des droits que le rôle
 *     aurait eus (retrait immédiat — cache invalidé à l'écriture) ;
 *   - EXTENSION : uniquement là où le Edge laisse passer le rôle (ex. DG sur
 *     /api/utilisateurs, posé en baseline complète) — jamais de contournement
 *     des gardes Edge pour les autres rôles.
 *
 * Journalisation : chaque écriture passe par logAuditOperation (Journal de
 * Bord). Ce module porte la logique et l'accès Prisma ; les constantes pures
 * vivent dans modules-permissionnables.ts (client-safe).
 * ────────────────────────────────────────────────────────────────────────── */

import { db } from './db';
import type { NiveauPermission } from './modules-permissionnables';
import { ORDRE_NIVEAU, niveauAuMoins } from './modules-permissionnables';

export type { NiveauPermission };

// ─── Défauts par rôle (héritage) ─────────────────────────────────────────────
// TABLE DE VÉRITÉ dérivée du cahier des charges ET de la baseline Edge
// (API_PERMISSIONS) : un défaut ne peut JAMAIS être INFÉRIEUR à ce que la
// baseline autorise pour ce rôle sur ce module (invariant testé dans
// permissions-utilisateur.test.ts — sinon un compte existant perdrait
// l'accès à une API qui lui est ouverte aujourd'hui).

const TOUS: NiveauPermission = 'ADMINISTRATION';
const C: NiveauPermission = 'CONSULTATION';
const M: NiveauPermission = 'MODIFICATION';

/** Niveau par défaut pour un rôle × module. 'AUCUN' si non listé. */
export function niveauDefautRole(role: string, vue: string): NiveauPermission {
  const defauts = DEFAUTS_PAR_ROLE[role];
  return defauts?.[vue] ?? 'AUCUN';
}

const DEFAUTS_PAR_ROLE: Record<string, Partial<Record<string, NiveauPermission>>> = {
  // ─── Administrateur système : administration complète de la plateforme ──
  ADMINISTRATEUR: {
    direction: TOUS,
    dossiers: TOUS,
    import: TOUS,
    technique: TOUS,
    comptabilite: TOUS,
    reporting: TOUS,
    assures: TOUS,
    prestataires: TOUS,
    societes: TOUS,
    sante: TOUS,
    utilisateurs: TOUS,
    permissions: TOUS,
    configuration: TOUS,
    journal: TOUS,
    'kpi-collaborateurs': TOUS,
    ia: TOUS,
    chat: TOUS,
    portail: TOUS,
    aide: TOUS,
  },
  // ─── Direction Générale : vision transversale en consultation (§2) ───────
  // Configuration Bots et Portail Client hors périmètre DG (§3 : « Non » /
  // non listé) — extensibles par surcharge explicite de l'administrateur.
  DIRECTION_GENERALE: {
    direction: C,
    dossiers: C,
    import: C,
    technique: C,
    comptabilite: C,
    reporting: C,
    assures: C,
    prestataires: C,
    societes: C,
    sante: C,
    utilisateurs: C,
    journal: C,
    'kpi-collaborateurs': C,
    ia: C,
    chat: C,
    aide: M, // §2 : DG « Consulter, créer, modifier et mettre à jour » les guides
    permissions: 'AUCUN',
    configuration: 'AUCUN',
    portail: 'AUCUN',
  },
  // ─── Responsable de service : périmètre forcé côté serveur (R2 existant) ─
  RESPONSABLE_SERVICE: {
    // Workflow REÇU 2026-12 (Étape 4) : le responsable du service TECHNIQUE
    // (R2, portée serviceResponsable='TECHNIQUE' vérifiée côté route)
    // dispose du DISPATCHING — Table des Dossiers en MODIFICATION (assignation,
    // transmissions, retours, rejet) et du module Technique (file de travail).
    'kpi-collaborateurs': C,
    dossiers: M,
    technique: M,
    aide: C,
    // Consultation de /api/kpis — même schéma que TECHNIQUE/COMPTABILITE :
    // la route ne renvoie à ce rôle QUE la section de son service (scopage
    // serveur serviceResponsable, fail-closed). La vue « Direction Générale »
    // reste fermée (filtre par rôle + pare-feu Edge /api/direction).
    direction: C,
  },
  // ─── Accueil ──────────────────────────────────────────────────────────────
  ACCUEIL: {
    import: M,
    dossiers: M,
    societes: M,
    // direction : AUCUN — le tableau de bord (même scopé) n'a aucun
    // consommateur côté Accueil ; l'agrégat global reste ADMIN/DG.
    technique: C, // lecture sociétés / barèmes / exclusions (baseline)
    assures: C,
    prestataires: C,
    sante: M, // simulateur d'acte (POST baseline)
    portail: C,
    ia: C,
    chat: C,
    aide: C,
  },
  // ─── Service Technique ────────────────────────────────────────────────────
  TECHNIQUE: {
    technique: M,
    dossiers: M,
    assures: M,
    prestataires: M,
    societes: M,
    // direction : consultation de /api/kpis — la route ne renvoie à ce rôle
    // QUE la section de son périmètre (scopage serveur dans kpis/route.ts) ;
    // les agrégats stratégiques DG ne quittent jamais le serveur.
    direction: C,
    comptabilite: C, // rapprochement ISA × Compta en lecture (baseline)
    sante: M,
    portail: C,
    ia: C,
    chat: C,
    aide: C,
  },
  // ─── Comptabilité ─────────────────────────────────────────────────────────
  COMPTABILITE: {
    comptabilite: M,
    reporting: M,
    dossiers: M,
    societes: M,
    // direction : consultation de /api/kpis — SEULEMENT la section
    // comptabilité + finances par société (scopage serveur), pas les
    // agrégats stratégiques DG ni la productivité inter-services.
    direction: C,
    technique: C, // sociétés / barèmes / exclusions en lecture (baseline)
    assures: C,
    prestataires: C,
    sante: C, // actes-assure en lecture (baseline)
    portail: C,
    ia: C,
    chat: C,
    aide: C,
  },
  // ─── Contrôle Santé ───────────────────────────────────────────────────────
  // Aucun accès aux vues financières (comptabilite / reporting / direction
  // via /api/kpis) — pare-feu maintenu (règle stricte api-permissions).
  SANTE: {
    sante: M,
    dossiers: M, // PATCH limité au contrôle médical (garde applicative A-03/R3)
    assures: C,
    prestataires: C,
    societes: C,
    technique: C,
    portail: C,
    ia: C,
    chat: C,
    aide: C,
  },
};

// ─── Routes hors matrice ─────────────────────────────────────────────────────

/**
 * Préfixes EXCLUS de la matrice : espaces personnels, portails externes
 * (isolation par liaison serveur — règle 8), infrastructure et utilitaires.
 * Le niveau requis n'y est pas évalué : la garde de rôle Edge + l'isolation
 * applicative restent les seules règles (comportement inchangé).
 */
const ROUTES_HORS_MATRICE = [
  '/api/auth',
  '/api/webhook',
  '/api/cron',
  '/api/health',
  '/api/setup',
  '/api/session',
  '/api/profil',
  '/api/permissions',
  '/api/portail-client',
  '/api/portail-prestataire',
  '/api/kpi/ma-performance',
  '/api/mail/send',
  '/api/mail/process',
  '/api/sante/verifier-assure',
] as const;

// ─── Rôles concernés par la matrice ──────────────────────────────────────────

/**
 * Rôles EXTERNES : hors matrice — leur périmètre est régi par l'isolation de
 * données côté serveur (liaison par e-mail : règle 8 du cahier). La matrice
 * ne doit JAMAIS les évaluer (leurs défauts ne sont pas définis : toute
 * évaluation les priverait d'API légitimes comme /api/dossiers ou /api/contrats).
 */
const ROLES_EXTERNES = new Set(['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'PRESTATAIRE']);

/** Un rôle interne est soumis à la matrice ; les rôles externes l'contournent. */
export function roleSoumisMatrice(role: string): boolean {
  return !ROLES_EXTERNES.has(role);
}

// ─── Route → module ──────────────────────────────────────────────────────────

/**
 * Préfixe de route API → module de la matrice (préfixe le PLUS LONG gagnant,
 * même convention que matchPermission). null = hors matrice.
 */
const ROUTE_VUES: Array<{ prefixe: string; vue: string }> = [
  { prefixe: '/api/dossiers', vue: 'dossiers' },
  { prefixe: '/api/dic', vue: 'dossiers' },
  { prefixe: '/api/upload', vue: 'dossiers' },
  { prefixe: '/api/alertes', vue: 'dossiers' },
  { prefixe: '/api/import', vue: 'import' },
  { prefixe: '/api/email-mensuel', vue: 'import' },
  { prefixe: '/api/kpis', vue: 'direction' },
  { prefixe: '/api/technique', vue: 'technique' },
  { prefixe: '/api/baremes', vue: 'technique' },
  { prefixe: '/api/comptabilite', vue: 'comptabilite' },
  { prefixe: '/api/appels-fonds', vue: 'comptabilite' },
  { prefixe: '/api/contrats', vue: 'societes' },
  { prefixe: '/api/assures', vue: 'assures' },
  { prefixe: '/api/prestataires', vue: 'prestataires' },
  { prefixe: '/api/societes', vue: 'societes' },
  { prefixe: '/api/entreprises', vue: 'societes' },
  { prefixe: '/api/entreprise-contacts', vue: 'societes' },
  { prefixe: '/api/sante', vue: 'sante' },
  { prefixe: '/api/controle-medical', vue: 'sante' },
  { prefixe: '/api/kpi/objectifs', vue: 'kpi-collaborateurs' },
  { prefixe: '/api/kpi/seuils', vue: 'kpi-collaborateurs' },
  { prefixe: '/api/kpi', vue: 'kpi-collaborateurs' },
  { prefixe: '/api/ia', vue: 'ia' },
  { prefixe: '/api/assistant', vue: 'chat' },
  { prefixe: '/api/aide', vue: 'aide' },
  { prefixe: '/api/portail', vue: 'portail' },
  { prefixe: '/api/utilisateurs', vue: 'utilisateurs' },
  { prefixe: '/api/historique-parametres', vue: 'journal' },
  { prefixe: '/api/bot-messages', vue: 'configuration' },
  { prefixe: '/api/bot-status', vue: 'configuration' },
  { prefixe: '/api/email-config', vue: 'configuration' },
  { prefixe: '/api/mail/dns-check', vue: 'configuration' },
  { prefixe: '/api/mail', vue: 'configuration' },
];

/** Résout le module d'une route API ; null si hors matrice. */
export function vueDeRoute(pathname: string): string | null {
  if (ROUTES_HORS_MATRICE.some(p => pathname.startsWith(p))) return null;
  let vue: string | null = null;
  let longueur = 0;
  for (const { prefixe, vue: v } of ROUTE_VUES) {
    if (pathname.startsWith(prefixe) && prefixe.length > longueur) {
      vue = v;
      longueur = prefixe.length;
    }
  }
  return vue;
}

// ─── Niveau requis par route × méthode ───────────────────────────────────────

/**
 * Routes de PARAMÉTRAGE : elles exigent le niveau ADMINISTRATION (elles
 * « gèrent les paramètres et fonctionnalités » du module — définition du
 * cahier). En lecture elles restent CONSULTATION quand le module est
 * consultable (journal), ADMINISTRATION pour la configuration des bots.
 */
const ROUTES_ADMINISTRATION: Record<string, { lecture: NiveauPermission; ecriture: NiveauPermission }> = {
  '/api/kpi/objectifs': { lecture: C, ecriture: 'ADMINISTRATION' },
  '/api/kpi/seuils': { lecture: C, ecriture: 'ADMINISTRATION' },
  '/api/bot-messages': { lecture: 'ADMINISTRATION', ecriture: 'ADMINISTRATION' },
  '/api/bot-status': { lecture: 'ADMINISTRATION', ecriture: 'ADMINISTRATION' },
  '/api/email-config': { lecture: 'ADMINISTRATION', ecriture: 'ADMINISTRATION' },
  '/api/mail/dns-check': { lecture: 'ADMINISTRATION', ecriture: 'ADMINISTRATION' },
  '/api/mail': { lecture: 'ADMINISTRATION', ecriture: 'ADMINISTRATION' },
  '/api/historique-parametres': { lecture: C, ecriture: 'ADMINISTRATION' },
};

/**
 * Niveau requis pour une route × méthode :
 *   GET → CONSULTATION ; écritures → MODIFICATION ; paramétrage → selon la
 *   table ci-dessus (ADMINISTRATION). null = hors matrice (pas d'exigence).
 */
export function niveauRequis(pathname: string, method: string): NiveauPermission | null {
  const vue = vueDeRoute(pathname);
  if (!vue) return null;
  const methode = method.toUpperCase();
  const estLecture = methode === 'GET' || methode === 'HEAD';

  // Exception : routes conversationnelles (POST ≡ lecture — voir ci-dessus)
  if (EXCEPTIONS_LECTURE.some(e => pathname.startsWith(e.prefixe))) return C;

  let regle: { lecture: NiveauPermission; ecriture: NiveauPermission } | undefined;
  let longueur = 0;
  for (const prefixe of Object.keys(ROUTES_ADMINISTRATION)) {
    if (pathname.startsWith(prefixe) && prefixe.length > longueur) {
      regle = ROUTES_ADMINISTRATION[prefixe];
      longueur = prefixe.length;
    }
  }
  if (regle) return estLecture ? regle.lecture : regle.ecriture;
  return estLecture ? C : M;
}

/**
 * Exceptions conversationnelles / recherche : POST ≡ lecture (envoi d'une
 * question à l'assistant, recherche de dossiers dans le portail) — le niveau
 * CONSULTATION suffit (DG incluse), AUCUN suffit à bloquer.
 */
const EXCEPTIONS_LECTURE: Array<{ prefixe: string }> = [
  { prefixe: '/api/assistant' },
  { prefixe: '/api/portail' },
];

// ─── Cache TTL (révocation quasi immédiate, sans requête par appel) ──────────

const TTL_MS = 15_000;
const cache = new Map<string, { niveaux: Record<string, NiveauPermission>; expire: number }>();

/** Invalide le cache d'un utilisateur (après écriture) ou tout le cache. */
export function invaliderCachePermissions(utilisateurId?: string): void {
  if (utilisateurId) cache.delete(utilisateurId);
  else cache.clear();
}

async function niveauxSurcharge(utilisateurId: string): Promise<Record<string, NiveauPermission>> {
  const enCache = cache.get(utilisateurId);
  if (enCache && enCache.expire > Date.now()) return enCache.niveaux;
  const lignes = await db.permissionUtilisateur.findMany({
    where: { utilisateurId },
    select: { vue: true, niveau: true },
  });
  const niveaux: Record<string, NiveauPermission> = {};
  for (const l of lignes) niveaux[l.vue] = l.niveau as NiveauPermission;
  cache.set(utilisateurId, { niveaux, expire: Date.now() + TTL_MS });
  return niveaux;
}

// ─── Décision d'accès (branchée dans authorize.ts) ───────────────────────────

export interface VerdictSurcharge {
  /** true = requête autorisée par la matrice (ou hors matrice). */
  ok: boolean;
  /** Message d'erreur 403 si refus. */
  erreur?: string;
  /** true si la décision vient d'une surcharge explicite (traçabilité). */
  surcharge: boolean;
}

/**
 * Vérifie la matrice pour un utilisateur interne sur une route.
 * @param role rôle du JWT (le rôle reste la base — la matrice raffine)
 * @param utilisateurId identifiant réel du compte (JWT signé, jamais un header)
 */
export async function verifierPermissionUtilisateur(
  pathname: string,
  method: string,
  role: string,
  utilisateurId: string,
): Promise<VerdictSurcharge> {
  // Rôles externes : hors matrice — isolation serveur inchangée (règle 8).
  if (!roleSoumisMatrice(role)) return { ok: true, surcharge: false };

  const vue = vueDeRoute(pathname);
  if (!vue) return { ok: true, surcharge: false };

  const requis = niveauRequis(pathname, method);
  if (!requis) return { ok: true, surcharge: false };

  const surcharges = await niveauxSurcharge(utilisateurId);
  const surcharge = surcharges[vue];
  const effectif: NiveauPermission = surcharge ?? niveauDefautRole(role, vue);

  if (niveauAuMoins(effectif, requis)) return { ok: true, surcharge: Boolean(surcharge) };

  return {
    ok: false,
    surcharge: Boolean(surcharge),
    erreur:
      surcharge === 'AUCUN'
        ? `Accès retiré : le module « ${vue} » n'est pas accessible à ce compte (matrice des accès).`
        : `Accès refusé : ce compte dispose du niveau « ${effectif} » sur le module « ${vue} » — l'action demandée exige « ${requis} ».`,
  };
}

// ─── Niveaux effectifs (menus + éditeur) ─────────────────────────────────────

/** Niveaux EFFECTIFS d'un utilisateur (défauts de rôle + surcharges). */
export async function niveauxEffectifs(role: string, utilisateurId: string): Promise<Record<string, NiveauPermission>> {
  const surcharges = await niveauxSurcharge(utilisateurId);
  const effectifs: Record<string, NiveauPermission> = {};
  for (const vue of Object.keys(DEFAUTS_PAR_ROLE[role] ?? {})) {
    effectifs[vue] = niveauDefautRole(role, vue);
  }
  for (const [vue, niveau] of Object.entries(surcharges)) {
    effectifs[vue] = niveau;
  }
  return effectifs;
}

// ─── Écriture (Administrateur système) ───────────────────────────────────────

export interface ResultatSauvegarde {
  ok: boolean;
  erreur?: string;
  effectifs?: Record<string, NiveauPermission>;
}

/**
 * Pose / retire les surcharges d'un utilisateur. `null` = retour à l'héritage
 * du rôle (ligne supprimée). Les changements sont journalisés via
 * logAuditOperation (import paresseux pour éviter tout cycle).
 */
export async function sauvegarderPermissions(
  utilisateurId: string,
  roleCible: string,
  permissions: Record<string, NiveauPermission | null>,
  accordePar: { id: string; nom: string; role: string },
  request?: Request,
): Promise<ResultatSauvegarde> {
  const { logAuditOperation } = await import('./audit-log');

  const avant = await niveauxEffectifs(roleCible, utilisateurId);
  const anciennesSurcharges = await db.permissionUtilisateur.findMany({
    where: { utilisateurId },
    select: { vue: true, niveau: true },
  });

  for (const [vue, niveau] of Object.entries(permissions)) {
    if (niveau === null) {
      await db.permissionUtilisateur.deleteMany({ where: { utilisateurId, vue } });
    } else {
      await db.permissionUtilisateur.upsert({
        where: { utilisateurId_vue: { utilisateurId, vue } },
        create: { utilisateurId, vue, niveau, accordeParId: accordePar.id },
        update: { niveau, accordeParId: accordePar.id },
      });
    }
  }

  invaliderCachePermissions(utilisateurId);
  const apres = await niveauxEffectifs(roleCible, utilisateurId);

  // Traçabilité (règle 6) : l'ancien/nouvel état COMPLET est journalisé ;
  // diffFields produit une ligne par module réellement modifié.
  await logAuditOperation({
    entite: 'Utilisateur',
    entiteId: utilisateurId,
    action: 'MODIFICATION',
    ancien: avant,
    nouveau: apres,
    modifiePar: accordePar.nom,
    modifieParId: accordePar.id,
    roleUtilisateur: accordePar.role,
    module: 'Accès & Permissions',
    objet: 'Matrice des accès',
    request,
  });

  return { ok: true, effectifs: apres };
}
