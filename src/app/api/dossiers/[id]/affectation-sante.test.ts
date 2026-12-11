/**
 * REFONTE ESPACES DE TRAVAIL — affectation nominative du médecin-conseil et
 * garde de périmètre dans le PATCH /api/dossiers/[id] (voie unique des
 * transitions) :
 *  - l'ACCUEIL affecte le médecin-conseil à la transmission à l'analyse
 *    (RECU → EN_ANALYSE) ; notification ASSIGNATION nominative ;
 *  - un dossier affecté nommément n'est modifiable que par son affectataire
 *    (ou le destinataire nommé d'un retour) — le collègue d'à côté est
 *    refusé côté serveur (§7 du cahier des charges) ;
 *  - l'affectation exige un compte SANTE actif et la transition EN_ANALYSE.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';

// ─── Mocks (hoistés) ─────────────────────────────────────────────────────────

const txMocks = vi.hoisted(() => ({
  queryRaw: vi.fn().mockResolvedValue([]),
  baremeFindFirst: vi.fn().mockResolvedValue(null),
  dossierFindMany: vi.fn().mockResolvedValue([]),
  dossierUpdate: vi.fn().mockResolvedValue({ id: 'd-1' }),
  etapeFindMany: vi.fn().mockResolvedValue([]),
  etapeUpdate: vi.fn().mockResolvedValue({}),
  etapeCreate: vi.fn().mockResolvedValue({}),
}));

const dbMocks = vi.hoisted(() => ({
  dossierFindUnique: vi.fn(),
  utilisateurFindUnique: vi.fn(),
  transaction: vi.fn(),
  rapprochementFindFirst: vi.fn(),
}));

const notifMocks = vi.hoisted(() => ({
  creerNotifications: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/db', () => ({
  db: {
    dossier: { findUnique: dbMocks.dossierFindUnique },
    utilisateur: { findUnique: dbMocks.utilisateurFindUnique },
    $transaction: dbMocks.transaction,
    rapprochementLigne: { findFirst: dbMocks.rapprochementFindFirst },
  },
}));

vi.mock('@/lib/notifications', async (importOriginal) => ({
  ...(await importOriginal()),
  creerNotifications: notifMocks.creerNotifications,
  utilisateursActifsParRole: vi.fn().mockResolvedValue([]),
  destinatairesServiceTechnique: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/plafond-check', async (importOriginal) => ({
  ...(await importOriginal()),
  verifierPlafondAnnuel: vi.fn().mockResolvedValue({ autorise: true, raison: 'OK' }),
  fenetreAnnuelle: vi.fn().mockReturnValue({ debut: new Date('2026-01-01'), fin: new Date('2026-12-31') }),
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/audit-log', () => ({
  logAuditOperation: vi.fn().mockResolvedValue(null),
  getUserInfoFromRequest: vi.fn().mockResolvedValue({ nom: 'Test', id: 'u-1' }),
}));

vi.mock('@/lib/kpi-etapes', () => ({
  synchroniserEtapes: vi.fn().mockResolvedValue(null),
  synchroniserEtapeControleMedical: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/baremes-validite', () => ({
  trouverBaremeValide: vi.fn().mockResolvedValue(null),
}));

import { PATCH } from './route';

function dossierBase(extra: Record<string, unknown> = {}) {
  return {
    id: 'd-1', numeroDossier: 'DOS-2026-0001', statut: 'RECU',
    societeId: 's-1', societe: { id: 's-1', nom: 'SANLAM' },
    beneficiaire: 'Rakoto Jean',
    assureId: 'a-1', typeDossier: 'CONSULTATION', dateReception: new Date('2026-05-10'),
    dateSoins: null, dateTraitementTechnique: null, dateReceptionDecompte: null,
    montantReclame: new Prisma.Decimal(1_000_000),
    montantValide: null, montantPaye: null, montantEligible: null,
    montantExclu: null, typeExclusion: null, motifExclusion: null,
    excluParId: null, excluLe: null,
    montantISA: null, referenceISA: null, montantCompta: null, referenceCompta: null,
    dateRapprochement: null, rapprochementPar: null, ecartRapprochement: null,
    priorite: 'NORMALE', motifPriorite: null, prioriteParId: null, prioriteLe: null,
    ticketModerateur: null, prestataireId: null, historique: '[]',
    gestionnaireAccueilId: null, gestionnaireTechniqueId: null, gestionnaireComptaId: null,
    gestionnaireControleMedicalId: null,
    techniqueAssigneeId: null, santeAssigneeId: null, retourDestinataireId: null,
    datePaiement: null, referencePaiement: null, moyenPaiement: null,
    observations: null, nSS: null, motifRejet: null,
    gestionnaireAccueil: null, gestionnaireTechnique: null, gestionnaireCompta: null,
    ...extra,
  };
}

function requetePatch(body: unknown, role: string, userId = 'u-1'): NextRequest {
  const r = new Request('http://localhost/api/dossiers/d-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-user-role': role, 'x-user-id': userId },
    body: JSON.stringify(body),
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL('http://localhost/api/dossiers/d-1') });
  return r as unknown as NextRequest;
}

const CONTEXTE = { params: Promise.resolve({ id: 'd-1' }) };

const MEDECIN_ACTIF = { id: 'u-med', nom: 'Dr Rasoa', role: 'SANTE', actif: true };

beforeEach(() => {
  vi.clearAllMocks();
  txMocks.dossierUpdate.mockResolvedValue({ id: 'd-1' });
  dbMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      $queryRaw: txMocks.queryRaw,
      bareme: { findFirst: txMocks.baremeFindFirst },
      dossier: { findMany: txMocks.dossierFindMany, update: txMocks.dossierUpdate },
      etapeTraitement: {
        findMany: txMocks.etapeFindMany,
        update: txMocks.etapeUpdate,
        create: txMocks.etapeCreate,
      },
    })
  );
  dbMocks.dossierFindUnique.mockResolvedValue(dossierBase());
  dbMocks.utilisateurFindUnique.mockResolvedValue(MEDECIN_ACTIF);
});

// ─── Affectation nominative à la transmission ────────────────────────────────

describe('Affectation nominative du médecin-conseil (RECU → EN_ANALYSE)', () => {
  it('l\u2019Accueil transmet avec un médecin nommé → PATCH réussi, notification ASSIGNATION nominative', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'EN_ANALYSE', santeAssigneeId: 'u-med' }, 'ACCUEIL'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    // Le champ est bien écrit sur le dossier…
    const appel = txMocks.dossierUpdate.mock.calls[0][0];
    expect(appel.data.santeAssigneeId).toBe('u-med');
    // …et le médecin nommé SEUL est notifié (type ASSIGNATION, cahier §6.2).
    const notif = notifMocks.creerNotifications.mock.calls.find(
      (c) => c[1]?.titre === 'Dossier affecté — contrôle médical',
    );
    expect(notif).toBeTruthy();
    expect(notif![1].destinataireIds).toEqual(['u-med']);
    expect(notif![1].type).toBe('ASSIGNATION');
  });

  it('sans affectation nominative → notification de file au service SANTE (comportement historique)', async () => {
    const res = await PATCH(requetePatch({ statut: 'EN_ANALYSE' }, 'ACCUEIL'), CONTEXTE);
    expect(res.status).toBe(200);
    const notif = notifMocks.creerNotifications.mock.calls.find(
      (c) => c[1]?.titre === 'Nouveau dossier en analyse',
    );
    expect(notif).toBeTruthy();
  });

  it('l\u2019affectation sans transition EN_ANALYSE est refusée (400)', async () => {
    const res = await PATCH(requetePatch({ santeAssigneeId: 'u-med' }, 'ACCUEIL'), CONTEXTE);
    expect(res.status).toBe(400);
    expect(txMocks.dossierUpdate).not.toHaveBeenCalled();
  });

  it('un médecin (SANTE) ne peut pas affecter un médecin-conseil (403)', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'EN_ANALYSE', santeAssigneeId: 'u-med' }, 'SANTE'),
      CONTEXTE,
    );
    expect(res.status).toBe(403);
  });

  it('un collaborateur technique ne peut pas affecter un médecin-conseil (403)', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'EN_ANALYSE', santeAssigneeId: 'u-med' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(403);
  });

  it('le compte affecté doit être un utilisateur SANTE actif (400 sinon)', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-x', nom: 'X', role: 'TECHNIQUE', actif: true });
    const res = await PATCH(
      requetePatch({ statut: 'EN_ANALYSE', santeAssigneeId: 'u-x' }, 'ACCUEIL'),
      CONTEXTE,
    );
    expect(res.status).toBe(400);
  });

  it('l\u2019affectation ne s\u2019applique qu\u2019à un dossier transmis à l\u2019analyse (409 sinon)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase({ statut: 'VALIDE' }));
    const res = await PATCH(
      requetePatch({ statut: 'EN_COMPTABILITE', santeAssigneeId: 'u-med' }, 'ADMINISTRATEUR'),
      CONTEXTE,
    );
    expect(res.status).toBe(409);
  });
});

// ─── Garde de périmètre nominatif (§7) ───────────────────────────────────────

describe('Garde de périmètre — un dossier affecté n\u2019est modifiable que par son affectataire', () => {
  it('TECHNIQUE : le dossier assigné à un AUTRE collaborateur → 403 périmètre', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(
      dossierBase({ statut: 'VALIDE', techniqueAssigneeId: 'u-autre' }),
    );
    const res = await PATCH(requetePatch({ statut: 'EN_COMPTABILITE' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.erreur).toContain('autre collaborateur');
  });

  it('TECHNIQUE : dossier NON assigné → la garde de périmètre ne bloque pas', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase({ statut: 'VALIDE', techniqueAssigneeId: null }));
    const res = await PATCH(requetePatch({ statut: 'EN_COMPTABILITE' }, 'TECHNIQUE'), CONTEXTE);
    const body = await res.json();
    expect(body.erreur ?? '').not.toContain('périmètre');
  });

  it('SANTE : le dossier affecté à un AUTRE médecin → 403 périmètre', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(
      dossierBase({ statut: 'EN_ANALYSE', santeAssigneeId: 'u-autre-med' }),
    );
    const res = await PATCH(requetePatch({ statut: 'VALIDE' }, 'SANTE'), CONTEXTE);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.erreur).toContain('autre médecin-conseil');
  });

  it('SANTE : dossier NON affecté (file du service) → la garde ne bloque pas', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase({ statut: 'EN_ANALYSE', santeAssigneeId: null }));
    const res = await PATCH(requetePatch({ statut: 'VALIDE' }, 'SANTE'), CONTEXTE);
    const body = await res.json();
    expect(body.erreur ?? '').not.toContain('périmètre');
  });

  it('SANTE : destinataire NOMMÉ d\u2019un retour → il peut traiter malgré l\u2019affectation d\u2019origine (§9 : le retour réactive le droit)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(
      dossierBase({ statut: 'RETOURNE_DIRECTEUR_MEDICAL', santeAssigneeId: 'u-med-a', retourDestinataireId: 'u-1' }),
    );
    const res = await PATCH(requetePatch({ statut: 'EN_ANALYSE' }, 'SANTE'), CONTEXTE);
    const body = await res.json();
    expect(body.erreur ?? '').not.toContain('périmètre');
  });
});
