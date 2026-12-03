/**
 * Tests BUG-003 — POST /api/comptabilite/import-suivi : intégrité de l'import.
 *
 * Anciens défauts (corrigés et verrouillés ici) :
 *   1. le statut du fichier était posé TEL QUEL (ex. REJETE → PAYE possible) ;
 *   2. montantPaye écrit sans contrôle de plafond ;
 *   3. écritures indépendantes (pas de transaction) + findUnique N+1.
 *
 * Correctif vérifié ici : matrice DOSSIER_TRANSITIONS (BIZ-7) + plafond
 * bloquant + écriture ATOMIQUE (une transaction) + rapport précis par ligne.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const dbMocks = vi.hoisted(() => {
  const delegues = {
    dossierFindMany: vi.fn(),
    dossierUpdate: vi.fn(),
    importHistoriqueCreate: vi.fn(),
    importDossierCreateMany: vi.fn(),
  };
  const dbClient: Record<string, unknown> = {
    dossier: { findMany: delegues.dossierFindMany, update: delegues.dossierUpdate },
    importHistorique: { create: delegues.importHistoriqueCreate },
    importDossier: { createMany: delegues.importDossierCreateMany },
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

const parseFormDataMock = vi.fn();
vi.mock('@/lib/validation/parse', () => ({
  parseFormData: (...args: unknown[]) => parseFormDataMock(...args),
}));

const verifierPlafondAnnuelMock = vi.fn();
vi.mock('@/lib/plafond-check', () => ({
  verifierPlafondAnnuel: (...args: unknown[]) => verifierPlafondAnnuelMock(...args),
}));

const readExcelRowsMock = vi.fn();
vi.mock('@/lib/excel', () => ({
  readExcelRows: (...args: unknown[]) => readExcelRowsMock(...args),
}));

import { POST } from './route';

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function fichierSuivi(lignes: Record<string, unknown>[]): NextRequest {
  const file = new File(['contenu'], 'suivi.xlsx', { type: MIME_XLSX });
  const form = new FormData();
  form.append('file', file);
  readExcelRowsMock.mockResolvedValue({ rows: lignes });
  parseFormDataMock.mockResolvedValue({ success: true, data: { file } });
  return new Request('http://localhost/api/comptabilite/import-suivi', {
    method: 'POST',
    body: form,
  }) as unknown as NextRequest;
}

const DOSSIER = {
  id: 'd1',
  numeroDossier: 'SAN-2026-010',
  statut: 'EN_COMPTABILITE',
  montantPaye: null,
  datePaiement: null,
  referencePaiement: null,
  moyenPaiement: null,
  historique: null,
  assureId: 'a1',
  societeId: 's1',
  typeDossier: 'CONSULTATION',
  dateSoins: new Date('2026-03-01'),
  dateReception: new Date('2026-03-02'),
};

beforeEach(() => {
  vi.clearAllMocks();
  verifierPlafondAnnuelMock.mockResolvedValue({
    autorise: true,
    raison: 'OK',
    message: '',
    details: {},
  });
  dbMocks.dossierUpdate.mockResolvedValue({});
  dbMocks.importHistoriqueCreate.mockResolvedValue({ id: 'imp-1' });
  dbMocks.importDossierCreateMany.mockResolvedValue({ count: 1 });
  dbMocks.dossierFindMany.mockResolvedValue([DOSSIER]);
});

describe('Circuit cible — import-suivi : AUCUN statut ne provient de l\u2019import', () => {
  it('REJETE (terminal) : statut conservé, colonne Statut ignorée avec avertissement, paiements importés', async () => {
    dbMocks.dossierFindMany.mockResolvedValue([{ ...DOSSIER, statut: 'REJETE' }]);

    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', Statut: 'PAYE', MontantPaye: 20000 },
    ]));
    const corps = (await res.json()) as { anomalies: { champ: string; message: string }[] };

    expect(res.status).toBe(200);
    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBeUndefined();
    expect(data.montantPaye).toBe(20000);
    expect(data.montantCompta).toBe(20000);
    const warn = corps.anomalies.find((a) => a.champ === 'Statut');
    expect(warn?.message).toContain('ignorée');
    expect(warn?.message).toContain('REJETE');
  });

  it('EN_COMPTABILITE : colonne Statut EN_PAIEMENT ignorée — le rapprochement seul ouvre EN_PAIEMENT', async () => {
    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', Statut: 'EN_PAIEMENT' },
    ]));
    const corps = (await res.json()) as { nbSucces: number; anomalies: { champ: string; message: string }[] };

    expect(corps.nbSucces).toBe(1);
    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBeUndefined();
    expect(corps.anomalies.some((a) => a.champ === 'Statut')).toBe(true);
  });

  it('EN_PAIEMENT → VALIDE (retour en arrière) : colonne ignorée avec avertissement', async () => {
    dbMocks.dossierFindMany.mockResolvedValue([{ ...DOSSIER, statut: 'EN_PAIEMENT' }]);

    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', Statut: 'VALIDE' },
    ]));
    const corps = (await res.json()) as { anomalies: { champ: string }[] };

    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBeUndefined();
    expect(corps.anomalies.some((a) => a.champ === 'Statut')).toBe(true);
  });

  it('VALIDE : seule transition posée = VALIDE → EN_COMPTABILITE (prise en charge comptable)', async () => {
    dbMocks.dossierFindMany.mockResolvedValue([{ ...DOSSIER, statut: 'VALIDE' }]);

    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', MontantPaye: 30000 },
    ]));
    const corps = await res.json();

    expect(corps.nbSucces).toBe(1);
    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBe('EN_COMPTABILITE');
    expect(data.montantCompta).toBe(30000);
  });
});

describe('BUG-003 — import-suivi : plafond annuel bloquant par ligne', () => {
  it('plafond dépassé → ligne refusée avec motif exact, aucune écriture', async () => {
    verifierPlafondAnnuelMock.mockResolvedValue({
      autorise: false,
      raison: 'MONTANT_DEPASSE_RELIQUAT',
      message: 'Montant supérieur au reliquat',
      details: {},
    });

    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', MontantPaye: 900_000_000 },
    ]));
    const corps = (await res.json()) as { nbSucces: number; nbErreurs: number; anomalies: { champ: string }[] };

    expect(corps.nbSucces).toBe(0);
    expect(corps.nbErreurs).toBe(1);
    expect(dbMocks.dossierUpdate).not.toHaveBeenCalled();
    expect(corps.anomalies.some((a) => a.champ === 'PLAFOND')).toBe(true);
  });
});

describe('BUG-003 — import-suivi : écriture ATOMIQUE', () => {
  it('dossiers + historique + lignes de détail dans UNE transaction', async () => {
    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', Statut: 'EN_PAIEMENT', MontantPaye: 1000 },
      { NumeroDossier: 'INCONNU-99' }, // ignorée
    ]));
    const corps = await res.json();

    expect(corps.nbSucces).toBe(1);
    expect(dbMocks.$transaction).toHaveBeenCalledTimes(1);
    expect(dbMocks.importHistoriqueCreate).toHaveBeenCalledTimes(1);
    expect(dbMocks.importDossierCreateMany).toHaveBeenCalledTimes(1);
    const lignes = dbMocks.importDossierCreateMany.mock.calls[0][0].data;
    expect(lignes).toHaveLength(2);
  });

  it('échec transaction → 500 (rollback intégral, aucun dossier modifié)', async () => {
    dbMocks.$transaction.mockRejectedValueOnce(new Error('P1001'));

    const res = await POST(fichierSuivi([
      { NumeroDossier: 'SAN-2026-010', MontantPaye: 1000 },
    ]));

    expect(res.status).toBe(500);
    expect(dbMocks.dossierUpdate).not.toHaveBeenCalled();
  });
});
