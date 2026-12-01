/**
 * Tests du middleware (src/proxy.ts) — passe dédiée aux cron jobs Vercel.
 *
 * Avant correctif : /api/cron/* n'était ni public, ni dans API_PERMISSIONS,
 * ni dans le passe machine → l'appel de Vercel Cron (sans session NextAuth)
 * tombait dans le default-deny et était rejeté : le rapport mensuel ne
 * partait jamais en production.
 *
 * Contrat :
 *   - Bearer CRON_SECRET valide (temps constant) → franchit le gate ;
 *   - sans/mauvais Bearer → 401 immédiat (fail-closed, pas de session) ;
 *   - MAIL_API_KEY ne donne PAS accès aux crons (moindre privilège) ;
 *   - contournement en développement uniquement si NODE_ENV=development
 *     ET CRON_SECRET absent ;
 *   - le reste du trafic API garde son comportement (401 sans session).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import proxy from '@/proxy';
import { NextRequest } from 'next/server';
import { encode } from 'next-auth/jwt';

// process.env est typé readonly par les types Next → cast mutable pour les tests
const env = process.env as unknown as Record<string, string | undefined>;

const CRON_SECRET_TEST = 'secret-cron-de-test-0123456789abcdef';
const MAIL_API_KEY_LEURE = 'cle-mail-api-pas-cron-0123456789abcdef';

function requete(pathname: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost${pathname}`, { headers });
}

let savedCronSecret: string | undefined;
let savedNodeEnv: string | undefined;

beforeEach(() => {
  savedCronSecret = env.CRON_SECRET;
  savedNodeEnv = env.NODE_ENV;
  env.CRON_SECRET = CRON_SECRET_TEST;
  env.NEXTAUTH_SECRET = 'secret-nextauth-de-test';
});

afterEach(() => {
  if (savedCronSecret === undefined) delete env.CRON_SECRET;
  else env.CRON_SECRET = savedCronSecret;
  if (savedNodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = savedNodeEnv;
});

describe('proxy — passe machine /api/cron/*', () => {
  it('laisse passer un Bearer CRON_SECRET valide (avec en-têtes de sécurité)', async () => {
    const res = await proxy(
      requete('/api/cron/rapport-mensuel', { authorization: `Bearer ${CRON_SECRET_TEST}` })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('renvoie 401 sans en-tête Authorization (fail-closed)', async () => {
    const res = await proxy(requete('/api/cron/rapport-mensuel'));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.erreur).toBe('Non autorisé');
  });

  it('renvoie 401 avec un mauvais Bearer', async () => {
    const res = await proxy(
      requete('/api/cron/rapport-mensuel', { authorization: 'Bearer mauvais-secret' })
    );
    expect(res.status).toBe(401);
  });

  it("MAIL_API_KEY ne donne PAS accès aux crons (moindre privilège)", async () => {
    const res = await proxy(
      requete('/api/cron/rapport-mensuel', { authorization: `Bearer ${MAIL_API_KEY_LEURE}` })
    );
    expect(res.status).toBe(401);
  });

  it('tolère un appel sans secret en développement uniquement (NODE_ENV=development, CRON_SECRET absent)', async () => {
    delete env.CRON_SECRET;
    env.NODE_ENV = 'development';
    const res = await proxy(requete('/api/cron/rapport-mensuel'));
    expect(res.status).toBe(200);
  });

  it('restreint le passe dev dès que CRON_SECRET est défini (même en développement)', async () => {
    env.NODE_ENV = 'development';
    env.CRON_SECRET = CRON_SECRET_TEST; // défini → pas de contournement
    const res = await proxy(requete('/api/cron/rapport-mensuel'));
    expect(res.status).toBe(401);
  });

  it('protège aussi les futures sous-routes /api/cron/*', async () => {
    const res = await proxy(requete('/api/cron/autre-tache'));
    expect(res.status).toBe(401);
  });
});

describe('proxy — comportement inchangé hors crons', () => {
  it('exige toujours une session pour le reste de l\'API (401 sans token)', async () => {
    const res = await proxy(requete('/api/dossiers'));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.erreur).toContain('Non authentifié');
  });

  it('le passe cron ne déborde pas sur /api/mail/* (session ou clé machine requise)', async () => {
    // Sans Bearer ni session → 401 (et non un passage libre)
    const res = await proxy(requete('/api/mail/send'));
    expect(res.status).toBe(401);
  });
});

// ─── A-07 — En-têtes d'identité : purge systématique des x-user-* client ────
// Next.js encode la réécriture des en-têtes de requête du middleware dans les
// méta-en-têtes de la réponse : « x-middleware-request-<nom> » porte la valeur
// finale transmise au routeur. Un en-tête purgé → méta-en-tête ABSENT (null).
describe('proxy — A-07 purge des en-têtes d’identité forgés', () => {
  const FORGÉS = {
    'x-user-id': 'id-forgé',
    'x-user-role': 'ADMINISTRATEUR',
    'x-user-nom': 'Monsieur Forgé',
    'x-user-name': 'Ancien en-tête forgé',
    'x-user-societeid': 'soc-faussée',
  };

  it('purge les x-user-* forgés sur une API publique (/api/health)', async () => {
    const res = await proxy(requete('/api/health', FORGÉS));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-request-x-user-id')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-role')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-nom')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-name')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-societeid')).toBeNull();
  });

  it('purge les x-user-* forgés sur le passe machine cron (Bearer valide)', async () => {
    const res = await proxy(
      requete('/api/cron/rapport-mensuel', {
        authorization: `Bearer ${CRON_SECRET_TEST}`,
        ...FORGÉS,
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-request-x-user-role')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-name')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-societeid')).toBeNull();
  });

  it('réinjecte l’identité du JWT sur une API protégée et ÉCRASE les en-têtes forgés', async () => {
    const jeton = await encode({
      token: {
        id: 'usr-1',
        email: 'admin@suivisante.mg',
        nom: 'Admin Réel',
        role: 'ADMINISTRATEUR',
        societeId: 'soc-reelle',
        prestataireId: '',
      },
      secret: 'secret-nextauth-de-test',
      maxAge: 60,
    });
    const req = new NextRequest('http://localhost/api/dossiers', {
      headers: {
        cookie: `next-auth.session-token=${jeton}`,
        ...FORGÉS,
      },
    });
    const res = await proxy(req);
    expect(res.status).toBe(200);
    // L'identité transmise à la route vient du JWT signé, pas du client :
    expect(res.headers.get('x-middleware-request-x-user-role')).toBe('ADMINISTRATEUR');
    expect(res.headers.get('x-middleware-request-x-user-nom')).toBe('Admin Réel');
    expect(res.headers.get('x-middleware-request-x-user-id')).toBe('usr-1');
    expect(res.headers.get('x-middleware-request-x-user-societeid')).toBe('soc-reelle');
    // L'ancien en-tête x-user-name (jamais réinjecté) reste purgé :
    expect(res.headers.get('x-middleware-request-x-user-name')).toBeNull();
  });
});

// ─── B-02 — Aucun contournement du middleware par un « . » dans le chemin ───
// Avant correctif : pathname.includes('.') sortait du middleware AVANT la
// purge A-07, matchPermission et les en-têtes de sécurité : une route atteinte
// par un segment dynamique à point (ex. /api/dossiers/<id>.) recevait les
// en-têtes d'identité forgés du client sans réinjection du JWT — invariant
// de sécurité rompu. L'exploitabilité était bloquée par coïncidence (404 sur
// un id inexistant), pas par construction.
describe('proxy — B-02 : les chemins à point suivent le pipeline complet', () => {
  const FORGÉS = {
    'x-user-id': 'id-forgé',
    'x-user-role': 'ADMINISTRATEUR',
    'x-user-nom': 'Monsieur Forgé',
    'x-user-name': 'Ancien en-tête forgé',
    'x-user-societeid': 'soc-faussée',
  };

  it('traite /api/dossiers/<id>./detail comme une API protégée : 401 sans session', async () => {
    // Avant correctif : sortie anticipée → passage libre (pas de 401).
    const res = await proxy(requete('/api/dossiers/r00820af./detail'));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.erreur).toContain('Non authentifié');
  });

  it('applique purge + réinjection JWT sur un chemin API à point', async () => {
    const jeton = await encode({
      token: {
        id: 'usr-1',
        email: 'admin@suivisante.mg',
        nom: 'Admin Réel',
        role: 'ADMINISTRATEUR',
        societeId: 'soc-reelle',
        prestataireId: '',
      },
      secret: 'secret-nextauth-de-test',
      maxAge: 60,
    });
    const req = new NextRequest('http://localhost/api/dossiers/r00820af./detail', {
      headers: { cookie: `next-auth.session-token=${jeton}`, ...FORGÉS },
    });
    const res = await proxy(req);
    expect(res.status).toBe(200); // matchPermission accepte le préfixe /api/dossiers
    // L'identité transmise à la route vient du JWT signé (purge A-07 effective) :
    expect(res.headers.get('x-middleware-request-x-user-role')).toBe('ADMINISTRATEUR');
    expect(res.headers.get('x-middleware-request-x-user-societeid')).toBe('soc-reelle');
    expect(res.headers.get('x-middleware-request-x-user-nom')).toBe('Admin Réel');
    // L'ancien en-tête x-user-name (jamais réinjecté) reste purgé :
    expect(res.headers.get('x-middleware-request-x-user-name')).toBeNull();
  });

  it('garde la sortie anticipée pour les assets statiques (manifest.webmanifest)', async () => {
    const res = await proxy(requete('/manifest.webmanifest'));
    expect(res.status).toBe(200);
    // Asset statique : pas de pipeline complet → pas d'en-têtes de sécurité.
    expect(res.headers.get('x-frame-options')).toBeNull();
  });

  it('suit le pipeline pages pour un chemin non API à point (redirect login)', async () => {
    // Avant correctif : chemin à point → sortie anticipée (aucun redirect).
    const res = await proxy(requete('/espace.client/prive'));
    expect(res.status).toBe(307);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('location')).toContain('/login');
  });
});
