/**
 * Tests de /api/prestataires/groupes — REPAIR de la fonctionnalité dégradée :
 * l'interface appelle GET (liste) et POST (création) depuis le refactoring
 * P2, mais la route n'existait pas. La baseline Edge est déjà configurée :
 * GET pour les rôles internes du circuit (+ DG readOnly), POST réservé
 * ADMINISTRATEUR + TECHNIQUE. Ces tests couvrent le comportement applicatif
 * (liste, création, doublon, validation) — la garde de rôle est testée dans
 * permissions-utilisateur.test.ts via matchPermission.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const dbMocks = vi.hoisted(() => ({
  groupeFindMany: vi.fn(),
  groupeFindUnique: vi.fn(),
  groupeCreate: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    groupePrestataire: {
      findMany: dbMocks.groupeFindMany,
      findUnique: dbMocks.groupeFindUnique,
      create: dbMocks.groupeCreate,
    },
  },
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn(async () => null),
}));

const auditMocks = vi.hoisted(() => ({
  getUserInfoFromRequest: vi.fn(),
  logAuditOperation: vi.fn(),
}));

vi.mock('@/lib/audit-log', () => ({
  getUserInfoFromRequest: auditMocks.getUserInfoFromRequest,
  logAuditOperation: auditMocks.logAuditOperation,
}));

import { GET, POST } from './route';

const TECH = { id: 'u-tech', nom: 'Technicien Rakoto', role: 'TECHNIQUE' };

function reqGet(): NextRequest {
  return new Request('https://innova.test/api/prestataires/groupes') as unknown as NextRequest;
}

function reqPost(body: unknown): NextRequest {
  return new Request('https://innova.test/api/prestataires/groupes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  auditMocks.getUserInfoFromRequest.mockResolvedValue(TECH);
  auditMocks.logAuditOperation.mockResolvedValue('op-1');
});

describe('GET /api/prestataires/groupes', () => {
  it('liste les groupes avec leur nombre de prestataires (ordre alphabétique)', async () => {
    dbMocks.groupeFindMany.mockResolvedValue([
      { id: 'g1', nom: 'Cliniques Antananarivo', description: 'Réseau capitale', _count: { prestataires: 12 } },
      { id: 'g2', nom: 'Pharmacies provinciales', description: null, _count: { prestataires: 5 } },
    ]);
    const res = await GET(reqGet());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.groupes).toEqual([
      { id: 'g1', nom: 'Cliniques Antananarivo', description: 'Réseau capitale', nbPrestataires: 12 },
      { id: 'g2', nom: 'Pharmacies provinciales', description: null, nbPrestataires: 5 },
    ]);
    expect(dbMocks.groupeFindMany.mock.calls[0][0].orderBy).toEqual({ nom: 'asc' });
  });
});

describe('POST /api/prestataires/groupes', () => {
  it('crée un groupe, journalise la création et renvoie 201', async () => {
    dbMocks.groupeFindUnique.mockResolvedValue(null);
    dbMocks.groupeCreate.mockResolvedValue({ id: 'g-new', nom: 'Cliniques Toamasina', description: null });
    const res = await POST(reqPost({ nom: '  Cliniques Toamasina  ', description: null }));
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(dbMocks.groupeCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: { nom: 'Cliniques Toamasina', description: null },
    }));
    expect(auditMocks.logAuditOperation).toHaveBeenCalledTimes(1);
    expect(auditMocks.logAuditOperation.mock.calls[0][0]).toEqual(expect.objectContaining({
      entite: 'GroupePrestataire',
      action: 'CREATION',
      module: 'Prestataires',
    }));
  });

  it('refuse un doublon de nom (409, message clair)', async () => {
    dbMocks.groupeFindUnique.mockResolvedValue({ id: 'g1' });
    const res = await POST(reqPost({ nom: 'Cliniques Antananarivo' }));
    expect(res.status).toBe(409);
    expect((await res.json()).erreur).toContain('existe déjà');
    expect(dbMocks.groupeCreate).not.toHaveBeenCalled();
  });

  it('valide le nom (400 si trop court)', async () => {
    const res = await POST(reqPost({ nom: 'C' }));
    expect(res.status).toBe(400);
  });
});
