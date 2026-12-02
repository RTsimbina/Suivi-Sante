/**
 * Tests BUG-007 — Sélection du backend de rate limiting alignée sur l'URI
 * réellement utilisée par le runtime, et dégradation NON silencieuse.
 *
 * Cause racine corrigée : resolveBackend() ne testait que DATABASE_URL alors
 * que le client Prisma du runtime résout son URI via la chaîne
 * POSTGRES_PRISMA_URL → DATABASE_URL → POSTGRES_URL (src/lib/db.ts). Sur un
 * déploiement où seule POSTGRES_PRISMA_URL est définie (intégration
 * Neon↔Vercel), le limiteur basculait à tort en mémoire (compteurs par
 * instance, perdus au redémarrage) au lieu du Postgres partagé disponible.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Mocks (hoistés) ─────────────────────────────────────────────────────────

const dbMocks = vi.hoisted(() => ({
  executeRaw: vi.fn(),
  queryRaw: vi.fn(),
  // Même chaîne que src/lib/db.ts (le mock reprend la résolution runtime)
  uriBaseResolue: vi.fn(() =>
    process.env.POSTGRES_PRISMA_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    undefined
  ),
}));

vi.mock('@/lib/db', () => ({
  db: { $executeRaw: dbMocks.executeRaw, $queryRaw: dbMocks.queryRaw },
  uriBaseResolue: dbMocks.uriBaseResolue,
}));

import { checkRateLimit, resolveBackend } from './rate-limit';

const URL_PRISMA = 'postgresql://u:p@ep-pooled.neon.tech/app?sslmode=require';
const URL_DIRECT = 'postgresql://u:p@ep-direct.neon.tech/app?sslmode=require';
const URL_PROD = 'postgresql://u:p@prod-host.neon.tech/app';

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.RATE_LIMIT_BACKEND;
  dbMocks.executeRaw.mockResolvedValue({ count: 1 });
  dbMocks.queryRaw.mockResolvedValue([{ count: 1, resetSeconds: 60 }]);
});

afterEach(() => {
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete process.env.RATE_LIMIT_BACKEND;
  vi.unstubAllEnvs();
});

describe('BUG-007 — resolveBackend() : chaîne de résolution alignée sur le runtime', () => {
  it('POSTGRES_PRISMA_URL seule (intégration Neon) → backend postgres (AVANT : mémoire — fuite corrigée)', () => {
    process.env.POSTGRES_PRISMA_URL = URL_PRISMA;
    expect(resolveBackend()).toBe('postgres');
  });

  it('DATABASE_URL seule → backend postgres', () => {
    process.env.DATABASE_URL = URL_DIRECT;
    expect(resolveBackend()).toBe('postgres');
  });

  it('POSTGRES_URL seule → backend postgres', () => {
    process.env.POSTGRES_URL = URL_DIRECT;
    expect(resolveBackend()).toBe('postgres');
  });

  it('aucune URI configurée → mémoire (développement), jamais de crash', () => {
    expect(resolveBackend()).toBe('memory');
  });

  it('URI non PostgreSQL (file:) → mémoire (le schéma invalide ne peut pas servir de backend Postgres)', () => {
    process.env.DATABASE_URL = 'file:./dev.db';
    expect(resolveBackend()).toBe('memory');
  });

  it("DATABASE_URL présent mais incohérent + POSTGRES_PRISMA_URL valide → postgres (l'URI runtime prime)", () => {
    process.env.DATABASE_URL = URL_PROD; // posée à la main, potentiellement injoignable
    process.env.POSTGRES_PRISMA_URL = URL_PRISMA; // source de vérité de l'intégration
    expect(resolveBackend()).toBe('postgres');
  });

  it('RATE_LIMIT_BACKEND force explicitement le backend (redis|postgres|memory)', () => {
    process.env.RATE_LIMIT_BACKEND = 'memory';
    process.env.POSTGRES_PRISMA_URL = URL_PRISMA;
    expect(resolveBackend()).toBe('memory');

    process.env.RATE_LIMIT_BACKEND = 'postgres';
    expect(resolveBackend()).toBe('postgres');
  });
});

describe('BUG-007 — Compteur partagé et dégradation non silencieuse', () => {
  it('configuration correcte : incrément via Postgres (opération atomique unique), backend=postgres', async () => {
    process.env.POSTGRES_PRISMA_URL = URL_PRISMA;
    dbMocks.queryRaw.mockResolvedValue([{ count: 4, resetSeconds: 58 }]);

    const res = await checkRateLimit({ key: 'login:email:x@y.z', limit: 5, windowSeconds: 300 });

    expect(res.backend).toBe('postgres');
    expect(res.allowed).toBe(true);
    expect(res.count).toBe(4);
    // Le upsert atomique est passé par une requête SQL unique
    expect(dbMocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(String(dbMocks.queryRaw.mock.calls[0][0])).toContain('ON CONFLICT');
  });

  it("stockage partagé indisponible (URI incorrecte / base down) → échec OUVERT visible, compteur mémoire, jamais de crash", async () => {
    process.env.POSTGRES_PRISMA_URL = URL_PRISMA;
    dbMocks.executeRaw.mockRejectedValue(new Error('Can\'t reach database server'));
    dbMocks.queryRaw.mockRejectedValue(new Error('Can\'t reach database server'));

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await checkRateLimit({ key: 'login:email:x@y.z', limit: 5, windowSeconds: 300 });
    errSpy.mockRestore();

    expect(res.backend).toBe('memory');
    expect(res.dbError).toContain('Can\'t reach database server');
    // La requête passe quand même (échec ouvert — pas de blocage des légitimes)
    expect(res.allowed).toBe(true);
  });

  it("basculer en mémoire n'est JAMAIS silencieux en production : diagnostic [RATE_LIMIT_DEGRADE] émis", async () => {
    // Production sans aucune URI → backend mémoire + diagnostic visible
    vi.stubEnv('NODE_ENV', 'production');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await checkRateLimit({ key: 'login:email:x@y.z', limit: 5, windowSeconds: 300 });
    const messages = errSpy.mock.calls.map((c) => String(c[0])).join('\n');

    errSpy.mockRestore();
    expect(res.backend).toBe('memory');
    expect(messages).toContain('[RATE_LIMIT_DEGRADE]');
    expect(messages).toContain('stockage partagé');
  });

  it('compteur partagé : 6 tentatives au-dessus de la limite de 5 → refus (allowed=false)', async () => {
    process.env.POSTGRES_PRISMA_URL = URL_PRISMA;
    dbMocks.queryRaw.mockResolvedValue([{ count: 6, resetSeconds: 120 }]);

    const res = await checkRateLimit({ key: 'login:ip:1.2.3.4', limit: 5, windowSeconds: 60 });

    expect(res.allowed).toBe(false);
    expect(res.count).toBe(6);
    expect(res.remaining).toBe(0);
  });
});
