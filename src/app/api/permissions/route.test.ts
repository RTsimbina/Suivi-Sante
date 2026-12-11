/**
 * Tests de /api/permissions — espace unique d'administration des accès.
 * ────────────────────────────────────────────────────────────────────────────
 * Appels directs des handlers (comme un client forgé) : la garde checkAuth
 * est simulée côté JWT, la couche Prisma mockée. Couvre :
 *   - GET liste : rôles internes uniquement ;
 *   - GET détail : effectifs + surcharges + plafonds Edge ;
 *   - PUT : validation (module inconnu, niveau invalide, dépassement de
 *     plafond Edge), garde anti-auto-verrouillage, écriture + journal.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

// ─── Mocks hoistés ───────────────────────────────────────────────────────────

const dbMocks = vi.hoisted(() => ({
  utilisateurFindMany: vi.fn(),
  utilisateurFindUnique: vi.fn(),
  permissionFindMany: vi.fn(),
  permissionUpsert: vi.fn(),
  permissionDeleteMany: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    utilisateur: {
      findMany: dbMocks.utilisateurFindMany,
      findUnique: dbMocks.utilisateurFindUnique,
    },
    permissionUtilisateur: {
      findMany: dbMocks.permissionFindMany,
      upsert: dbMocks.permissionUpsert,
      deleteMany: dbMocks.permissionDeleteMany,
    },
  },
}));

vi.mock('@/lib/authorize', () => ({
  // checkAuth → null : requête authentifiée ADMIN (la garde Edge est testée
  // ailleurs via matchPermission).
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

import { GET, PUT } from './route';

const ADMIN = { id: 'admin1', nom: 'Admin InnovA', role: 'ADMINISTRATEUR' };
const DG_USER = { id: 'u-dg', nom: 'DG Randria', email: 'dg@innova.mg', role: 'DIRECTION_GENERALE', actif: true, serviceResponsable: null };

function reqGet(url: string): NextRequest {
  return new Request(url) as unknown as NextRequest;
}

function reqPut(url: string, body: unknown): NextRequest {
  return new Request(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  auditMocks.getUserInfoFromRequest.mockResolvedValue(ADMIN);
  auditMocks.logAuditOperation.mockResolvedValue('op-1');
});

// ─── GET ─────────────────────────────────────────────────────────────────────

describe('GET /api/permissions', () => {
  it('liste les utilisateurs INTERNES uniquement (portails hors matrice)', async () => {
    dbMocks.utilisateurFindMany.mockResolvedValue([DG_USER]);
    const res = await GET(reqGet('https://innova.test/api/permissions'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.utilisateurs).toHaveLength(1);
    // where role notIn externes — vérifie le filtre serveur
    const where = dbMocks.utilisateurFindMany.mock.calls[0][0].where;
    expect(where.role.notIn).toEqual(['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'PRESTATAIRE']);
  });

  it('détail : effectifs = défauts du rôle + surcharges, plafonds fournis', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue(DG_USER);
    dbMocks.permissionFindMany
      .mockResolvedValueOnce([{ vue: 'comptabilite', niveau: 'CONSULTATION', accordeParId: 'admin1', updatedAt: new Date() }])
      .mockResolvedValueOnce([{ vue: 'comptabilite', niveau: 'CONSULTATION', accordeParId: 'admin1', updatedAt: new Date() }]);
    const res = await GET(reqGet('https://innova.test/api/permissions?utilisateurId=u-dg'));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.utilisateur.role).toBe('DIRECTION_GENERALE');
    expect(data.effectifs.comptabilite).toBe('CONSULTATION'); // surcharge
    expect(data.effectifs.dossiers).toBe('CONSULTATION');     // défaut DG
    expect(data.effectifs.aide).toBe('MODIFICATION');         // défaut DG (§2)
    expect(data.plafonds.comptabilite).toBe('CONSULTATION');  // plafond Edge DG
    expect(data.plafonds.utilisateurs).toBe('ADMINISTRATION'); // baseline complète
  });

  it('404 pour un utilisateur inconnu', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue(null);
    const res = await GET(reqGet('https://innova.test/api/permissions?utilisateurId=inexistant'));
    expect(res.status).toBe(404);
  });

  it('400 pour un compte de portail (hors matrice)', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue({ ...DG_USER, role: 'PORTAIL_CLIENT' });
    const res = await GET(reqGet('https://innova.test/api/permissions?utilisateurId=u-portail'));
    expect(res.status).toBe(400);
  });
});

// ─── PUT ─────────────────────────────────────────────────────────────────────

describe('PUT /api/permissions', () => {
  it('enregistre une surcharge CONSULTATION ≤ plafond et journalise', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue(DG_USER);
    dbMocks.permissionFindMany
      .mockResolvedValueOnce([])   // surcharges avant (niveauxEffectifs)
      .mockResolvedValueOnce([])   // surcharges brutes avant
      .mockResolvedValue([{ vue: 'technique', niveau: 'CONSULTATION', accordeParId: 'admin1', updatedAt: new Date() }]);
    dbMocks.permissionUpsert.mockResolvedValue({});
    dbMocks.permissionDeleteMany.mockResolvedValue({});

    const res = await PUT(reqPut('https://innova.test/api/permissions', {
      utilisateurId: 'u-dg',
      permissions: { technique: 'CONSULTATION', journal: null },
    }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(dbMocks.permissionUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { utilisateurId_vue: { utilisateurId: 'u-dg', vue: 'technique' } },
      create: expect.objectContaining({ niveau: 'CONSULTATION', accordeParId: 'admin1' }),
    }));
    expect(dbMocks.permissionDeleteMany).toHaveBeenCalledWith({ where: { utilisateurId: 'u-dg', vue: 'journal' } });
    expect(auditMocks.logAuditOperation).toHaveBeenCalledTimes(1);
    expect(auditMocks.logAuditOperation.mock.calls[0][0]).toEqual(expect.objectContaining({
      entite: 'Utilisateur',
      entiteId: 'u-dg',
      action: 'MODIFICATION',
    }));
  });

  it('400 si un module est inconnu', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue(DG_USER);
    const res = await PUT(reqPut('https://innova.test/api/permissions', {
      utilisateurId: 'u-dg',
      permissions: { 'module-fantome': 'CONSULTATION' },
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).erreur).toContain('Module inconnu');
  });

  it('400 si le niveau dépasse le plafond Edge du rôle (DG MODIFICATION sur comptabilite)', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue(DG_USER);
    const res = await PUT(reqPut('https://innova.test/api/permissions', {
      utilisateurId: 'u-dg',
      permissions: { comptabilite: 'MODIFICATION' }, // plafond DG = CONSULTATION
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).erreur).toContain('périmètre du rôle');
  });

  it('400 si l\u2019administrateur modifie ses propres accès (auto-verrouillage)', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue({ ...DG_USER, id: 'admin1', role: 'ADMINISTRATEUR' });
    const res = await PUT(reqPut('https://innova.test/api/permissions', {
      utilisateurId: 'admin1',
      permissions: { journal: 'CONSULTATION' },
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).erreur).toContain('propres accès');
  });

  it('400 si le corps est incomplet', async () => {
    const res = await PUT(reqPut('https://innova.test/api/permissions', { utilisateurId: 'u-dg' }));
    expect(res.status).toBe(400);
  });
});
