// ─── garde-base.mjs — Garde anti-production pour scripts destructifs ────────
//
// BUG-009 / BUG-010 — les protections des workflows seed.yml et seed-demo.yml
// doivent tenir AUSSI en appel direct du script (hors workflow). Ce module
// centralise les vérifications, SANS dépendance externe (Node pur) et SANS
// jamais afficher d'URI de connexion (seuls hôtes/bases tronqués en erreur).
//
// Règles appliquées :
//   1. La cible doit être déclarée EXPLICITEMENT (CIBLE_PURGE=RECETTE) ;
//   2. Une URI de production connue (DATABASE_URL_PRODUCTION) est REFUSÉE si
//      la cible pointe sur la même base (comparaison hôte+base normalisée —
//      l'hôte Neon « -pooler » et son équivalent direct désignent la MÊME
//      base et sont donc traités comme identiques) ;
//   3. Une URI non PostgreSQL est refusée ;
//   4. Si une URI de recette déclarée existe (DATABASE_URL_RECETTE), la cible
//      doit lui correspondre : toute URI « inconnue » est refusée ;
//   5. Toute purge exige une sauvegarde PRÉALABLE vérifiée (fichier existant,
//      non vide) — cf. scripts/backup-db.sh qui vérifie déjà lisibilité +
//      taille + empreinte SHA-256 ;
//   6. Aucun message d'erreur ne contient l'URI complète (mot de passe inclus).
//
// Les deux fonctions échouent par process.exit(1) + ::error GitHub Actions
// (annotation visible dans l'onglet Summary), et exportent aussi une variante
// booléenne testable (estCibleRecetteValide / memeBasePostgres).

import { existsSync, statSync } from 'node:fs';

/**
 * Normalise un hôte Neon : « ep-xxx-pooler.<domaine> » (connexion poolée) et
 * « ep-xxx.<domaine> » (connexion directe) désignent la MÊME base — le suffixe
 * « -pooler » est retiré avant comparaison afin qu'une cible pointée via le
 * pooler ne contourne pas la détection de production (et réciproquement).
 */
function normaliserHote(hote) {
  return String(hote).toLowerCase().replace(/([\w-]+?)-pooler\./, '$1.');
}

/**
 * Compare deux URI PostgreSQL SANS les paramètres de requête (sslmode,
 * channel_binding, connect_timeout… diffèrent selon la source — Neon, Vercel,
 * CLI — mais désignent la même base). Comparaison sur schéma + hôte + port +
 * nom de base (hôte normalisé : suffixe Neon « -pooler » ignoré). Ne renvoie
 * JAMAIS les URI en cas de désaccord — la fonction ne journalise rien.
 * @returns true si les deux URI désignent la même base (hôte + base).
 */
export function memeBasePostgres(uriA, uriB) {
  if (!uriA || !uriB) return false;
  const parts = (uri) => {
    const m = String(uri).trim().match(/^postgres(ql)?:\/\/([^@/]*)@?([^:/?#]+)(?::(\d+))?\/([^/?#]+)/);
    if (!m) return null;
    return {
      hote: normaliserHote(m[3]),
      port: m[4] || '5432',
      base: decodeURIComponent(m[5]).toLowerCase(),
    };
  };
  const a = parts(uriA);
  const b = parts(uriB);
  if (!a || !b) return false;
  return a.hote === b.hote && a.port === b.port && a.base === b.base;
}

/**
 * Extrait un descriptif tronqué (hôte/base uniquement, sans identifiants)
 * pour les messages d'erreur — jamais l'URI complète.
 */
function decrireCible(uri) {
  const m = String(uri || '').match(/^postgres(ql)?:\/\/[^@/]*@?([^:/?#]+)\/([^/?#]+)/);
  if (!m) return '<uri-non-reconnue>';
  return `${m[2]}/${m[3]}`;
}

/**
 * Refuse l'exécution (exit 1) si la cible n'est PAS une base de test/recette
 * clairement identifiée. À appeler AVANT toute commande destructive.
 *
 * Exigences (toutes bloquantes) :
 *   - process.env.CIBLE_PURGE === 'RECETTE'  (acquittement explicite) ;
 *   - uri : URI PostgreSQL valide ;
 *   - uriProduction (optionnel, workflow) : si fourni, la cible NE DOIT PAS
 *     désigner la même base — refuse explicitement la production ;
 *   - uriRecette (optionnel, workflow) : si fourni, la cible DOIT lui
 *     correspondre — toute URI « inconnue » (ni production identifiée, ni
 *     base déclarée) est refusée.
 *
 * @param {object} opts
 * @param {string} [opts.uri]          URI de la base cible (DATABASE_URL)
 * @param {string} [opts.uriProduction] URI de production à refuser explicitement
 * @param {string} [opts.uriRecette]   URI de recette déclarée — la cible doit correspondre
 * @param {string} [opts.cible]        valeur attendue de CIBLE_PURGE (défaut: process.env.CIBLE_PURGE)
 */
export function verifierCibleRecette({ uri, uriProduction, uriRecette, cible } = {}) {
  const cibleReelle = cible ?? process.env.CIBLE_PURGE ?? '';

  if (cibleReelle !== 'RECETTE') {
    console.error('::error title=Cible non autorisée::CIBLE_PURGE doit valoir exactement « RECETTE ». ' +
      'Ce script ne s\'exécute JAMAIS sur une base non déclarée comme base de test.');
    process.exit(1);
  }

  if (!uri || !/^postgres(ql)?:\/\//.test(uri.trim())) {
    console.error('::error title=URI invalide::Aucune URI PostgreSQL valide n\'est fournie pour la base cible ' +
      '(aucune donnée supprimée).');
    process.exit(1);
  }

  if (uriProduction && uriProduction.trim() && memeBasePostgres(uri, uriProduction)) {
    console.error('::error title=Base de PRODUCTION refusée::La base cible est IDENTIQUE à la base de production ' +
      `(comparaison hôte/base — cible : ${decrireCible(uri)}). Purge interdite : aucune donnée supprimée.`);
    process.exit(1);
  }

  if (uriRecette && uriRecette.trim() && !memeBasePostgres(uri, uriRecette)) {
    console.error('::error title=URI inconnue refusée::La base cible ne correspond PAS à la base de recette déclarée ' +
      `(cible : ${decrireCible(uri)}). Seule la base explicitement déclarée (DATABASE_URL_RECETTE) peut être purgée. ` +
      'Aucune donnée supprimée.');
    process.exit(1);
  }
}

/**
 * Garde des seeds NON destructifs (seed-demo) : refuse une URI cible absente
 * ou non PostgreSQL, et refuse la production si son URI est fournie en
 * référence. L'acquittement propre au seed (SEED_DEMO=OUI) reste à la charge
 * de l'appelant — ce garde porte UNIQUEMENT sur l'identité de la base.
 *
 * @param {object} opts
 * @param {string} [opts.uri]          URI de la base cible (DATABASE_URL)
 * @param {string} [opts.uriProduction] URI de production à refuser explicitement
 */
export function verifierCibleNonProduction({ uri, uriProduction } = {}) {
  if (!uri || !/^postgres(ql)?:\/\//.test(uri.trim())) {
    console.error('::error title=URI cible absente::Aucune URI PostgreSQL valide n\'est fournie pour la base de ' +
      'démonstration (DATABASE_URL_DEMO). Le seed ne retombe JAMAIS sur une autre base : rien n\'est modifié.');
    process.exit(1);
  }

  if (uriProduction && uriProduction.trim() && memeBasePostgres(uri, uriProduction)) {
    console.error('::error title=Base de PRODUCTION refusée::La base cible du seed de démonstration est IDENTIQUE à ' +
      `la base de production (comparaison hôte/base — cible : ${decrireCible(uri)}). ` +
      'Seed interdit : rien n\'est modifié.');
    process.exit(1);
  }
}

/**
 * Exige une sauvegarde PRÉALABLE vérifiée avant toute purge : le fichier doit
 * exister et être non vide. À combiner avec scripts/backup-db.sh, qui vérifie
 * déjà lisibilité + taille + empreinte SHA-256.
 * @param {string} chemin chemin du fichier de sauvegarde (FICHIER_SAUVEGARDE)
 */
export function exigerSauvegardeVerifiee(chemin) {
  const present = typeof chemin === 'string' && chemin.trim() !== '';
  if (!present || !existsSync(chemin)) {
    console.error('::error title=Sauvegarde préalable manquante::FICHIER_SAUVEGARDE doit pointer vers une sauvegarde ' +
      'existante (scripts/backup-db.sh) AVANT toute purge. Aucune donnée supprimée.');
    process.exit(1);
  }
  const taille = statSync(chemin).size;
  if (!Number.isFinite(taille) || taille <= 0) {
    console.error('::error title=Sauvegarde vide::Le fichier de sauvegarde est vide — purge refusée ' +
      '(une sauvegarde vérifiée est exigée même sur une base de test).');
    process.exit(1);
  }
}

/** Variante booléenne pure (tests) : true si l'acquittement RECETTE est présent. */
export function estCibleRecetteValide({ uri, uriProduction, uriRecette, cible } = {}) {
  const cibleReelle = cible ?? process.env.CIBLE_PURGE ?? '';
  if (cibleReelle !== 'RECETTE') return false;
  if (!uri || !/^postgres(ql)?:\/\//.test(uri.trim())) return false;
  if (uriProduction && uriProduction.trim() && memeBasePostgres(uri, uriProduction)) return false;
  if (uriRecette && uriRecette.trim() && !memeBasePostgres(uri, uriRecette)) return false;
  return true;
}

/** Variante booléenne pure (tests) de verifierCibleNonProduction. */
export function estCibleNonProductionValide({ uri, uriProduction } = {}) {
  if (!uri || !/^postgres(ql)?:\/\//.test(uri.trim())) return false;
  if (uriProduction && uriProduction.trim() && memeBasePostgres(uri, uriProduction)) return false;
  return true;
}
