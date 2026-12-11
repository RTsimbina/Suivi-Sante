/**
 * Workflow REÇU 2026-12 — API /api/notifications : liste strictement
 * personnelle (filtre destinataireId = JWT), compteur de non lues, marquage
 * individuel et global — un compte ne peut ni lire ni modifier les
 * notifications d'un autre.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const dbMocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    notification: {
      findMany: dbMocks.findMany,
      count: dbMocks.count,
      updateMany: dbMocks.updateMany,
    },
  },
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

import { GET } from '@/app/api/notifications/route';
import { POST as POST_LIRE } from '@/app/api/notifications/[id]/lire/route';
import { POST as POST_TOUT } from '@/app/api/notifications/lire-tout/route';

function requeteGet(params = ''): NextRequest {
  const r = new Request(`http://localhost/api/notifications${params}`, {
    method: 'GET',
    headers: { 'x-user-id': 'u-1' },
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL(`http://localhost/api/notifications${params}`) });
  return r as unknown as NextRequest;
}

function requetePost(): NextRequest {
  const r = new Request('http://localhost/api/notifications/n-1/lire', {
    method: 'POST',
    headers: { 'x-user-id': 'u-1' },
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL('http://localhost/api/notifications/n-1/lire') });
  return r as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  dbMocks.findMany.mockResolvedValue([]);
  dbMocks.count.mockResolvedValue(3);
  dbMocks.updateMany.mockResolvedValue({ count: 3 });
});

describe('GET /api/notifications — liste personnelle + compteur', () => {
  it('filtre IMPOSÉ destinataireId = compte du JWT (aucun paramètre client ne peut contourner)', async () => {
    const dbg = await GET(requeteGet('?destinataireId=victime&limit=100'));
    await GET(requeteGet('?destinataireId=victime&limit=100'));
    expect(dbMocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ destinataireId: 'u-1' }) }),
    );
    expect(dbMocks.count).toHaveBeenCalledWith({ where: { destinataireId: 'u-1', lue: false } });
  });

  it('?nonLuesSeules=1 restreint la liste aux non lues (compteur inchangé)', async () => {
    await GET(requeteGet('?nonLuesSeules=1'));
    expect(dbMocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ lue: false }) }),
    );
  });

  it('limite bornée (100 max)', async () => {
    await GET(requeteGet('?limit=5000'));
    expect(dbMocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });
});

describe('POST /api/notifications/[id]/lire — marquage individuel', () => {
  it('la notification d\\u2019un autre compte répond 404 (updateMany filtré par destinataire)', async () => {
    dbMocks.updateMany.mockResolvedValue({ count: 0 });
    const res = await POST_LIRE(requetePost(), { params: Promise.resolve({ id: 'n-42' }) } as unknown as never);
    expect(res.status).toBe(404);
    expect(dbMocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'n-42', destinataireId: 'u-1', lue: false } }),
    );
  });

  it('succès → lue posée avec horodatage + compteur recalculé', async () => {
    dbMocks.updateMany.mockResolvedValue({ count: 1 });
    dbMocks.count.mockResolvedValue(2);
    const res = await POST_LIRE(requetePost(), { params: Promise.resolve({ id: 'n-1' }) } as unknown as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, nonLues: 2 });
    const data = dbMocks.updateMany.mock.calls[0][0].data;
    expect(data.lue).toBe(true);
    expect(data.lueLe).toBeInstanceOf(Date);
  });
});

describe('POST /api/notifications/lire-tout — marquage global', () => {
  it('toutes les notifications du compte (et seulement les siennes) passent à lue', async () => {
    dbMocks.updateMany.mockResolvedValue({ count: 5 });
    const res = await POST_TOUT(requetePost());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, marquees: 5, nonLues: 0 });
    expect(dbMocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { destinataireId: 'u-1', lue: false } }),
    );
  });
});
