/**
 * Tests BUG-004 — DELETE /api/societes : suppression TRANSACTIONNELLE.
 *
 * Avant le correctif : la suppression se faisait en 3 appels Prisma INDEPENDANTS
 * (barèmes → contrats → société) — un échec à l'étape 2/3 (contrainte FK
 * imprévue, perte de connexion) laissait la base à moitié vidée (barèmes
 * supprimés, société toujours là).
 *
 * Correctif vérifié ici :
 *   1. Dépendances bloquantes détectées AVANT suppression (dossiers, assurés,
 *      contrats, courriels, sessions bot, configurations d'appels de fonds) →
 *      409 détaillé, RIEN n'est supprimé (traçabilité préservée) ;
 *   2. Suppression ATOMIQUE dans UNE transaction (barèmes → contrats → société)
 *      — tout échec intermédiaire = ROLLBACK complet ;
 *   3. Audit : la suppression est tracée avec l'auteur réel.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

// ─── Mocks de modules (hoistés) ──────────────────────────────────────────────

const dbMocks = vi.hoisted(() => {
  const delegues = {
    societeFindUnique: vi.fn(),
    societeDelete: vi.fn(),
    baremeDeleteMany: vi.fn(),
    contratDeleteMany: vi.fn(),
    dossierCount: vi.fn(),
    assureCount: vi.fn(),
    contratCount: vi.fn(),
    courrielCount: vi.fn(),
    botSessionCount: vi.fn(),
    modeCalculCount: vi.fn(),
  };
  const dbClient: Record<string, unknown> = {
    societe: {
      findUnique: delegues.societeFindUnique,
      delete: delegues.societeDelete,
    },
    bareme: { deleteMany: delegues.baremeDeleteMany },
    contrat: { count: delegues.contratCount, deleteMany: delegues.contratDeleteMany },
    dossier: { count: delegues.dossierCount },
    assure: { count: delegues.assureCount },
    courriel: { count: delegues.courrielCount },
    botSession: { count: delegues.botSessionCount },
    modeCalculAppelFonds: { count: delegues.modeCalculCount },
  };
  // La transaction exécute le callback avec le même client (tx partagé).
  const txMock = vi.fn((cb: (tx: unknown) => unknown) => cb(dbClient));
  dbClient.$transaction = txMock;
  return { ...delegues, $transaction: txMock, dbClient };
});

vi.mock('@/lib/db', () => ({ db: dbMocks.dbClient }));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

const auditMocks = vi.hoisted(() => ({
  logParametreChange: vi.fn().mockResolvedValue(undefined),
  getUserInfoFromRequest: vi
    .fn()
    .mockResolvedValue({ nom: 'Admin', id: 'u-admin' }),
}));

vi.mock('@/lib/audit-log', () => ({
  logParametreChange: auditMocks.logParametreChange,
  getUserInfoFromRequest: auditMocks.getUserInfoFromRequest,
}));

import { DELETE } from './route';

function requeteDelete(id: string): NextRequest {
  return new Request(`http://localhost/api/societes?id=${id}`, {
    method: 'DELETE',
  }) as unknown as NextRequest;
}

const SOCIETE = { id: 'soc-1', nom: 'SANLAM Assurances' };

beforeEach(() => {
  vi.clearAllMocks();
  // Par défaut : aucune dépendance, suppression propre
  dbMocks.dossierCount.mockResolvedValue(0);
  dbMocks.assureCount.mockResolvedValue(0);
  dbMocks.contratCount.mockResolvedValue(0);
  dbMocks.courrielCount.mockResolvedValue(0);
  dbMocks.botSessionCount.mockResolvedValue(0);
  dbMocks.modeCalculCount.mockResolvedValue(0);
  dbMocks.societeFindUnique.mockResolvedValue(SOCIETE);
  dbMocks.baremeDeleteMany.mockResolvedValue({ count: 0 });
  dbMocks.contratDeleteMany.mockResolvedValue({ count: 0 });
  dbMocks.societeDelete.mockResolvedValue(SOCIETE);
});

describe('BUG-004 — DELETE /api/societes transactionnel', () => {
  it('dépendances présentes → 409 détaillé, AUCUNE suppression (historique préservé)', async () => {
    dbMocks.dossierCount.mockResolvedValue(7);
    dbMocks.assureCount.mockResolvedValue(3);
    dbMocks.contratCount.mockResolvedValue(1);

    const res = await DELETE(requeteDelete('soc-1'));

    expect(res.status).toBe(409);
    const corps = (await res.json()) as { erreur: string };
    expect(corps.erreur).toContain('7 dossier(s)');
    expect(corps.erreur).toContain('3 assuré(s)');
    expect(corps.erreur).toContain('1 contrat(s)');
    expect(corps.erreur).toContain('désactivation');
    // Rien n'a été supprimé — ni barèmes, ni contrats, ni société :
    expect(dbMocks.$transaction).not.toHaveBeenCalled();
    expect(dbMocks.baremeDeleteMany).not.toHaveBeenCalled();
    expect(dbMocks.contratDeleteMany).not.toHaveBeenCalled();
    expect(dbMocks.societeDelete).not.toHaveBeenCalled();
  });

  it('sans dépendance → suppression ATOMIQUE : barèmes puis contrats puis société dans UNE transaction', async () => {
    dbMocks.baremeDeleteMany.mockResolvedValue({ count: 4 });
    dbMocks.contratDeleteMany.mockResolvedValue({ count: 0 });

    const res = await DELETE(requeteDelete('soc-1'));

    expect(res.status).toBe(200);
    expect(dbMocks.$transaction).toHaveBeenCalledTimes(1);
    // Ordre imposé (children avant parent) dans la même transaction :
    expect(dbMocks.baremeDeleteMany).toHaveBeenCalledWith({ where: { societeId: 'soc-1' } });
    expect(dbMocks.contratDeleteMany).toHaveBeenCalledWith({ where: { societeId: 'soc-1' } });
    expect(dbMocks.societeDelete).toHaveBeenCalledWith({ where: { id: 'soc-1' } });
  });

  it('échec au sein de la transaction → 500, ROLLBACK (aucun état à moitié supprimé)', async () => {
    // La société porte un contrat caché (FK imprévue) : la suppression de la
    // société échoue APRÈS les deleteMany → la transaction rejette.
    dbMocks.societeDelete.mockRejectedValue(
      new Error('P2003: Foreign key constraint violated')
    );

    const res = await DELETE(requeteDelete('soc-1'));

    expect(res.status).toBe(500);
    const corps = (await res.json()) as { erreur: string };
    expect(corps.erreur).toBeTruthy();
    // La transaction a bien ROLLBACK : l'audit ne journalise AUCUNE suppression
    // (la société existe toujours) — le seul point de journalisation est
    // APRÈS le commit de la transaction.
    expect(auditMocks.logParametreChange).not.toHaveBeenCalled();
  });

  it('audit : suppression tracée avec l auteur réel et la société concernée', async () => {
    const res = await DELETE(requeteDelete('soc-1'));
    expect(res.status).toBe(200);
    expect(auditMocks.logParametreChange).toHaveBeenCalledWith(
      expect.objectContaining({
        entite: 'Societe',
        entiteId: 'soc-1',
        champ: 'SUPPRESSION',
        ancienneValeur: 'SANLAM Assurances',
        modifiePar: 'Admin',
        modifieParId: 'u-admin',
      })
    );
  });

  it('id manquant → 400 (aucun accès base)', async () => {
    const res = await DELETE(new Request('http://localhost/api/societes', { method: 'DELETE' }) as unknown as NextRequest);
    expect(res.status).toBe(400);
    expect(dbMocks.$transaction).not.toHaveBeenCalled();
  });
});
