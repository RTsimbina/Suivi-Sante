/**
 * Cartographie §3 — filtre catégorie TP/RD de la route de liste :
 * ?categorieDossier=REGLEMENT_PRESTATAIRE (tiers payant, règlement
 * prestataire) ou REMBOURSEMENT_ASSURE (remboursement direct) est traduit
 * en where Prisma ; toute autre valeur de paramètre est ignorée.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const authMocks = vi.hoisted(() => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

const dbMocks = vi.hoisted(() => ({
  dossierFindMany: vi.fn().mockResolvedValue([]),
  dossierCount: vi.fn().mockResolvedValue(0),
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: authMocks.checkAuth,
}));

vi.mock('@/lib/db', () => ({
  db: {
    dossier: {
      findMany: dbMocks.dossierFindMany,
      count: dbMocks.dossierCount,
    },
  },
}));

import { GET as getDossiers } from './route';

function requete(path: string): NextRequest {
  const r = new Request(`http://localhost${path}`, {
    headers: { 'x-user-id': 'u-admin', 'x-user-role': 'ADMINISTRATEUR' },
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL(`http://localhost${path}`) });
  return r as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  authMocks.checkAuth.mockResolvedValue(null);
  dbMocks.dossierFindMany.mockResolvedValue([]);
  dbMocks.dossierCount.mockResolvedValue(0);
});

describe('GET /api/dossiers — filtre categorieDossier (TP/RD)', () => {
  it('filtre les règlements prestataire (TP)', async () => {
    const res = await getDossiers(requete('/api/dossiers?categorieDossier=REGLEMENT_PRESTATAIRE'));
    expect(res.status).toBe(200);
    expect(dbMocks.dossierFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { categorieDossier: 'REGLEMENT_PRESTATAIRE' } })
    );
    expect(dbMocks.dossierCount).toHaveBeenCalledWith({ where: { categorieDossier: 'REGLEMENT_PRESTATAIRE' } });
  });

  it('filtre les remboursements assurés (RD)', async () => {
    await getDossiers(requete('/api/dossiers?categorieDossier=REMBOURSEMENT_ASSURE'));
    expect(dbMocks.dossierFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { categorieDossier: 'REMBOURSEMENT_ASSURE' } })
    );
  });

  it('ignore une valeur de paramètre inconnue (aucun filtre catégorie)', async () => {
    await getDossiers(requete('/api/dossiers?categorieDossier=PIRATE'));
    const appel = dbMocks.dossierFindMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect(appel.where.categorieDossier).toBeUndefined();
  });

  it('sans paramètre : aucun filtre catégorie', async () => {
    await getDossiers(requete('/api/dossiers'));
    const appel = dbMocks.dossierFindMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect(appel.where.categorieDossier).toBeUndefined();
  });
});
