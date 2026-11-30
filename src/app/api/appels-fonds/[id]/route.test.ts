/**
 * Tests de la route PATCH /api/appels-fonds/[id] — verrou de ligne + budget.
 *
 * P2 « Unifier le budget utilisé des contrats » (cahier des charges) :
 *   - plus AUCUN incrément/diff local : le plafond est contrôlé sur la
 *     consommation future RECALCULÉE (somme SQL des appels non annulés hors
 *     celui-ci + contribution finale de l'appel modifié) ;
 *   - après modification, le champ cache Contrat.budgetUtilise est RÉÉCRIT
 *     depuis la vérité (agrégat), dans la MÊME transaction — annulation,
 *     réactivation et ajustement de montant passent tous par le même chemin ;
 *   - BIZ-6 conservé : un appel ANNULE ne consomme pas le budget.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { Decimal } from '@/lib/money';

// ─── Mocks de modules (hoistés) ──────────────────────────────────────────────

const txMocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  appelFindUnique: vi.fn(),
  appelUpdate: vi.fn(),
  appelAggregate: vi.fn(),
  contratFindUnique: vi.fn(),
  contratUpdate: vi.fn(),
}));

const dbMocks = vi.hoisted(() => ({
  transaction: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: { $transaction: dbMocks.transaction },
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

import { PATCH } from './route';

function requetePatch(body: unknown): NextRequest {
  return new Request('http://localhost/api/appels-fonds/appel-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const CONTEXTE = { params: Promise.resolve({ id: 'appel-1' }) };

function appelValide() {
  return {
    id: 'appel-1',
    statut: 'EN_ATTENTE',
    montant: 100000,
    contratId: 'clx-contrat-1',
    contrat: { id: 'clx-contrat-1' },
  };
}

/** Contrat avec un budget large (1 000 000 Ar) pour les cas nominaux. */
function contratLarge() {
  return { id: 'clx-contrat-1', budgetAnnuel: 1000000, budgetUtilise: 100000 };
}

beforeEach(() => {
  // resetAllMocks (pas clearAllMocks) : vide aussi les files de
  // mockResolvedValueOnce — sinon les valeurs non consommées d'un test
  // fuient dans le suivant.
  vi.resetAllMocks();
  dbMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      $queryRaw: txMocks.queryRaw,
      contrat: {
        findUnique: txMocks.contratFindUnique,
        update: txMocks.contratUpdate,
      },
      appelDeFonds: {
        findUnique: txMocks.appelFindUnique,
        update: txMocks.appelUpdate,
        aggregate: txMocks.appelAggregate,
      },
    })
  );
  // SELECT … FOR UPDATE : retourne la ligne verrouillée
  txMocks.queryRaw.mockResolvedValue([{ id: 'appel-1' }]);
  // Agrégat par défaut : aucun autre appel consommant
  txMocks.appelAggregate.mockResolvedValue({ _sum: { montant: null } });
  txMocks.contratFindUnique.mockResolvedValue(contratLarge());
  txMocks.contratUpdate.mockResolvedValue({});
});

describe('PATCH /api/appels-fonds/[id]', () => {
  it('verrouille la ligne (FOR UPDATE) AVANT de lire l’appel', async () => {
    txMocks.appelFindUnique.mockResolvedValue(appelValide());
    txMocks.appelUpdate.mockResolvedValue({ id: 'appel-1', statut: 'REGLE' });

    const res = await PATCH(requetePatch({ statut: 'REGLE' }), CONTEXTE);

    expect(res.status).toBe(200);
    // le verrou a été pris avant la lecture de l'appel (ordre d'invocation)
    expect(txMocks.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      txMocks.appelFindUnique.mock.invocationCallOrder[0]
    );
  });

  it('contrôle le plafond sur la vérité recalculée puis réécrit le cache depuis la vérité', async () => {
    txMocks.appelFindUnique.mockResolvedValue(appelValide());
    txMocks.appelUpdate.mockResolvedValue({ id: 'appel-1', montant: 120000 });
    // 1er agrégat (hors appel-1) : 0 ; 2e (sync, appel-1 inclus) : 120 000
    txMocks.appelAggregate
      .mockResolvedValueOnce({ _sum: { montant: null } })
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(120000) } });

    const res = await PATCH(requetePatch({ montant: 120000 }), CONTEXTE);

    expect(res.status).toBe(200);
    // Le 1er agrégat exclut CET appel (contrôle « autres + contribution »)
    expect(txMocks.appelAggregate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ id: { not: 'appel-1' }, statut: { not: 'ANNULE' } }),
        _sum: { montant: true },
      })
    );
    // Le cache est réécrit DEPUIS LA VÉRITÉ (plus aucun increment/decrement)
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '120000' },
    });
    expect(txMocks.appelUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'appel-1' },
        data: expect.objectContaining({ montant: 120000 }),
      })
    );
  });

  it('BIZ-6 : passage à ANNULE → l’appel quitte la consommation (cache réécrit sans lui)', async () => {
    txMocks.appelFindUnique.mockResolvedValue(appelValide());
    txMocks.appelUpdate.mockResolvedValue({ id: 'appel-1', statut: 'ANNULE' });
    // autres : 300 000 ; vérité après annulation : 300 000 (sans appel-1)
    txMocks.appelAggregate
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(300000) } })
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(300000) } });

    const res = await PATCH(requetePatch({ statut: 'ANNULE' }), CONTEXTE);

    expect(res.status).toBe(200);
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '300000' },
    });
  });

  it('BIZ-6 : réactivation ANNULE → EN_ATTENTE → contrôlée puis comptée à nouveau', async () => {
    txMocks.appelFindUnique.mockResolvedValue({ ...appelValide(), statut: 'ANNULE' });
    txMocks.appelUpdate.mockResolvedValue({ id: 'appel-1', statut: 'EN_ATTENTE' });
    txMocks.appelAggregate
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(200000) } }) // autres
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(300000) } }); // vérité

    const res = await PATCH(requetePatch({ statut: 'EN_ATTENTE' }), CONTEXTE);

    expect(res.status).toBe(200);
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '300000' },
    });
  });

  it('BIZ-6 : réactivation au-delà du budget disponible → 422, aucune écriture', async () => {
    txMocks.appelFindUnique.mockResolvedValue({ ...appelValide(), statut: 'ANNULE' });
    txMocks.contratFindUnique.mockResolvedValue({
      id: 'clx-contrat-1', budgetAnnuel: 150000, budgetUtilise: 100000,
    });
    // autres : 100 000 + contribution 100 000 = 200 000 > 150 000
    txMocks.appelAggregate.mockResolvedValue({ _sum: { montant: new Decimal(100000) } });

    const res = await PATCH(requetePatch({ statut: 'EN_ATTENTE' }), CONTEXTE);

    expect(res.status).toBe(422);
    expect((await res.json()).erreur).toContain('Budget annuel insuffisant');
    expect(txMocks.contratUpdate).not.toHaveBeenCalled();
    expect(txMocks.appelUpdate).not.toHaveBeenCalled();
  });

  it('BIZ-6 : augmentation de montant au-delà du budget → 422, aucune écriture', async () => {
    txMocks.appelFindUnique.mockResolvedValue(appelValide());
    txMocks.contratFindUnique.mockResolvedValue({
      id: 'clx-contrat-1', budgetAnnuel: 115000, budgetUtilise: 100000,
    });
    // autres : 0 ; contribution 120 000 > 115 000
    txMocks.appelAggregate.mockResolvedValue({ _sum: { montant: null } });

    const res = await PATCH(requetePatch({ montant: 120000 }), CONTEXTE);

    expect(res.status).toBe(422);
    expect(txMocks.contratUpdate).not.toHaveBeenCalled();
    expect(txMocks.appelUpdate).not.toHaveBeenCalled();
  });

  it('BIZ-6 : édition du montant d’un appel ANNULÉ → pas de contrôle plafond, cache réécrit', async () => {
    txMocks.appelFindUnique.mockResolvedValue({ ...appelValide(), statut: 'ANNULE' });
    txMocks.appelUpdate.mockResolvedValue({ id: 'appel-1', montant: 120000 });
    // Aucun contrôle plafond (l'appel reste annulé) — 1er agrégat NON appelé ;
    // la synchronisation finale (2e) réécrit le cache depuis la vérité.
    txMocks.appelAggregate.mockResolvedValueOnce({ _sum: { montant: new Decimal(40000) } });

    const res = await PATCH(requetePatch({ montant: 120000 }), CONTEXTE);

    expect(res.status).toBe(200);
    expect(txMocks.appelAggregate).toHaveBeenCalledTimes(1); // sync seulement
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '40000' },
    });
    expect(txMocks.appelUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ montant: 120000 }),
      })
    );
  });

  it('transition de statut consommant (EN_ATTENTE → REGLE) → plafond contrôlé puis cache resynchronisé', async () => {
    txMocks.appelFindUnique.mockResolvedValue(appelValide());
    txMocks.appelUpdate.mockResolvedValue({ id: 'appel-1', statut: 'REGLE' });
    // la transition est un statutChange : plafond contrôlé (1er agrégat,
    // hors appel-1) puis vérité réécrite (2e, appel-1 inclus)
    txMocks.appelAggregate
      .mockResolvedValueOnce({ _sum: { montant: null } })
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(100000) } });

    const res = await PATCH(requetePatch({ statut: 'REGLE' }), CONTEXTE);

    expect(res.status).toBe(200);
    expect(txMocks.appelAggregate).toHaveBeenCalledTimes(2);
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '100000' },
    });
  });

  it('renvoie 404 si l’appel est introuvable (après verrou)', async () => {
    txMocks.appelFindUnique.mockResolvedValue(null);

    const res = await PATCH(requetePatch({ statut: 'REGLE' }), CONTEXTE);

    expect(res.status).toBe(404);
    expect(txMocks.appelUpdate).not.toHaveBeenCalled();
    expect(txMocks.contratUpdate).not.toHaveBeenCalled();
  });

  it('refuse un montant négatif (validation Zod, aucune écriture)', async () => {
    const res = await PATCH(requetePatch({ montant: -1000 }), CONTEXTE);

    expect([400, 422]).toContain(res.status);
    expect(dbMocks.transaction).not.toHaveBeenCalled();
  });
});
