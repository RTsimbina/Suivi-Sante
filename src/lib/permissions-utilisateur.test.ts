/**
 * Tests de la matrice d'accès par utilisateur (deux niveaux d'administration).
 * ────────────────────────────────────────────────────────────────────────────
 * 1. INVARIANT FONDAMENTAL : pour toute route Edge-passable d'un rôle interne,
 *    le niveau PAR DÉFAUT du rôle doit suffire (sinon un compte existant
 *    perdrait l'accès à une API qui lui est ouverte aujourd'hui). Exception
 *    documentée : /api/utilisateurs — la baseline Edge a été élargie à la DG
 *    PRÉCISÉMENT pour permettre l'extension par surcharge (cahier §2 : « gérer
 *    selon les permissions accordées ») ; la matrice refuse par défaut.
 * 2. readOnly DG : GET/HEAD autorisés, écritures refusées au Edge.
 * 3. Défauts par rôle = tables du cahier (DG consultation, pare-feu financier
 *    SANTE intact, modules de service).
 * 4. Exclusions de matrice : portails externes, espaces personnels, infra.
 */

import { describe, it, expect, vi } from 'vitest';

// Le module porte la logique ET l'accès Prisma : la couche DB est simulée
// (les fonctions testées ici sont pures).
vi.mock('@/lib/db', () => ({ db: {} }));

import { API_PERMISSIONS, matchPermission } from './api-permissions';
import {
  niveauDefautRole,
  niveauRequis,
  vueDeRoute,
  roleSoumisMatrice,
} from './permissions-utilisateur';
import {
  ORDRE_NIVEAU,
  MODULES_PERMISSIONNABLES,
  plafondRole,
  NIVEAUX_PERMISSION,
  type NiveauPermission,
} from './modules-permissionnables';

const INTERNES = ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'];
const EXTERNES = ['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'PRESTATAIRE'];

/** Baselines Edge élargies VOLONTAIREMENT pour l'extension par surcharge :
 *  /api/utilisateurs (DG « gérer selon les droits accordés ») et /api/aide
 *  (créer/modifier les guides — ADMIN + DG par défaut, rôles de service sur
 *  surcharge). La matrice côté Node applique le niveau requis sur ces routes. */
const EXTENSIONS_PAR_SURCHARGE = new Set<string>(['/api/utilisateurs', '/api/aide']);

/** Le rôle passe-t-il le pare-feu Edge pour ce préfixe × méthode ? */
function edgePassable(
  prefixe: string,
  perm: (typeof API_PERMISSIONS)[string],
  role: string,
  method: string,
): boolean {
  if (perm.only && !perm.only.includes(method)) return false;
  if (perm.readOnly?.includes(role as never)) return method === 'GET' || method === 'HEAD';
  const listeMethode = perm.methods?.[method];
  if (listeMethode) return listeMethode.includes(role as never);
  return perm.roles.includes(role as never);
}

// ─── Modules & niveaux ───────────────────────────────────────────────────────

describe('modules permissionnables', () => {
  it('les 19 modules ont des clés uniques', () => {
    const cles = MODULES_PERMISSIONNABLES.map(m => m.key);
    expect(new Set(cles).size).toBe(cles.length);
    expect(cles.length).toBe(19);
  });

  it('les 4 niveaux sont strictement ordonnés', () => {
    expect(ORDRE_NIVEAU.AUCUN).toBeLessThan(ORDRE_NIVEAU.CONSULTATION);
    expect(ORDRE_NIVEAU.CONSULTATION).toBeLessThan(ORDRE_NIVEAU.MODIFICATION);
    expect(ORDRE_NIVEAU.MODIFICATION).toBeLessThan(ORDRE_NIVEAU.ADMINISTRATION);
  });

  it('plafond fail-closed pour un rôle inconnu', () => {
    expect(plafondRole('ROLE_INCONNU', 'dossiers')).toBe('AUCUN');
  });

  it('l\u2019Administrateur système reste ADMINISTRATION partout', () => {
    for (const m of MODULES_PERMISSIONNABLES) {
      expect(plafondRole('ADMINISTRATEUR', m.key)).toBe('ADMINISTRATION');
      expect(niveauDefautRole('ADMINISTRATEUR', m.key)).toBe('ADMINISTRATION');
    }
  });
});

// ─── Exclusions de matrice ───────────────────────────────────────────────────

describe('vueDeRoute — hors matrice', () => {
  it('les portails externes, espaces personnels et infra ne sont PAS évalués', () => {
    for (const route of [
      '/api/portail-client', '/api/portail-client/export',
      '/api/portail-prestataire', '/api/portail-prestataire/actes',
      '/api/profil', '/api/profil/changer-mot-de-passe',
      '/api/kpi/ma-performance', '/api/mail/send', '/api/mail/process',
      '/api/sante/verifier-assure', '/api/auth/session', '/api/cron/rapport-mensuel',
      '/api/health', '/api/setup', '/api/session/lockout',
      '/api/permissions', '/api/permissions/mes-permissions',
    ]) {
      expect(vueDeRoute(route)).toBeNull();
    }
  });

  it('les rôles externes contournent la matrice (isolation serveur inchangée)', () => {
    for (const role of EXTERNES) {
      expect(roleSoumisMatrice(role)).toBe(false);
    }
    for (const role of INTERNES) {
      expect(roleSoumisMatrice(role)).toBe(true);
    }
  });
});

describe('vueDeRoute — mapping route → module', () => {
  const cas: Array<[string, string]> = [
    ['/api/dossiers', 'dossiers'], ['/api/dic', 'dossiers'], ['/api/upload', 'dossiers'],
    ['/api/alertes', 'dossiers'], ['/api/import', 'import'], ['/api/email-mensuel', 'import'],
    ['/api/kpis', 'direction'], ['/api/technique/societes', 'technique'],
    ['/api/baremes', 'technique'], ['/api/comptabilite/rapprochement', 'comptabilite'],
    ['/api/appels-fonds', 'comptabilite'], ['/api/contrats', 'societes'],
    ['/api/assures', 'assures'], ['/api/prestataires/groupes', 'prestataires'],
    ['/api/societes', 'societes'], ['/api/entreprises', 'societes'],
    ['/api/entreprise-contacts', 'societes'], ['/api/sante/actes-assure', 'sante'],
    ['/api/controle-medical', 'sante'], ['/api/kpi/objectifs', 'kpi-collaborateurs'],
    ['/api/kpi/performance', 'kpi-collaborateurs'], ['/api/ia', 'ia'],
    ['/api/assistant', 'chat'], ['/api/aide', 'aide'], ['/api/portail', 'portail'],
    ['/api/utilisateurs', 'utilisateurs'], ['/api/historique-parametres', 'journal'],
    ['/api/bot-status', 'configuration'], ['/api/email-config', 'configuration'],
  ];
  it.each(cas)('%s → %s', (route, vue) => {
    expect(vueDeRoute(route)).toBe(vue);
  });

  it('le préfixe le plus long gagne (dic ≠ dossiers, portail ≠ portail-client)', () => {
    expect(vueDeRoute('/api/dic/reponse')).toBe('dossiers');
    expect(vueDeRoute('/api/portail-client/export')).toBeNull();
  });
});

describe('niveauRequis — consultation ≠ modification ≠ administration', () => {
  it('GET → CONSULTATION, écritures → MODIFICATION', () => {
    expect(niveauRequis('/api/dossiers', 'GET')).toBe('CONSULTATION');
    expect(niveauRequis('/api/dossiers', 'POST')).toBe('MODIFICATION');
    expect(niveauRequis('/api/dossiers', 'DELETE')).toBe('MODIFICATION');
  });

  it('le paramétrage exige ADMINISTRATION', () => {
    expect(niveauRequis('/api/kpi/objectifs', 'POST')).toBe('ADMINISTRATION');
    expect(niveauRequis('/api/kpi/seuils', 'PUT')).toBe('ADMINISTRATION');
    expect(niveauRequis('/api/bot-status', 'GET')).toBe('ADMINISTRATION');
    expect(niveauRequis('/api/email-config', 'PUT')).toBe('ADMINISTRATION');
    expect(niveauRequis('/api/historique-parametres', 'GET')).toBe('CONSULTATION');
  });

  it('l\u2019Assistant IA : discuter est un acte de CONSULTATION (même POST)', () => {
    expect(niveauRequis('/api/assistant', 'POST')).toBe('CONSULTATION');
    expect(niveauRequis('/api/assistant', 'GET')).toBe('CONSULTATION');
  });
});

// ─── INVARIANT : défauts ≥ baseline Edge ─────────────────────────────────────

describe('INVARIANT — aucun compte existant ne perd l\u2019accès à une API ouverte', () => {
  const METHODES = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

  it('pour chaque préfixe × rôle × méthode Edge-passable, le défaut suffit', () => {
    const violations: string[] = [];
    for (const [prefixe, perm] of Object.entries(API_PERMISSIONS)) {
      const vue = vueDeRoute(prefixe);
      if (!vue) continue; // hors matrice — garde Edge seule
      for (const role of INTERNES) {
        for (const method of METHODES) {
          if (!edgePassable(prefixe, perm, role, method)) continue;
          if (EXTENSIONS_PAR_SURCHARGE.has(prefixe)) continue;
          const defaut = niveauDefautRole(role, vue);
          const requis = niveauRequis(prefixe, method) as NiveauPermission;
          if (ORDRE_NIVEAU[defaut] < ORDRE_NIVEAU[requis]) {
            violations.push(`${role} ${method} ${prefixe} (module ${vue}) : défaut ${defaut} < requis ${requis}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('les extensions par surcharge documentées sont /api/utilisateurs et /api/aide', () => {
    expect([...EXTENSIONS_PAR_SURCHARGE].sort()).toEqual(['/api/aide', '/api/utilisateurs']);
    // Baseline Edge : la DG passe (prévue pour la surcharge), mais le défaut
    // CONSULTATION refuse l\u2019écriture tant que l\u2019admin n\u2019a rien accordé.
    expect(matchPermission('/api/utilisateurs', 'POST', 'DIRECTION_GENERALE').allowed).toBe(true);
    expect(niveauRequis('/api/utilisateurs', 'POST')).toBe('MODIFICATION');
    expect(ORDRE_NIVEAU[niveauDefautRole('DIRECTION_GENERALE', 'utilisateurs')])
      .toBeLessThan(ORDRE_NIVEAU.MODIFICATION);
    // Aide : DG en MODIFICATION par défaut (§2 — guides éditables), rôles de
    // service en CONSULTATION (refus par défaut, extension par surcharge).
    expect(matchPermission('/api/aide', 'POST', 'DIRECTION_GENERALE').allowed).toBe(true);
    expect(niveauRequis('/api/aide', 'POST')).toBe('MODIFICATION');
    expect(niveauDefautRole('DIRECTION_GENERALE', 'aide')).toBe('MODIFICATION');
    expect(niveauDefautRole('ACCUEIL', 'aide')).toBe('CONSULTATION');
    expect(plafondRole('ACCUEIL', 'aide')).toBe('MODIFICATION');
  });
});

// ─── readOnly DG (pare-feu Edge) ─────────────────────────────────────────────

describe('readOnly DIRECTION_GENERALE — consultation globale, écritures refusées', () => {
  const lectureDG: Array<[string]> = [
    ['/api/dossiers'], ['/api/kpis'], ['/api/reporting'], ['/api/societes'],
    ['/api/assures'], ['/api/prestataires'], ['/api/ia'], ['/api/historique-parametres'],
    ['/api/comptabilite/rapprochement'], ['/api/technique/societes'],
    ['/api/sante/actes-assure'], ['/api/import'], ['/api/entreprises'],
  ];
  it.each(lectureDG)('DG GET %s → autorisé', route => {
    expect(matchPermission(route, 'GET', 'DIRECTION_GENERALE').allowed).toBe(true);
  });

  it.each([
    ['/api/dossiers', 'POST'], ['/api/dossiers', 'DELETE'], ['/api/reporting', 'POST'],
    ['/api/comptabilite/import-suivi', 'POST'], ['/api/technique/societes', 'PUT'], // PUT non exporté → refus méthode
    ['/api/appels-fonds', 'PUT'], ['/api/contrats', 'POST'], ['/api/baremes', 'POST'],
    ['/api/sante/simuler-acte', 'POST'], ['/api/dic', 'POST'],
    ['/api/historique-parametres', 'DELETE'], ['/api/email-mensuel', 'DELETE'],
  ])('DG %s %s → refusé (consultation seule ou méthode non exportée)', (route, method) => {
    const verdict = matchPermission(route, method, 'DIRECTION_GENERALE');
    expect(verdict.allowed).toBe(false);
    expect(verdict.status).toBe(403);
    expect(verdict.error).toMatch(/Consultation seule|non supportée/);
  });

  it('DG discute avec l\u2019Assistant IA (GET et POST)', () => {
    expect(matchPermission('/api/assistant', 'GET', 'DIRECTION_GENERALE').allowed).toBe(true);
    expect(matchPermission('/api/assistant', 'POST', 'DIRECTION_GENERALE').allowed).toBe(true);
  });

  it('le pare-feu financier SANTE est INTACT', () => {
    expect(matchPermission('/api/reporting', 'GET', 'SANTE').allowed).toBe(false);
    expect(matchPermission('/api/kpis', 'GET', 'SANTE').allowed).toBe(false);
    expect(matchPermission('/api/comptabilite/rapprochement', 'GET', 'SANTE').allowed).toBe(false);
    // …et DG ne reçoit rien de plus en écriture qu\u2019avant sur ces routes.
    expect(matchPermission('/api/kpi/objectifs', 'POST', 'DIRECTION_GENERALE').allowed).toBe(false);
    expect(matchPermission('/api/bot-status', 'GET', 'DIRECTION_GENERALE').allowed).toBe(false);
  });

  it('les autres rôles conservent leur baseline inchangée', () => {
    expect(matchPermission('/api/dossiers', 'POST', 'ACCUEIL').allowed).toBe(true);
    expect(matchPermission('/api/dossiers', 'GET', 'SANTE').allowed).toBe(true);
    expect(matchPermission('/api/dossiers', 'POST', 'SANTE').allowed).toBe(false);
    expect(matchPermission('/api/utilisateurs', 'GET', 'TECHNIQUE').allowed).toBe(false);
    expect(matchPermission('/api/portail-client', 'GET', 'PORTAIL_CLIENT').allowed).toBe(true);
  });
});

// ─── Défauts par rôle — tables du cahier des charges ─────────────────────────

describe('défauts par rôle', () => {
  it('DG : consultation transversale, aide éditable, bots/portail exclus', () => {
    for (const vue of ['direction', 'dossiers', 'import', 'technique', 'comptabilite', 'reporting', 'assures', 'prestataires', 'societes', 'sante', 'utilisateurs', 'journal', 'kpi-collaborateurs', 'ia', 'chat']) {
      expect(niveauDefautRole('DIRECTION_GENERALE', vue)).toBe('CONSULTATION');
    }
    expect(niveauDefautRole('DIRECTION_GENERALE', 'aide')).toBe('MODIFICATION');
    for (const vue of ['configuration', 'portail', 'permissions']) {
      expect(niveauDefautRole('DIRECTION_GENERALE', vue)).toBe('AUCUN');
    }
  });

  it('profils de service : administration de leur module, consultation du circuit', () => {
    expect(niveauDefautRole('ACCUEIL', 'import')).toBe('MODIFICATION');
    expect(niveauDefautRole('TECHNIQUE', 'technique')).toBe('MODIFICATION');
    expect(niveauDefautRole('TECHNIQUE', 'dossiers')).toBe('MODIFICATION');
    expect(niveauDefautRole('TECHNIQUE', 'comptabilite')).toBe('CONSULTATION');
    expect(niveauDefautRole('COMPTABILITE', 'comptabilite')).toBe('MODIFICATION');
    expect(niveauDefautRole('COMPTABILITE', 'dossiers')).toBe('MODIFICATION');
    expect(niveauDefautRole('COMPTABILITE', 'technique')).toBe('CONSULTATION');
    expect(niveauDefautRole('ACCUEIL', 'technique')).toBe('CONSULTATION');
    // Tableau de bord (« propre à chaque utilisateur ») : Accueil n'a aucun
    // consommateur de /api/kpis — AUCUN ; Technique et Comptabilité gardent
    // la CONSULTATION (la route ne renvoie à ces rôles que LEUR section,
    // scopage serveur — les agrégats stratégiques DG restent ADMIN/DG).
    expect(niveauDefautRole('ACCUEIL', 'direction')).toBe('AUCUN');
    expect(matchPermission('/api/kpis', 'GET', 'ACCUEIL').allowed).toBe(false);
    expect(niveauDefautRole('TECHNIQUE', 'direction')).toBe('CONSULTATION');
    expect(niveauDefautRole('COMPTABILITE', 'direction')).toBe('CONSULTATION');
  });

  it('SANTE : module santé + circuit, JAMAIS la finance', () => {
    expect(niveauDefautRole('SANTE', 'sante')).toBe('MODIFICATION');
    expect(niveauDefautRole('SANTE', 'dossiers')).toBe('MODIFICATION');
    for (const vue of ['direction', 'comptabilite', 'reporting', 'import', 'utilisateurs', 'configuration', 'journal']) {
      expect(niveauDefautRole('SANTE', vue)).toBe('AUCUN');
    }
  });

  it('RESPONSABLE_SERVICE : KPI portée service + aide', () => {
    expect(niveauDefautRole('RESPONSABLE_SERVICE', 'kpi-collaborateurs')).toBe('CONSULTATION');
    expect(niveauDefautRole('RESPONSABLE_SERVICE', 'aide')).toBe('CONSULTATION');
    expect(niveauDefautRole('RESPONSABLE_SERVICE', 'comptabilite')).toBe('AUCUN');
  });

  it('tout niveau par défaut appartient au référentiel des 4 niveaux', () => {
    for (const role of INTERNES) {
      for (const m of MODULES_PERMISSIONNABLES) {
        expect(NIVEAUX_PERMISSION).toContain(niveauDefautRole(role, m.key));
      }
    }
  });
});
