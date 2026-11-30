/**
 * Tests de la route POST /api/appels-fonds — atomicité budget + garde-fous.
 *
 * P2 « Unifier le budget utilisé des contrats » (cahier des charges) :
 *   - le plafond est contrôlé sur la consommation RECALCULÉE depuis
 *     AppelDeFonds (agrégat SQL, appels non annulés) — plus jamais sur le
 *     champ cache ni sur un incrément local ;
 *   - après création, le champ cache Contrat.budgetUtilise est RÉÉCRIT
 *     depuis la vérité, dans la MÊME transaction ;
 *   - BIZ-6 : verrou FOR UPDATE sur le contrat, statut ACTIF exigé, date
 *     d'appel dans la période contractuelle, refus du dépassement.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { Decimal } from '@/lib/money';

// ─── Mocks de modules (hoistés) ──────────────────────────────────────────────

const txMocks = vi.hoisted(() => ({
  queryRaw: vi.fn().mockResolvedValue([]),
  contratFindUnique: vi.fn(),
  contratUpdate: vi.fn(),
  appelCreate: vi.fn(),
  appelAggregate: vi.fn(),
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

import { POST } from './route';

function requetePost(body: unknown): NextRequest {
  return new Request('http://localhost/api/appels-fonds', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const PAYLOAD_VALIDE = {
  contratId: 'clx-contrat-1',
  montant: 150000,
  dateAppel: '2026-09-11',
  observations: 'T3 2026',
};

/** Contrat actif, période 2026, budget 1 000 000 Ar. */
function contratValide() {
  return {
    id: 'clx-contrat-1',
    statut: 'ACTIF',
    dateDebut: new Date('2026-01-01'),
    dateFin: new Date('2026-12-31'),
    budgetAnnuel: 1000000,
    budgetUtilise: 1000, // champ cache : ignoré par la logique de vérité
  };
}

beforeEach(() => {
  // resetAllMocks (pas clearAllMocks) : vide aussi les files de
  // mockResolvedValueOnce — sinon les valeurs non consommées d'un test
  // fuient dans le suivant.
  vi.resetAllMocks();
  txMocks.queryRaw.mockResolvedValue([]);
  // $transaction(fn) → exécute fn avec un faux client tx
  dbMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      $queryRaw: txMocks.queryRaw,
      contrat: {
        findUnique: txMocks.contratFindUnique,
        update: txMocks.contratUpdate,
      },
      appelDeFonds: { create: txMocks.appelCreate, aggregate: txMocks.appelAggregate },
    })
  );
  // Agrégat par défaut : aucun appel consommant en base
  txMocks.appelAggregate.mockResolvedValue({ _sum: { montant: null } });
});

describe('POST /api/appels-fonds', () => {
  it('crée l’appel et RÉÉCRIT le budgetUtilise depuis la vérité (même transaction)', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());
    const appelCree = { id: 'appel-1', montant: 150000, statut: 'EN_ATTENTE' };
    txMocks.appelCreate.mockResolvedValue(appelCree);
    txMocks.contratUpdate.mockResolvedValue({});
    // 1er agrégat (contrôle plafond) : 1 000 Ar déjà consommés ;
    // 2e agrégat (synchronisation, après création) : 151 000 Ar.
    txMocks.appelAggregate
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(1000) } })
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(151000) } });

    const res = await POST(requetePost(PAYLOAD_VALIDE));

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toBe('appel-1');

    expect(txMocks.appelCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          contratId: 'clx-contrat-1',
          montant: 150000,
          statut: 'EN_ATTENTE',
        }),
      })
    );
    // Le cache est réécrit DEPUIS LA VÉRITÉ (plus aucun incrément local)
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '151000' },
    });
    expect(dbMocks.transaction).toHaveBeenCalledTimes(1);
  });

  it('BIZ-6 : verrouille la ligne du contrat (FOR UPDATE) AVANT la lecture du budget', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());
    txMocks.appelCreate.mockResolvedValue({ id: 'appel-1' });
    txMocks.contratUpdate.mockResolvedValue({});

    await POST(requetePost(PAYLOAD_VALIDE));

    expect(txMocks.queryRaw).toHaveBeenCalled();
    expect(String(txMocks.queryRaw.mock.calls[0][0])).toContain('FOR UPDATE');
    // le verrou précède la lecture du contrat
    expect(txMocks.contratFindUnique).toHaveBeenCalledAfter(txMocks.queryRaw);
  });

  it('BIZ-6 : contrat non ACTIF → 422, aucune écriture ni agrégat', async () => {
    txMocks.contratFindUnique.mockResolvedValue({ ...contratValide(), statut: 'RESILIE' });

    const res = await POST(requetePost(PAYLOAD_VALIDE));

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.erreur).toContain('non actif');
    expect(body.erreur).toContain('RESILIE');
    expect(txMocks.appelCreate).not.toHaveBeenCalled();
    expect(txMocks.contratUpdate).not.toHaveBeenCalled();
    expect(txMocks.appelAggregate).not.toHaveBeenCalled();
  });

  it('BIZ-6 : date d’appel hors période contractuelle → 422, aucune écriture', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());

    const res = await POST(requetePost({ ...PAYLOAD_VALIDE, dateAppel: '2027-03-15' }));

    expect(res.status).toBe(422);
    expect((await res.json()).erreur).toContain('période contractuelle');
    expect(txMocks.appelCreate).not.toHaveBeenCalled();
  });

  it('BIZ-6 : dépassement du budget annuel → 422 détaillé, aucune écriture', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());
    // Vérité recalculée : 900 000 Ar déjà consommés (hors annulés)
    txMocks.appelAggregate.mockResolvedValue({ _sum: { montant: new Decimal(900000) } });

    const res = await POST(requetePost(PAYLOAD_VALIDE)); // 900 000 + 150 000 > 1 000 000

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.erreur).toContain('Budget annuel insuffisant');
    expect(body.soldeDisponible).toBeDefined();
    expect(body.montantDemande).toBeDefined();
    expect(txMocks.appelCreate).not.toHaveBeenCalled();
    expect(txMocks.contratUpdate).not.toHaveBeenCalled();
  });

  it('BIZ-6 : montant exactement égal au solde disponible → accepté (borne incluse)', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());
    txMocks.appelCreate.mockResolvedValue({ id: 'appel-2' });
    txMocks.contratUpdate.mockResolvedValue({});
    txMocks.appelAggregate
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(850000) } }) // plafond
      .mockResolvedValueOnce({ _sum: { montant: new Decimal(1000000) } }); // sync

    const res = await POST(requetePost(PAYLOAD_VALIDE)); // 850 000 + 150 000 = 1 000 000

    expect(res.status).toBe(201);
    expect(txMocks.contratUpdate).toHaveBeenCalledWith({
      where: { id: 'clx-contrat-1' },
      data: { budgetUtilise: '1000000' },
    });
  });

  it('BIZ-6 : les appels ANNULE ne comptent PAS dans la vérité (clause statut)', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());
    txMocks.appelCreate.mockResolvedValue({ id: 'appel-3' });
    txMocks.contratUpdate.mockResolvedValue({});

    await POST(requetePost(PAYLOAD_VALIDE));

    // L'agrégat de vérité exclut les annulés
    expect(txMocks.appelAggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ statut: { not: 'ANNULE' } }),
        _sum: { montant: true },
      })
    );
  });

  it('renvoie 404 si le contrat est introuvable (et ne crée rien)', async () => {
    txMocks.contratFindUnique.mockResolvedValue(null);

    const res = await POST(requetePost(PAYLOAD_VALIDE));

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.erreur).toBe('Contrat introuvable');
    expect(txMocks.appelCreate).not.toHaveBeenCalled();
    expect(txMocks.contratUpdate).not.toHaveBeenCalled();
  });

  it('refuse un montant négatif ou nul (validation Zod, aucune écriture)', async () => {
    const res = await POST(requetePost({ ...PAYLOAD_VALIDE, montant: -500 }));

    expect([400, 422]).toContain(res.status);
    expect(dbMocks.transaction).not.toHaveBeenCalled();
    expect(txMocks.appelCreate).not.toHaveBeenCalled();
  });

  it('renvoie 500 si la réécriture du cache échoue (la transaction avorte la création)', async () => {
    txMocks.contratFindUnique.mockResolvedValue(contratValide());
    txMocks.appelCreate.mockResolvedValue({ id: 'appel-1' });
    txMocks.contratUpdate.mockRejectedValue(new Error('write conflict'));

    const res = await POST(requetePost(PAYLOAD_VALIDE));

    expect(res.status).toBe(500);
    // les deux opérations ont bien été tentées DANS la même transaction :
    // en base réelle, l'échec du update annulerait le create (rollback).
    expect(txMocks.appelCreate).toHaveBeenCalledTimes(1);
    expect(txMocks.contratUpdate).toHaveBeenCalledTimes(1);
  });
});
