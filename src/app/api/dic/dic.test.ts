/**
 * CIRCUIT CIBLE §2 — Routes DIC : création par le médecin conseil, réponse
 * du destinataire avec RETOUR AUTOMATIQUE dans la file du médecin initiateur
 * (le dossier reste EN_ANALYSE — aucune validation médicale automatique),
 * échanges APPEND-ONLY.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const dbMocks = vi.hoisted(() => ({
  dicDemande: {
    count: vi.fn(),
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  dicEchange: { create: vi.fn(), createMany: vi.fn() },
  dossier: { findUnique: vi.fn(), update: vi.fn() },
  utilisateur: { findUnique: vi.fn() },
  transaction: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ db: { ...dbMocks, $transaction: dbMocks.transaction } }));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

// Notification e-mail : jamais appelée en test (best-effort côté route)
vi.mock('@/lib/mail', () => ({
  envoyerCourriel: vi.fn().mockResolvedValue({ envoye: true }),
}));

import { POST as POST_DIC, GET as GET_DIC } from '../dic/route';
import { POST as POST_REPONSE } from '../dic/[dicId]/reponse/route';

function requete(body: unknown, role: string, userId = 'u-1'): NextRequest {
  const r = new Request('http://localhost/api/dic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-user-role': role, 'x-user-id': userId },
    body: JSON.stringify(body),
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL('http://localhost/api/dic') });
  return r as unknown as NextRequest;
}

function requeteReponse(body: unknown, role: string, userId = 'u-2'): NextRequest {
  const r = new Request('http://localhost/api/dic/dic-1/reponse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-user-role': role, 'x-user-id': userId },
    body: JSON.stringify(body),
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL('http://localhost/api/dic/dic-1/reponse') });
  return r as unknown as NextRequest;
}

const DOSSIER = {
  id: 'd-1',
  numeroDossier: 'DOS-2026-0001',
  statut: 'EN_ANALYSE',
  societeId: 's-1',
  historique: '[]',
  beneficiaire: 'Rakoto Jean',
};

const DIC = {
  id: 'dic-1',
  dossierId: 'd-1',
  numero: 1,
  destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
  destinataireUserId: 'u-2',
  motif: 'Compte rendu opératoire manquant',
  informationsAttendues: 'CR opératoire + ordonnance',
  piecesDemandees: null,
  statut: 'EN_ATTENTE',
  creeeParId: 'u-1',
  creeeLe: new Date('2026-09-01'),
  reponduParId: null,
  reponduLe: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  dbMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(dbMocks));
  dbMocks.dossier.findUnique.mockResolvedValue(DOSSIER);
  dbMocks.dicDemande.count.mockResolvedValue(0);
  dbMocks.dicDemande.create.mockResolvedValue(DIC);
  dbMocks.dicEchange.create.mockResolvedValue({});
  dbMocks.dossier.update.mockResolvedValue({});
  dbMocks.dicDemande.update.mockResolvedValue({});
  dbMocks.utilisateur.findUnique.mockResolvedValue({
    id: 'u-2', email: 'gestionnaire@suivisante.mg', nom: 'Rabemananjara', role: 'TECHNIQUE', actif: true,
  });
});

describe('Circuit cible — POST /api/dic : création par le médecin conseil', () => {
  it('SANTE crée une DIC au GESTIONNAIRE_PORTEFEUILLE (TECHNIQUE identifié par e-mail)', async () => {
    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
      destinataireEmail: 'gestionnaire@suivisante.mg',
      motif: 'Compte rendu opératoire manquant',
      informationsAttendues: 'CR opératoire + ordonnance',
    }, 'SANTE'));

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.numero).toBe(1);
    // La demande initiale est tracée comme premier échange (append-only)
    expect(dbMocks.dicEchange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: 'DEMANDE', dicId: 'dic-1' }) }),
    );
    // L'historique du dossier porte la DIC (retour médecin conservé)
    expect(dbMocks.dossier.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'd-1' },
        data: expect.objectContaining({ historique: expect.stringContaining('DIC #1') }),
      }),
    );
    const maj = dbMocks.dossier.update.mock.calls[0][0].data;
    expect(maj.historique).toContain('DIC #1');
    // Le dossier reste EN_ANALYSE — aucune transition de statut
    expect(maj.statut).toBeUndefined();
  });

  it('TECHNIQUE ne peut pas CRÉER une DIC (403) — il ne peut que répondre', async () => {
    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'SERVICE_MEDICAL',
      motif: 'x',
      informationsAttendues: 'y',
    }, 'TECHNIQUE'));

    expect(res.status).toBe(403);
    expect(dbMocks.dicDemande.create).not.toHaveBeenCalled();
  });

  it('GESTIONNAIRE_PORTEFEUILLE doit être un utilisateur TECHNIQUE (400 sinon)', async () => {
    dbMocks.utilisateur.findUnique.mockResolvedValue({
      id: 'u-3', email: 'medecin@suivisante.mg', nom: 'Dr Rabe', role: 'SANTE', actif: true,
    });

    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
      destinataireEmail: 'medecin@suivisante.mg',
      motif: 'x',
      informationsAttendues: 'y',
    }, 'SANTE'));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.erreur).toContain('TECHNIQUE');
    expect(dbMocks.dicDemande.create).not.toHaveBeenCalled();
  });

  it('une DIC ne peut être créée que sur un dossier EN_ANALYSE (409 sinon — jamais sur un dossier validé)', async () => {
    dbMocks.dossier.findUnique.mockResolvedValue({ ...DOSSIER, statut: 'VALIDE' });

    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'SERVICE_MEDICAL',
      motif: 'x',
      informationsAttendues: 'y',
    }, 'SANTE'));

    expect(res.status).toBe(409);
    expect(dbMocks.dicDemande.create).not.toHaveBeenCalled();
  });

  it('destinataire obligatoire : requête sans motif ni informations attendues → 400', async () => {
    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'SERVICE_MEDICAL',
      motif: '',
      informationsAttendues: '',
    }, 'SANTE'));

    expect(res.status).toBe(400);
  });
});

describe('Circuit cible — POST /api/dic/[dicId]/reponse : retour automatique au médecin conseil', () => {
  function dicAvecDossier(statutDic = 'EN_ATTENTE', statutDossier = 'EN_ANALYSE') {
    return {
      id: 'dic-1',
      dossierId: 'd-1',
      numero: 1,
      destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
      destinataireUserId: 'u-2',
      statut: statutDic,
      creeePar: { id: 'u-1', nom: 'Dr Soa', email: 'sante@suivisante.mg' },
      echanges: [],
      dossier: { id: 'd-1', numeroDossier: 'DOS-2026-0001', beneficiaire: 'Rakoto Jean', statut: statutDossier, historique: '[]' },
    };
  }

  beforeEach(() => {
    dbMocks.dicDemande.findUnique.mockImplementation(async () => (dbMocks as unknown as { dicDemande: Record<string, unknown> }).dicDemande._dic ?? dicAvecDossier());
    (dbMocks as unknown as { dicDemande: Record<string, unknown> }).dicDemande._dic = undefined;
    dbMocks.dicEchange.create.mockClear();
  });

  it('le destinataire (gestionnaire de portefeuille) répond → DIC REPONSE_TRANSMISE, échange append-only, dossier RESTE EN_ANALYSE', async () => {
    const res = await POST_REPONSE(requeteReponse({
      contenu: 'Le CR opératoire est disponible au secrétariat.',
      observation: 'Transmis par la clinique Sainte Marie.',
      documentUrl: 'justificatifs/CR-2026-001.pdf',
    }, 'TECHNIQUE', 'u-2'), { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);

    expect(res.status).toBe(201);
    const body = await res.json();
    // Retour automatique au médecin conseil matérialisé dans la réponse
    expect(body.retourMedecinConseil).toBe(true);
    // La demande passe à REPONSE_TRANSMISE
    expect(dbMocks.dicDemande.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ statut: 'REPONSE_TRANSMISE', reponduParId: 'u-2' }) }),
    );
    // La réponse est ajoutée (append-only — DEMANDE intacte)
    expect(dbMocks.dicEchange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: 'REPONSE', contenu: 'Le CR opératoire est disponible au secrétariat.' }) }),
    );
    // Le dossier reste EN_ANALYSE (aucune validation médicale automatique) :
    // l'historique porte le retour, jamais un statut.
    const majDossier = dbMocks.dossier.update.mock.calls[0][0].data;
    expect(majDossier.statut).toBeUndefined();
    expect(majDossier.historique).toContain('retour dans la file du médecin conseil initiateur');
  });

  it('un utilisateur non destinataire et sans rôle habilité ne peut pas répondre (403)', async () => {
    const res = await POST_REPONSE(requeteReponse({ contenu: 'réponse' }, 'ACCUEIL', 'u-9'), { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);

    expect(res.status).toBe(403);
    expect(dbMocks.dicEchange.create).not.toHaveBeenCalled();
  });

  it('une DIC déjà répondue → 409 : la NOUVELLE demande passe par une nouvelle DIC (historique conservé)', async () => {
    dbMocks.dicDemande.findUnique.mockResolvedValue(dicAvecDossier('REPONSE_TRANSMISE'));

    const res = await POST_REPONSE(requeteReponse({ contenu: 'réponse' }, 'TECHNIQUE', 'u-2'),
      { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.erreur).toContain('NOUVELLE DIC');
    expect(dbMocks.dicEchange.create).not.toHaveBeenCalled();
  });

  it('un dossier qui n\u2019est plus en analyse refuse la réponse (409)', async () => {
    dbMocks.dicDemande.findUnique.mockResolvedValue(dicAvecDossier('EN_ATTENTE', 'VALIDE'));

    const res = await POST_REPONSE(requeteReponse({ contenu: 'réponse' }, 'TECHNIQUE', 'u-2'),
      { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);

    expect(res.status).toBe(409);
    expect(dbMocks.dicEchange.create).not.toHaveBeenCalled();
  });

  it('GET /api/dic?dossierId=… : liste des demandes et échanges (traçabilité complète)', async () => {
    dbMocks.dicDemande.findMany.mockResolvedValue([DIC]);

    const r = new Request('http://localhost/api/dic?dossierId=d-1', { headers: { 'x-user-role': 'SANTE' } });
    Object.defineProperty(r, 'nextUrl', { value: new URL('http://localhost/api/dic?dossierId=d-1') });

    const res = await GET_DIC(r as unknown as NextRequest);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dicDemandes).toHaveLength(1);
  });
});
