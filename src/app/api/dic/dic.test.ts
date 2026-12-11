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
  utilisateur: { findUnique: vi.fn(), findMany: vi.fn() },
  notification: { createMany: vi.fn() },
  transaction: vi.fn(),
}));

// Notifications in-app : simulées (les tests de gardes vérifient les appels).
const notificationsMocks = vi.hoisted(() => ({
  creerNotifications: vi.fn().mockResolvedValue(undefined),
  utilisateursActifsParRole: vi.fn().mockResolvedValue([]),
  destinatairesServiceTechnique: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/notifications', async (importOriginal) => ({
  ...(await importOriginal()),
  creerNotifications: notificationsMocks.creerNotifications,
  utilisateursActifsParRole: notificationsMocks.utilisateursActifsParRole,
  destinatairesServiceTechnique: notificationsMocks.destinatairesServiceTechnique,
}));

// Traçabilité KPI : simulée (vérifiée dans son module dédié).
const kpiMocks = vi.hoisted(() => ({
  synchroniserEtapes: vi.fn().mockResolvedValue(null),
  synchroniserEtapeControleMedical: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/kpi-etapes', () => ({
  synchroniserEtapes: kpiMocks.synchroniserEtapes,
  synchroniserEtapeControleMedical: kpiMocks.synchroniserEtapeControleMedical,
}));

// Barèmes/plafonds : simulés (vérifiés dans plafond-check.test.ts).
const plafondMocks = vi.hoisted(() => ({
  verifierPlafondAnnuel: vi.fn().mockResolvedValue({ autorise: true, raison: 'OK', message: '', alertes: [], details: null }),
}));
vi.mock('@/lib/plafond-check', async (importOriginal) => ({
  ...(await importOriginal()),
  verifierPlafondAnnuel: plafondMocks.verifierPlafondAnnuel,
  fenetreAnnuelle: vi.fn().mockReturnValue({ debut: new Date('2026-01-01'), fin: new Date('2026-12-31') }),
}));
vi.mock('@/lib/baremes-validite', () => ({
  trouverBaremeValide: vi.fn().mockResolvedValue(null),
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
  // Workflow REÇU 2026-12 : champs consommés par la décision DIC
  assureId: 'a-1',
  typeDossier: 'CONSULTATION',
  prestataireId: null,
  dateSoins: new Date('2026-05-10'),
  dateReception: new Date('2026-05-01'),
  montantReclame: null,
  montantValide: null,
  montantEligible: null,
  montantExclu: null,
  ticketModerateur: null,
  createurId: 'u-1',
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
    id: 'u-2', email: 'gestionnaire@innova.mg', nom: 'Rabemananjara', role: 'TECHNIQUE', actif: true,
  });
  dbMocks.utilisateur.findMany.mockResolvedValue([]);
  dbMocks.notification.createMany.mockResolvedValue({ count: 0 });
  dbMocks.dicEchange.createMany.mockResolvedValue({ count: 0 });
});

describe('Circuit cible — POST /api/dic : création par le médecin conseil', () => {
  it('SANTE crée une DIC au GESTIONNAIRE_PORTEFEUILLE (TECHNIQUE identifié par e-mail)', async () => {
    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
      destinataireEmail: 'gestionnaire@innova.mg',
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
      id: 'u-3', email: 'medecin@innova.mg', nom: 'Dr Rabe', role: 'SANTE', actif: true,
    });

    const res = await POST_DIC(requete({
      dossierId: 'd-1',
      destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
      destinataireEmail: 'medecin@innova.mg',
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

// Helper partagé (avis + décisions) — la DIC est enrichie des champs du
// dossier consommés par la décision (workflow REÇU 2026-12).
function dicAvecDossier(statutDic = 'EN_ATTENTE', statutDossier = 'EN_ANALYSE') {
  return {
    id: 'dic-1',
    dossierId: 'd-1',
    numero: 1,
    destinataireService: 'GESTIONNAIRE_PORTEFEUILLE',
    destinataireUserId: 'u-2',
    statut: statutDic,
    creeeParId: 'u-1',
    creeePar: { id: 'u-1', nom: 'Dr Soa', email: 'sante@innova.mg' },
    echanges: [],
    dossier: { ...DOSSIER, statut: statutDossier, historique: '[]' },
  };
}

describe('Circuit cible — POST /api/dic/[dicId]/reponse : retour automatique au médecin conseil', () => {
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

// ─── Workflow REÇU 2026-12 — Étape 3 : DÉCISION du destinataire DIC ──────────

describe('Workflow REÇU — décision DIC : APPROBEE → VALIDE, REJETEE → REJETE', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(dbMocks));
    dbMocks.dossier.findUnique.mockResolvedValue(DOSSIER);
    dbMocks.dicDemande.findUnique.mockImplementation(async () => dicAvecDossier());
    dbMocks.dicEchange.create.mockResolvedValue({});
    dbMocks.dossier.update.mockResolvedValue({});
    dbMocks.dicDemande.update.mockResolvedValue({});
    plafondMocks.verifierPlafondAnnuel.mockResolvedValue({ autorise: true, raison: 'OK', message: '', alertes: [], details: null });
  });

  it('décision APPROBEE du gestionnaire de portefeuille → dossier VALIDE + notification médecin + service technique', async () => {
    notificationsMocks.destinatairesServiceTechnique.mockResolvedValue(['u-tech-1']);
    const res = await POST_REPONSE(requeteReponse({
      contenu: 'Informations complémentaires vérifiées et conformes.',
      decision: 'APPROBEE',
    }, 'TECHNIQUE', 'u-2'), { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.statutDossier).toBe('VALIDE');
    expect(body.retourMedecinConseil).toBe(false);
    // L'échange est de type DECISION, avec la décision
    expect(dbMocks.dicEchange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: 'DECISION', decision: 'APPROBEE' }) }),
    );
    // Le dossier passe à VALIDE
    expect(dbMocks.dossier.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ statut: 'VALIDE' }) }),
    );
    // Traçabilité KPI : entrée dans la responsabilité TECHNIQUE
    expect(kpiMocks.synchroniserEtapes).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ statutAvant: 'EN_ANALYSE', statutApres: 'VALIDE' }),
    );
    // Notifications : médecin initiateur + service technique (dispatching)
    expect(notificationsMocks.creerNotifications).toHaveBeenCalled();
    const entrees = notificationsMocks.creerNotifications.mock.calls.map((c) => c[1] as { destinataireIds: string[]; type: string });
    expect(entrees.some((e) => e.type === 'DECISION_DIC' && e.destinataireIds.includes('u-1') && e.destinataireIds.includes('u-tech-1'))).toBe(true);
  });

  it('décision REJETEE → dossier REJETE avec motif (le contenu porte la justification)', async () => {
    const res = await POST_REPONSE(requeteReponse({
      contenu: 'Dossier inacceptable : pièces falsifiées, décision définitive.',
      decision: 'REJETEE',
    }, 'TECHNIQUE', 'u-2'), { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.statutDossier).toBe('REJETE');
    expect(dbMocks.dossier.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ statut: 'REJETE', motifRejet: 'Dossier inacceptable : pièces falsifiées, décision définitive.' }) }),
    );
    expect(kpiMocks.synchroniserEtapes).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ statutAvant: 'EN_ANALYSE', statutApres: 'REJETE' }),
    );
  });

  it('décision REJETEE sans justification suffisante → 400 (commentaire obligatoire)', async () => {
    const res = await POST_REPONSE(requeteReponse({ contenu: 'rejet', decision: 'REJETEE' }, 'TECHNIQUE', 'u-2'),
      { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);
    expect(res.status).toBe(400);
    expect(dbMocks.dossier.update).not.toHaveBeenCalled();
  });

  it('décision APPROBEE bloquée par le plafond → 422 (jamais de contournement par le DIC)', async () => {
    plafondMocks.verifierPlafondAnnuel.mockResolvedValue({
      autorise: false, raison: 'PLAFOND_GLOBAL_ATTEINT', message: 'Plafond annuel épuisé', alertes: [], details: null,
    });
    const res = await POST_REPONSE(requeteReponse({
      contenu: 'Informations vérifiées — approbation demandée.',
      decision: 'APPROBEE',
    }, 'TECHNIQUE', 'u-2'), { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.plafondAtteint).toBe(true);
    expect(dbMocks.dossier.update).not.toHaveBeenCalled();
  });

  it('pièces jointes de la réponse → référencées dans l\'échange (urls internes /api/upload)', async () => {
    const res = await POST_REPONSE(requeteReponse({
      contenu: 'Réponse avec les documents demandés.',
      pieces: [{ url: '/api/upload?id=j-1', nom: 'CR-operatoire.pdf' }],
    }, 'TECHNIQUE', 'u-2'), { params: Promise.resolve({ dicId: 'dic-1' }) } as unknown as never);
    expect(res.status).toBe(201);
    expect(dbMocks.dicEchange.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({
        pieces: [{ url: '/api/upload?id=j-1', nom: 'CR-operatoire.pdf' }],
      }) }),
    );
  });
});
