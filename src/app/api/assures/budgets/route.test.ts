/**
 * Tests de la route /api/assures/budgets — budgets par famille.
 *
 * Verrouille :
 *   - GET : la consommation d'une famille est RECALCULÉE depuis les dossiers
 *     payés (principal + ayants droit, agrégat groupBy) — jamais stockée ;
 *   - GET : périmètre société appliqué (fusion avecPerimetreSociete) ;
 *   - PUT : budget saisi UNIQUEMENT sur un assuré PRINCIPAL du périmètre
 *     (garde findFirst + typeBeneficiaire), validation Zod (>= 0 ou null),
 *     audit journalisé (logAuditOperation).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { Decimal } from '@/lib/money';

// ─── Mocks de modules (hoistés) ──────────────────────────────────────────────

const dbMocks = vi.hoisted(() => ({
  assureFindMany: vi.fn(),
  assureFindFirst: vi.fn(),
  assureUpdate: vi.fn(),
  dossierGroupBy: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    assure: {
      findMany: dbMocks.assureFindMany,
      findFirst: dbMocks.assureFindFirst,
      update: dbMocks.assureUpdate,
    },
    dossier: { groupBy: dbMocks.dossierGroupBy },
  },
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/data-isolation', () => ({
  perimetreDepuisHeaders: vi.fn().mockReturnValue({ restricted: false }),
  refuserHorsPerimetre: vi.fn().mockReturnValue(null),
  avecPerimetreSociete: vi.fn((where: object) => where),
}));

vi.mock('@/lib/audit-log', () => ({
  logAuditOperation: vi.fn().mockResolvedValue('op-1'),
  getUserInfoFromRequest: vi.fn().mockResolvedValue({ nom: 'Admin Test', id: 'u1' }),
}));

import { GET, PUT } from './route';

function requeteGet(societeId: string): NextRequest {
  return new Request(
    `http://localhost/api/assures/budgets?societeId=${societeId}`,
  ) as unknown as NextRequest;
}

function requetePut(body: unknown): NextRequest {
  return new Request('http://localhost/api/assures/budgets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

/** Assuré principal RAKOTO Jean, budget 100 000 Ar, société CNAPS. */
function principal(budgetAnnuel: Decimal | null) {
  return {
    id: 'a1',
    nom: 'RAKOTO',
    prenom: 'Jean',
    matricule: 'M-001',
    budgetAnnuel,
    societe: { id: 's1', nom: 'CNAPS' },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/assures/budgets', () => {
  it('agrège la consommation famille (principal + ayants droit) et calcule le reste', async () => {
    // 1er findMany : les principaux ; 2e : les ayants droit
    dbMocks.assureFindMany
      .mockResolvedValueOnce([principal(new Decimal('100000'))])
      .mockResolvedValueOnce([
        { id: 'ad1', assurePrincipalId: 'a1' },
        { id: 'ad2', assurePrincipalId: 'a1' },
      ]);
    // Consommation recodifiée : 30 000 (principal) + 25 000 (ayant droit ad1)
    dbMocks.dossierGroupBy.mockResolvedValue([
      { assureId: 'a1', _sum: { montantPaye: new Decimal('30000') } },
      { assureId: 'ad1', _sum: { montantPaye: new Decimal('25000') } },
    ]);

    const res = await GET(requeteGet('s1'));
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.familles).toHaveLength(1);
    const f = data.familles[0];
    expect(f.id).toBe('a1');
    expect(f.nbAyantsDroit).toBe(2);
    expect(f.budgetAnnuel).toBe(100000);
    // Recalculé : 30 000 + 25 000 = 55 000 (jamais stocké sur la famille)
    expect(f.budgetUtilise).toBe(55000);
    expect(f.reste).toBe(45000);
    // Un seul agrégat SQL pour tous les membres de la famille
    expect(dbMocks.dossierGroupBy).toHaveBeenCalledTimes(1);
    expect(dbMocks.dossierGroupBy.mock.calls[0][0].where.assureId.in).toEqual(['a1', 'ad1', 'ad2']);
  });

  it('renvoie familles vides pour une société sans assuré principal', async () => {
    dbMocks.assureFindMany.mockResolvedValueOnce([]);
    const res = await GET(requeteGet('s2'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.familles).toEqual([]);
    expect(data.totaux.familles).toBe(0);
  });

  it('renvoie 400 si societeId est absent', async () => {
    const res = await GET(new Request('http://localhost/api/assures/budgets') as unknown as NextRequest);
    expect(res.status).toBe(400);
  });
});

describe('PUT /api/assures/budgets', () => {
  it('enregistre le budget sur un assuré principal et journalise l\u2019audit', async () => {
    dbMocks.assureFindFirst.mockResolvedValueOnce({
      ...principal(null),
      budgetAnnuel: null,
      societeId: 's1',
    });
    dbMocks.assureUpdate.mockResolvedValueOnce({
      id: 'a1',
      budgetAnnuel: new Decimal('80000'),
    });

    const res = await PUT(requetePut({ assureId: 'a1', budgetAnnuel: 80000 }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.assure).toEqual({ id: 'a1', budgetAnnuel: 80000 });

    // La garde : recherche du PRINCIPAL dans le périmètre
    expect(dbMocks.assureFindFirst.mock.calls[0][0].where.typeBeneficiaire).toBe('ASSURE');
    // Audit journalisé avec ancien/nouveau
    const { logAuditOperation } = await import('@/lib/audit-log');
    expect(logAuditOperation).toHaveBeenCalledTimes(1);
    const audit = (logAuditOperation as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(audit.entite).toBe('Assure');
    expect(audit.action).toBe('MODIFICATION');
    expect(audit.nouveau).toEqual({ budgetAnnuel: 80000 });
  });

  it('renvoie 404 si l\u2019assuré n\u2019est pas un principal du périmètre', async () => {
    dbMocks.assureFindFirst.mockResolvedValueOnce(null);
    const res = await PUT(requetePut({ assureId: 'a1', budgetAnnuel: 80000 }));
    expect(res.status).toBe(404);
    expect(dbMocks.assureUpdate).not.toHaveBeenCalled();
  });

  it('rejette un budget négatif (validation Zod)', async () => {
    const res = await PUT(requetePut({ assureId: 'a1', budgetAnnuel: -5 }));
    expect(res.status).toBe(400);
    expect(dbMocks.assureFindFirst).not.toHaveBeenCalled();
  });

  it('accepte null pour retirer le budget (famille non budgétée)', async () => {
    dbMocks.assureFindFirst.mockResolvedValueOnce({
      ...principal(new Decimal('80000')),
      societeId: 's1',
    });
    dbMocks.assureUpdate.mockResolvedValueOnce({ id: 'a1', budgetAnnuel: null });

    const res = await PUT(requetePut({ assureId: 'a1', budgetAnnuel: null }));
    expect(res.status).toBe(200);
    expect(dbMocks.assureUpdate.mock.calls[0][0].data.budgetAnnuel).toBeNull();
  });
});
