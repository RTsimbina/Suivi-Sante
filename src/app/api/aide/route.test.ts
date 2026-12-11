/**
 * Tests de /api/aide — partie GÉRÉE de l'Aide & Prise en main (cahier §1/§2).
 * ────────────────────────────────────────────────────────────────────────────
 * GET (consultation, tous rôles internes), POST/PUT/DELETE (niveau
 * MODIFICATION du module « aide » exigé PAR LA MATRICE côté Node — ici on
 * teste le comportement applicatif ; la garde de niveau est couverte par
 * permissions-utilisateur.test.ts et l'invariant baseline). Chaque écriture
 * doit être journalisée ; DELETE est un soft delete (traçabilité).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const dbMocks = vi.hoisted(() => ({
  guideFindMany: vi.fn(),
  guideFindUnique: vi.fn(),
  guideCreate: vi.fn(),
  guideUpdate: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    guideAide: {
      findMany: dbMocks.guideFindMany,
      findUnique: dbMocks.guideFindUnique,
      create: dbMocks.guideCreate,
      update: dbMocks.guideUpdate,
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

import { GET, POST, PUT, DELETE } from './route';

const DG = { id: 'u-dg', nom: 'DG Randria', role: 'DIRECTION_GENERALE' };
const GUIDE = { id: 'ga1', titre: 'Déposer un dossier pas à pas', categorie: 'Prise en main', contenu: 'Étape 1 — ouvrir Accueil.\nÉtape 2 — remplir le formulaire.', ordre: 0, updatedAt: new Date('2026-12-11T08:00:00Z') };

function reqGet(): NextRequest {
  return new Request('https://innova.test/api/aide') as unknown as NextRequest;
}

function req(method: string, url: string, body?: unknown): NextRequest {
  return new Request(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }) as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  auditMocks.getUserInfoFromRequest.mockResolvedValue(DG);
  auditMocks.logAuditOperation.mockResolvedValue('op-1');
});

describe('GET /api/aide', () => {
  it('liste les guides ACTIFS triés par ordre puis création', async () => {
    dbMocks.guideFindMany.mockResolvedValue([GUIDE]);
    const res = await GET(reqGet());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.guides).toHaveLength(1);
    expect(data.guides[0].titre).toBe('Déposer un dossier pas à pas');
    expect(dbMocks.guideFindMany.mock.calls[0][0].where).toEqual({ actif: true });
    expect(dbMocks.guideFindMany.mock.calls[0][0].orderBy).toEqual([{ ordre: 'asc' }, { createdAt: 'asc' }]);
  });
});

describe('POST /api/aide', () => {
  it('crée un guide avec l\u2019auteur (trace) et journalise la publication', async () => {
    dbMocks.guideCreate.mockResolvedValue(GUIDE);
    const res = await POST(req('POST', 'https://innova.test/api/aide', {
      titre: '  Déposer un dossier pas à pas  ',
      categorie: 'Prise en main',
      contenu: 'Étape 1 — ouvrir Accueil.\nÉtape 2 — remplir le formulaire.',
      ordre: 0,
    }));
    expect(res.status).toBe(201);
    expect(dbMocks.guideCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ titre: 'Déposer un dossier pas à pas', auteurId: 'u-dg' }),
    }));
    expect(auditMocks.logAuditOperation.mock.calls[0][0]).toEqual(expect.objectContaining({
      entite: 'GuideAide', action: 'CREATION', module: 'Aide & Prise en main',
    }));
  });

  it('400 si le contenu est trop court', async () => {
    const res = await POST(req('POST', 'https://innova.test/api/aide', { titre: 'Un titre', categorie: 'FAQ', contenu: 'court' }));
    expect(res.status).toBe(400);
    expect(dbMocks.guideCreate).not.toHaveBeenCalled();
  });
});

describe('PUT /api/aide', () => {
  it('modifie un guide existant et journalise les diffs', async () => {
    dbMocks.guideFindUnique.mockResolvedValue({ ...GUIDE, actif: true });
    dbMocks.guideUpdate.mockResolvedValue({ ...GUIDE, titre: 'Déposer un dossier (2026)' });
    const res = await PUT(req('PUT', 'https://innova.test/api/aide', { id: 'ga1', titre: 'Déposer un dossier (2026)' }));
    expect(res.status).toBe(200);
    expect(dbMocks.guideUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'ga1' },
      data: { titre: 'Déposer un dossier (2026)' },
    }));
    expect(auditMocks.logAuditOperation.mock.calls[0][0]).toEqual(expect.objectContaining({
      entite: 'GuideAide', action: 'MODIFICATION',
      ancien: expect.objectContaining({ titre: 'Déposer un dossier pas à pas' }),
    }));
  });

  it('404 pour un guide inconnu ou désactivé', async () => {
    dbMocks.guideFindUnique.mockResolvedValue({ ...GUIDE, actif: false });
    const res = await PUT(req('PUT', 'https://innova.test/api/aide', { id: 'ga1', titre: 'Nouveau titre valide' }));
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/aide', () => {
  it('désactive le guide (soft delete) et journalise', async () => {
    dbMocks.guideFindUnique.mockResolvedValue({ ...GUIDE, actif: true });
    dbMocks.guideUpdate.mockResolvedValue({ ...GUIDE, actif: false });
    const res = await DELETE(req('DELETE', 'https://innova.test/api/aide?id=ga1'));
    expect(res.status).toBe(200);
    expect(dbMocks.guideUpdate).toHaveBeenCalledWith({ where: { id: 'ga1' }, data: { actif: false } });
    expect(auditMocks.logAuditOperation.mock.calls[0][0]).toEqual(expect.objectContaining({
      entite: 'GuideAide', action: 'SUPPRESSION',
    }));
  });

  it('400 sans id, 404 pour un id inconnu', async () => {
    expect((await DELETE(req('DELETE', 'https://innova.test/api/aide'))).status).toBe(400);
    dbMocks.guideFindUnique.mockResolvedValue(null);
    expect((await DELETE(req('DELETE', 'https://innova.test/api/aide?id=inconnu'))).status).toBe(404);
  });
});
