/**
 * Tests — POST /api/comptabilite/import-sage : intégrité de l'import.
 *
 * Circuit cible §1/§7 (verrouillé ici) :
 *   1. AUCUN statut ne provient de l'import : l'ancien auto-statut
 *      (montant+date → PAYE, sinon EN_PAIEMENT) est supprimé — un fichier ne
 *      fait JAMAIS passer un dossier dans le circuit de paiement. La seule
 *      transition posée est VALIDE → EN_COMPTABILITE (prise en charge
 *      comptable) ; une colonne Statut du fichier est ignorée avec
 *      avertissement ;
 *   2. le fichier alimente montantCompta (rapprochement ISA × Comptabilité) ;
 *   3. plafond bloquant par ligne (montantPaye) ;
 *   4. écriture ATOMIQUE dans une seule transaction Prisma.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

// ─── Mocks de modules (hoistés) ──────────────────────────────────────────────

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

// parseFormData mocké : un fichier SAGE .xlsx valide est « uploadé »
const parseFormDataMock = vi.fn();
vi.mock('@/lib/validation/parse', () => ({
  parseFormData: (...args: unknown[]) => parseFormDataMock(...args),
}));

// Contrôle de plafond : comportement configurable par test
const verifierPlafondAnnuelMock = vi.fn();
vi.mock('@/lib/plafond-check', () => ({
  verifierPlafondAnnuel: (...args: unknown[]) => verifierPlafondAnnuelMock(...args),
}));

// Lecture Excel mockée : lignes configurables par test
const readExcelRowsMock = vi.fn();
vi.mock('@/lib/excel', () => ({
  readExcelRows: (...args: unknown[]) => readExcelRowsMock(...args),
}));

import { POST } from './route';

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function fichierSage(lignes: Record<string, unknown>[]): NextRequest {
  const file = new File(['contenu'], 'reglements.xlsx', { type: MIME_XLSX });
  const form = new FormData();
  form.append('file', file);
  readExcelRowsMock.mockResolvedValue({ rows: lignes });
  parseFormDataMock.mockResolvedValue({ success: true, data: { file } });
  return new Request('http://localhost/api/comptabilite/import-sage', {
    method: 'POST',
    body: form,
  }) as unknown as NextRequest;
}

const DOSSIER_RECU = {
  id: 'd1',
  numeroDossier: 'SAN-2026-001',
  statut: 'RECU',
  montantPaye: null,
  montantReclame: 100_000,
  montantValide: null,
  historique: null,
  assureId: 'a1',
  societeId: 's1',
  typeDossier: 'HOSPITALISATION',
  dateSoins: new Date('2026-02-10'),
  dateReception: new Date('2026-02-12'),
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
  dbMocks.dossierFindMany.mockResolvedValue([DOSSIER_RECU]);
});

describe('Circuit cible — import-sage : AUCUN statut ne provient de l\u2019import', () => {
  it('RECU : paiements importés, statut CONSERVÉ (aucun auto-statut PAYE), montantCompta alimenté', async () => {
    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 50000, DatePaiement: '15/03/2026' },
    ]));
    const corps = (await res.json()) as {
      nbSucces: number;
      anomalies: { type: string; champ: string; message: string }[];
    };

    expect(res.status).toBe(200);
    expect(corps.nbSucces).toBe(1);
    expect(dbMocks.dossierUpdate).toHaveBeenCalledTimes(1);
    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    // Paiement importé…
    expect(data.montantPaye).toBe(50000);
    // …donnée COMPTABILITÉ du rapprochement…
    expect(data.montantCompta).toBe(50000);
    // …mais AUCUN statut : seul le rapprochement CONFIRMÉ ouvre EN_PAIEMENT.
    expect(data.statut).toBeUndefined();
    // Aucun avertissement statut (aucune colonne Statut fournie).
    expect(corps.anomalies.some((a) => a.champ === 'Statut' || a.champ === 'StatutPaiement')).toBe(false);
  });

  it('colonne Statut du fichier (PAYE) → ignorée avec avertissement explicite, statut conservé', async () => {
    dbMocks.dossierFindMany.mockResolvedValue([{ ...DOSSIER_RECU, statut: 'EN_PAIEMENT' }]);

    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 50000, DatePaiement: '15/03/2026', StatutPaiement: 'PAYE' },
    ]));
    const corps = await res.json();

    expect(corps.nbSucces).toBe(1);
    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    // AUCUN statut ne provient de l'import — EN_PAIEMENT → PAYE exige une
    // confirmation comptable explicite (PATCH avec preuve), pas un fichier.
    expect(data.statut).toBeUndefined();
    const statutWarn = corps.anomalies.find((a) => a.champ === 'StatutPaiement');
    expect(statutWarn).toBeDefined();
    expect(statutWarn?.message).toContain('ignorée');
    expect(statutWarn?.message).toContain('EN_PAIEMENT');
  });

  it('VALIDE → EN_COMPTABILITE : prise en charge comptable (seule transition posée)', async () => {
    dbMocks.dossierFindMany.mockResolvedValue([{ ...DOSSIER_RECU, statut: 'VALIDE' }]);

    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 50000, DatePaiement: '15/03/2026' },
    ]));
    const corps = await res.json();

    expect(corps.nbSucces).toBe(1);
    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    // Le dossier validé dont les données comptables arrivent est « pris en
    // charge dans le processus comptable » — jamais EN_PAIEMENT ici.
    expect(data.statut).toBe('EN_COMPTABILITE');
    expect(data.montantCompta).toBe(50000);
  });

  it('dossier REJETE : statut conservé (terminal), paiements importés sans avertissement', async () => {
    dbMocks.dossierFindMany.mockResolvedValue([{ ...DOSSIER_RECU, statut: 'REJETE' }]);

    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 50000, DatePaiement: '15/03/2026' },
    ]));
    const corps = (await res.json()) as { anomalies: { champ: string }[] };

    const data = dbMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBeUndefined(); // REJETE est terminal
    expect(data.montantPaye).toBe(50000);
    // Aucun avertissement statut (aucune colonne fournie — données importées
    // pour traçabilité, statut intact).
    expect(corps.anomalies.some((a) => a.champ === 'Statut' || a.champ === 'StatutPaiement')).toBe(false);
  });
});

describe('BUG-003 — import-sage : plafond annuel bloquant par ligne', () => {
  it('plafond dépassé (PLAFOND_GLOBAL_ATTEINT) → ligne REFUSÉE, aucune écriture pour elle', async () => {
    verifierPlafondAnnuelMock.mockResolvedValue({
      autorise: false,
      raison: 'PLAFOND_GLOBAL_ATTEINT',
      message: 'Plafond annuel global épuisé',
      details: {},
    });

    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 999_999_999, DatePaiement: '15/03/2026' },
    ]));
    const corps = (await res.json()) as { nbSucces: number; nbErreurs: number; anomalies: { champ: string; message: string }[] };

    expect(corps.nbSucces).toBe(0);
    expect(corps.nbErreurs).toBe(1);
    expect(dbMocks.dossierUpdate).not.toHaveBeenCalled();
    const plafondAno = corps.anomalies.find((a) => a.champ === 'PLAFOND');
    expect(plafondAno?.message).toContain('[PLAFOND]');
    expect(plafondAno?.message).toContain('PLAFOND_GLOBAL_ATTEINT');
  });

  it('plafond OK (raison OK) → écriture autorisée', async () => {
    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 10000, DatePaiement: '15/03/2026' },
    ]));
    const corps = await res.json();
    expect(corps.nbSucces).toBe(1);
    expect(dbMocks.dossierUpdate).toHaveBeenCalledTimes(1);
  });

  it('plafond NON bloquant (ACTE_NON_COVERT absent de la liste) → écriture conservée', async () => {
    verifierPlafondAnnuelMock.mockResolvedValue({
      autorise: false,
      raison: 'ACTE_NON_COVERT',
      message: 'Acte non couvert',
      details: {},
    });

    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 10000, DatePaiement: '15/03/2026' },
    ]));
    const corps = await res.json();
    // Aligné sur /api/import : seuls les motifs de PLAFOND bloquent —
    // ACTE_NON_COVERT ne fait pas partie des motifs bloquants.
    expect(corps.nbSucces).toBe(1);
  });
});

describe('BUG-003 — import-sage : écriture ATOMIQUE', () => {
  it('toutes les écritures (dossiers + historique + lignes) dans UNE transaction', async () => {
    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 10000, DatePaiement: '15/03/2026' },
      { NumeroDossier: 'INCONNU-42', MontantPaye: 500 }, // ignoré (dossier absent)
    ]));
    const corps = await res.json();

    expect(corps.nbSucces).toBe(1);
    expect(corps.nbIgnorees).toBe(1);
    expect(dbMocks.$transaction).toHaveBeenCalledTimes(1);
    // Ordre interne : historique d'import + mises à jour + lignes de détail
    expect(dbMocks.importHistoriqueCreate).toHaveBeenCalledTimes(1);
    expect(dbMocks.dossierUpdate).toHaveBeenCalledTimes(1);
    expect(dbMocks.importDossierCreateMany).toHaveBeenCalledTimes(1);
    // Les 2 lignes (succès + ignorée) sont reportées précisément :
    const lignes = dbMocks.importDossierCreateMany.mock.calls[0][0].data;
    expect(lignes).toHaveLength(2);
    expect(lignes.map((l: { statutImport: string }) => l.statutImport).sort()).toEqual(['IGNOREE', 'SUCCES']);
  });

  it('échec au sein de la transaction → 500, TOUT est annulé (rollback)', async () => {
    dbMocks.$transaction.mockRejectedValueOnce(new Error('P1001: connexion perdue'));

    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 10000, DatePaiement: '15/03/2026' },
    ]));

    expect(res.status).toBe(500);
    // Aucun dossier « à moitié importé » : la transaction a tout annulé.
    expect(dbMocks.dossierUpdate).not.toHaveBeenCalled();
  });

  it('rapport précis : chaque ligne porte son statut et son motif', async () => {
    const res = await POST(fichierSage([
      { NumeroDossier: 'SAN-2026-001', MontantPaye: 10000, DatePaiement: '15/03/2026' }, // succès
      { NumeroDossier: 'INCONNU-42', MontantPaye: 500 },                                  // ignorée
      { NumeroDossier: '', MontantPaye: 100 },                                            // erreur
    ]));
    const corps = (await res.json()) as { nbSucces: number; nbIgnorees: number; nbErreurs: number };

    expect(corps.nbSucces).toBe(1);
    expect(corps.nbIgnorees).toBe(1);
    expect(corps.nbErreurs).toBe(1);
    const lignes = dbMocks.importDossierCreateMany.mock.calls[0][0].data;
    expect(lignes).toHaveLength(3);
  });
});
