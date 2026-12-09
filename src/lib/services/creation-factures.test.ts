/**
 * Tests des contrôles de réception TP/RD (cartographie des deux formulaires).
 *
 * Règles de gestion vérifiées :
 *   TP — numéro TP unique (éviter les doublons) ;
 *        prestataire existant et actif dans le référentiel ;
 *        unicité de chaque facture pour le prestataire concerné ;
 *        montant global du dossier = SOMME des factures individuelles.
 *   RD — patient rattaché au souscripteur (société) et droits actifs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  sommeFactures,
  verifierFacturesTp,
  verifierAffiliationPatient,
  verifierNumeroDemande,
  type FacturesDb,
} from './creation-factures';

function dbMock(config: {
  prestataire?: { nom: string; actif: boolean } | null;
  numeroTPPris?: { numeroDossier: string } | null;
  facturePrise?: { numeroFacture: string; dossier: { numeroDossier: string } } | null;
  patient?: { nom: string; actif: boolean; societeId: string } | null;
} = {}): FacturesDb {
  return {
    prestataire: {
      findUnique: vi.fn().mockResolvedValue(
        config.prestataire === undefined ? { id: 'p1', nom: 'Clinique A', actif: true } : config.prestataire
      ),
    },
    dossier: {
      findFirst: vi.fn().mockResolvedValue(config.numeroTPPris ?? null),
    },
    factureDossier: {
      findFirst: vi.fn().mockResolvedValue(config.facturePrise ?? null),
    },
    assure: {
      findUnique: vi.fn().mockResolvedValue(config.patient ?? null),
    },
  } as unknown as FacturesDb;
}

const FACTURES_OK = [
  { numeroFacture: 'FAC-001', montant: 150000 },
  { numeroFacture: 'FAC-002', montant: 250000 },
  { numeroFacture: 'FAC-003', montant: 100000 },
];

beforeEach(() => vi.clearAllMocks());

describe('sommeFactures — montant global du dossier TP', () => {
  it('total du dossier TP = somme des factures individuelles (exemple de la spécification)', () => {
    // TP-2026-001 : 150 000 + 250 000 + 100 000 = 500 000 Ar
    expect(sommeFactures(FACTURES_OK)).toBe(500000);
  });

  it('arrondit à 2 décimales', () => {
    expect(sommeFactures([{ numeroFacture: 'A', montant: 10.105 }, { numeroFacture: 'B', montant: 20.107 }])).toBe(30.21);
  });
});

describe('verifierFacturesTp — contrôles du formulaire de réception TP', () => {
  it('accepte des factures valides avec prestataire actif, TP libre, factures inédites', async () => {
    const db = dbMock();
    await expect(
      verifierFacturesTp(db, { factures: FACTURES_OK, prestataireId: 'p1', numeroTP: 'TP-2026-001' })
    ).resolves.toBeNull();
  });

  it('refuse une saisie sans numéro de facture (chaque facture garde son identification)', async () => {
    const db = dbMock();
    await expect(
      verifierFacturesTp(db, { factures: [{ numeroFacture: '  ', montant: 1000 }] })
    ).resolves.toContain('Chaque facture individuelle doit porter son numéro');
  });

  it('refuse un numéro de facture en double dans la saisie', async () => {
    const db = dbMock();
    await expect(
      verifierFacturesTp(db, {
        factures: [
          { numeroFacture: 'FAC-001', montant: 1000 },
          { numeroFacture: 'fac-001', montant: 2000 },
        ],
      })
    ).resolves.toContain('apparaît plusieurs fois');
  });

  it('refuse un montant de facture non positif', async () => {
    const db = dbMock();
    await expect(
      verifierFacturesTp(db, { factures: [{ numeroFacture: 'FAC-001', montant: 0 }] })
    ).resolves.toContain('montant strictement positif');
  });

  it('refuse un prestataire absent du référentiel', async () => {
    const db = dbMock({ prestataire: null });
    await expect(
      verifierFacturesTp(db, { factures: FACTURES_OK, prestataireId: 'p-inconnu' })
    ).resolves.toContain('Prestataire introuvable dans le référentiel');
  });

  it('refuse un prestataire inactif', async () => {
    const db = dbMock({ prestataire: { nom: 'Pharmacie B', actif: false } });
    await expect(
      verifierFacturesTp(db, { factures: FACTURES_OK, prestataireId: 'p1' })
    ).resolves.toContain('est inactif');
  });

  it('refuse un numéro TP déjà utilisé (éviter les doublons)', async () => {
    const db = dbMock({ numeroTPPris: { numeroDossier: 'DOS-2026-042' } });
    await expect(
      verifierFacturesTp(db, { factures: FACTURES_OK, numeroTP: 'TP-2026-001' })
    ).resolves.toContain('déjà utilisé par le dossier DOS-2026-042');
  });

  it('refuse une facture déjà réglée pour le même prestataire (unicité par prestataire)', async () => {
    const db = dbMock({ facturePrise: { numeroFacture: 'FAC-001', dossier: { numeroDossier: 'DOS-2026-010' } } });
    await expect(
      verifierFacturesTp(db, { factures: FACTURES_OK, prestataireId: 'p1' })
    ).resolves.toContain('existe déjà pour ce prestataire (dossier DOS-2026-010)');
  });

  it('ne contrôle rien sans factures (imports EXCEL sans détail individuel)', async () => {
    const db = dbMock();
    await expect(verifierFacturesTp(db, { factures: [], prestataireId: 'p1' })).resolves.toBeNull();
    expect(db.prestataire.findUnique).not.toHaveBeenCalled();
  });
});

describe('verifierNumeroDemande — unicité de la référence principale RD', () => {
  it('accepte un numéro de demande libre', async () => {
    const db = dbMock();
    await expect(verifierNumeroDemande(db, 'RD-2026-001')).resolves.toBeNull();
  });

  it('refuse un numéro de demande déjà utilisé (unicité du numéro)', async () => {
    const db = dbMock({ numeroTPPris: { numeroDossier: 'DOS-2026-042' } });
    const erreur = await verifierNumeroDemande(db, 'RD-2026-001');
    expect(erreur).toContain('RD-2026-001');
    expect(erreur).toContain('DOS-2026-042');
  });

  it('ne contrôle rien sans numéro (imports historiques sans référence)', async () => {
    const db = dbMock();
    await expect(verifierNumeroDemande(db, '   ')).resolves.toBeNull();
  });
});

describe('verifierAffiliationPatient — contrôles du formulaire de réception RD', () => {
  it('accepte un patient actif du souscripteur (assuré principal ou bénéficiaire rattaché)', async () => {
    const db = dbMock({ patient: { nom: 'Rakoto Jean', actif: true, societeId: 'soc-1' } });
    await expect(
      verifierAffiliationPatient(db, { assureId: 'a1', societeId: 'soc-1' })
    ).resolves.toBeNull();
  });

  it('refuse un patient introuvable', async () => {
    const db = dbMock({ patient: null });
    await expect(
      verifierAffiliationPatient(db, { assureId: 'a-x', societeId: 'soc-1' })
    ).resolves.toContain('introuvable');
  });

  it('refuse un patient inactif (droits non couverts)', async () => {
    const db = dbMock({ patient: { nom: 'Randria Marie', actif: false, societeId: 'soc-1' } });
    await expect(
      verifierAffiliationPatient(db, { assureId: 'a1', societeId: 'soc-1' })
    ).resolves.toContain('inactif');
  });

  it('refuse un patient non rattaché au souscripteur du dossier', async () => {
    const db = dbMock({ patient: { nom: 'Rakoto Jean', actif: true, societeId: 'soc-2' } });
    await expect(
      verifierAffiliationPatient(db, { assureId: 'a1', societeId: 'soc-1' })
    ).resolves.toContain('n\u2019est pas rattaché au souscripteur');
  });
});
