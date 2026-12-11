/**
 * WORKFLOW REÇU 2026-12 — Gardes serveur et notifications du circuit
 * (PATCH /api/dossiers/[id], voie unique de transition) :
 *   §1  verrouillage post-transmission de l'ACCUEIL (contrôle côté backend) ;
 *   §2  rejet définitif : commentaire obligatoire (≥ 10 caractères) ;
 *   §3  retours pour correction : destinataire nommé + motif obligatoires,
 *       champ retour* inopérant hors transition de retour ;
 *   §4  dispatching technique : assignation à un collaborateur (compte
 *       Utilisateur TECHNIQUE actif, dossier VALIDE), réservée aux rôles du
 *       dispatch ; R2 borné à sa portée serviceResponsable = 'TECHNIQUE' ;
 *   §5  notifications in-app créées DANS la transaction (destinataires du
 *       circuit, jamais l'expéditeur lui-même).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';

// ─── Mocks (hoistés) ─────────────────────────────────────────────────────────

const txMocks = vi.hoisted(() => ({
  queryRaw: vi.fn().mockResolvedValue([]),
  dossierUpdate: vi.fn(),
  dossierFindMany: vi.fn().mockResolvedValue([]),
  notificationCreateMany: vi.fn().mockResolvedValue({ count: 0 }),
  utilisateurFindMany: vi.fn().mockResolvedValue([]),
}));

const dbMocks = vi.hoisted(() => ({
  dossierFindUnique: vi.fn(),
  transaction: vi.fn(),
  utilisateurFindUnique: vi.fn(),
  rapprochementFindFirst: vi.fn(),
}));

const plafondMocks = vi.hoisted(() => ({
  verifierPlafondAnnuel: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    dossier: { findUnique: dbMocks.dossierFindUnique },
    utilisateur: { findUnique: dbMocks.utilisateurFindUnique },
    $transaction: dbMocks.transaction,
    rapprochementLigne: { findFirst: dbMocks.rapprochementFindFirst },
  },
}));

vi.mock('@/lib/plafond-check', async (importOriginal) => ({
  ...(await importOriginal()),
  verifierPlafondAnnuel: plafondMocks.verifierPlafondAnnuel,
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

// lib/notifications réelle : creerNotifications écrit via tx.notification
// (mocké) — la résolution des destinataires passe par tx.utilisateur.findMany.

import { PATCH } from './route';

// ─── Outils de test ──────────────────────────────────────────────────────────

function requetePatch(body: unknown, role: string): NextRequest {
  const r = new Request('http://localhost/api/dossiers/d-1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-user-role': role, 'x-user-id': 'u-1' },
    body: JSON.stringify(body),
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL('http://localhost/api/dossiers/d-1') });
  return r as unknown as NextRequest;
}

const CONTEXTE = { params: Promise.resolve({ id: 'd-1' }) };

function dossierBase(statut: string) {
  return {
    id: 'd-1', numeroDossier: 'DOS-2026-0001', statut,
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
    techniqueAssigneeId: null, retourDestinataireId: null, retourMotif: null, retourneLe: null,
    createurId: 'u-accueil',
    datePaiement: null, referencePaiement: null, moyenPaiement: null,
    observations: null, nSS: null, motifRejet: null,
    gestionnaireAccueil: null, gestionnaireTechnique: null, gestionnaireCompta: null,
  };
}

/** Toutes les notifications créées par les appels (aplati des createMany). */
function notificationsEmises(): Array<{ type: string; destinataireId: string; numeroDossier?: string; lien?: string; commentaire?: string; titre?: string }> {
  const appels = txMocks.notificationCreateMany.mock.calls.map((c) => c[0] as { data: Array<Record<string, string>> });
  return appels.flatMap((a) => a.data as Array<{ type: string; destinataireId: string; numeroDossier?: string; lien?: string; commentaire?: string; titre?: string }>);
}

beforeEach(() => {
  vi.clearAllMocks();
  txMocks.dossierUpdate.mockResolvedValue({ id: 'd-1', numeroDossier: 'DOS-2026-0001', statut: 'VALIDE' });
  dbMocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      dossier: {
        update: txMocks.dossierUpdate,
        findMany: txMocks.dossierFindMany,
      },
      notification: { createMany: txMocks.notificationCreateMany },
      utilisateur: { findMany: txMocks.utilisateurFindMany },
      $queryRaw: txMocks.queryRaw,
      bareme: { findFirst: vi.fn().mockResolvedValue(null) },
    }));
  dbMocks.utilisateurFindUnique.mockResolvedValue(null);
});

// ─── §1 — Verrouillage post-transmission de l'ACCUEIL ────────────────────────

describe('Workflow REÇU — verrouillage post-transmission (Étape 1)', () => {
  it('ACCUEIL ne peut plus modifier un dossier déjà transmis (EN_ANALYSE) — contrôle backend', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('EN_ANALYSE'));
    const res = await PATCH(requetePatch({ priorite: 'URGENTE' }, 'ACCUEIL'), CONTEXTE);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.erreur).toContain('ne peut plus');
  });

  it('ACCUEIL ne peut pas manipuler les champs d’un dossier transmis via l’API (statut inclus)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    const res = await PATCH(requetePatch({ statut: 'REJETE', motifRejet: 'tentative après transmission' }, 'ACCUEIL'), CONTEXTE);
    expect(res.status).toBe(403);
  });

  it('ACCUEIL garde la priorité sur un dossier RECU (à la réception) — comportement conservé', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('RECU'));
    const res = await PATCH(
      requetePatch({ priorite: 'URGENTE', motifPriorite: 'Assuré hospitalisé' }, 'ACCUEIL'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    const data = txMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.priorite).toBe('URGENTE');
  });
});

// ─── §2 — Rejet : commentaire obligatoire ────────────────────────────────────

describe('Workflow REÇU — rejet avec commentaire obligatoire', () => {
  beforeEach(() => { dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('EN_ANALYSE')); });

  it('rejet SANS motif → 400 (la décision doit pouvoir être auditée)', async () => {
    const res = await PATCH(requetePatch({ statut: 'REJETE' }, 'SANTE'), CONTEXTE);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.erreur).toContain('commentaire justifiant le rejet');
  });

  it('rejet avec motif trop court → 400', async () => {
    const res = await PATCH(requetePatch({ statut: 'REJETE', motifRejet: 'non' }, 'SANTE'), CONTEXTE);
    expect(res.status).toBe(400);
  });

  it('rejet avec motif suffisant → 200, motifRejet enregistré', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'REJETE', motifRejet: 'Prestation non couverte par le contrat en vigueur' }, 'SANTE'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    const data = txMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBe('REJETE');
    expect(data.motifRejet).toBe('Prestation non couverte par le contrat en vigueur');
  });

  it('rejet du responsable technique depuis VALIDE (Étape 4 Option D) → 200 avec motif', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    const res = await PATCH(
      requetePatch({ statut: 'REJETE', motifRejet: 'Dossier hors périmètre du contrat — double dépôt détecté' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    expect(txMocks.dossierUpdate.mock.calls[0][0].data.statut).toBe('REJETE');
  });
});

// ─── §3 — Retours pour correction (Étape 4 B/C) ──────────────────────────────

describe('Workflow REÇU — retours au gestionnaire de portefeuille / directeur médical', () => {
  beforeEach(() => { dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE')); });

  it('retour SANS motif → 400', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: 'u-tech' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(400);
  });

  it('retour SANS destinataire nommé → 400', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'RETOURNE_GESTIONNAIRE', retourMotif: 'Informations complémentaires attendues' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(400);
  });

  it('retour au directeur médical avec un destinataire TECHNIQUE → 400 (mauvais service)', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-tech', nom: 'Tech', role: 'TECHNIQUE', actif: true });
    const res = await PATCH(
      requetePatch({ statut: 'RETOURNE_DIRECTEUR_MEDICAL', retourDestinataireId: 'u-tech', retourMotif: 'Avis médical complémentaire attendu' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(400);
  });

  it('retour au gestionnaire de portefeuille valide → 200 : motif, destinataire, réinitialisation de l’assignation', async () => {
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-tech', nom: 'Rabe', role: 'TECHNIQUE', actif: true });
    const res = await PATCH(
      requetePatch({ statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: 'u-tech', retourMotif: 'Informations complémentaires attendues sur les actes' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    const data = txMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.statut).toBe('RETOURNE_GESTIONNAIRE');
    expect(data.retourDestinataireId).toBe('u-tech');
    expect(data.retourMotif).toBe('Informations complémentaires attendues sur les actes');
    expect(data.retourneLe).toBeInstanceOf(Date);
    // Le dossier quitte la file du collaborateur assigné.
    expect(data.techniqueAssigneeId).toBeNull();
  });

  it('champ retourMotif SANS transition de retour → 400 (aucune modification confuse)', async () => {
    const res = await PATCH(
      requetePatch({ retourMotif: 'motif orphelin sans transition' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(400);
  });

  it('SANTE ne peut pas retourner un dossier (dispatch réservé) → 403', async () => {
    const res = await PATCH(
      requetePatch({ statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: 'u-tech', retourMotif: 'Informations attendues' }, 'SANTE'),
      CONTEXTE,
    );
    expect(res.status).toBe(403);
  });
});

// ─── §4 — Dispatching technique (Étape 4) ────────────────────────────────────

describe('Workflow REÇU — dispatching technique : assignation et R2', () => {
  it('SANTE ne peut pas assigner un collaborateur technique → 403', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    const res = await PATCH(requetePatch({ techniqueAssigneeId: 'u-tech' }, 'SANTE'), CONTEXTE);
    expect(res.status).toBe(403);
  });

  it('assignation d’un compte non-TECHNIQUE → 400', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-c1', nom: 'Compta', role: 'COMPTABILITE', actif: true });
    const res = await PATCH(requetePatch({ techniqueAssigneeId: 'u-c1' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(400);
  });

  it('assignation d’un compte inactif → 400', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-tech', nom: 'Tech', role: 'TECHNIQUE', actif: false });
    const res = await PATCH(requetePatch({ techniqueAssigneeId: 'u-tech' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(400);
  });

  it('assignation sur un dossier non VALIDE (EN_ANALYSE) → 409', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('EN_ANALYSE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-tech', nom: 'Tech', role: 'TECHNIQUE', actif: true });
    const res = await PATCH(requetePatch({ techniqueAssigneeId: 'u-tech' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(409);
  });

  it('assignation valide (VALIDE + TECHNIQUE actif) → 200, traçée + notification à l’assigné', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-tech', nom: 'Rabe', role: 'TECHNIQUE', actif: true });
    const res = await PATCH(requetePatch({ techniqueAssigneeId: 'u-tech' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(200);
    const data = txMocks.dossierUpdate.mock.calls[0][0].data;
    expect(data.techniqueAssigneeId).toBe('u-tech');
    // Notification ASSIGNATION dans la transaction.
    expect(notificationsEmises().some((n) => n.type === 'ASSIGNATION' && n.destinataireId === 'u-tech')).toBe(true);
  });

  it('RESPONSABLE_SERVICE sans portée TECHNIQUE → 403 (garde applicative)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ serviceResponsable: 'COMPTABILITE', actif: true });
    const res = await PATCH(requetePatch({ statut: 'EN_COMPTABILITE' }, 'RESPONSABLE_SERVICE'), CONTEXTE);
    expect(res.status).toBe(403);
  });

  it('RESPONSABLE_SERVICE portée TECHNIQUE : VALIDE → EN_COMPTABILITE autorisé → 200', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ serviceResponsable: 'TECHNIQUE', actif: true });
    const res = await PATCH(requetePatch({ statut: 'EN_COMPTABILITE' }, 'RESPONSABLE_SERVICE'), CONTEXTE);
    expect(res.status).toBe(200);
    expect(txMocks.dossierUpdate.mock.calls[0][0].data.statut).toBe('EN_COMPTABILITE');
  });

  it('RESPONSABLE_SERVICE portée TECHNIQUE : champ financier interdit → 403', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ serviceResponsable: 'TECHNIQUE', actif: true });
    const res = await PATCH(requetePatch({ montantValide: 500000 }, 'RESPONSABLE_SERVICE'), CONTEXTE);
    expect(res.status).toBe(403);
  });
});

// ─── §5 — Notifications in-app du circuit ────────────────────────────────────

describe('Workflow REÇU — notifications créées dans la transaction', () => {
  it('RECU → EN_ANALYSE : notification de transmission à tous les médecins conseils actifs', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('RECU'));
    txMocks.utilisateurFindMany.mockResolvedValue([{ id: 's1' }, { id: 's2' }]);
    const res = await PATCH(requetePatch({ statut: 'EN_ANALYSE' }, 'ACCUEIL'), CONTEXTE);
    expect(res.status).toBe(200);
    const transmission = notificationsEmises().filter((n) => n.type === 'TRANSMISSION');
    expect(transmission.length).toBe(2);
    expect(transmission.every((n) => ['s1', 's2'].includes(n.destinataireId))).toBe(true);
    // Chaque notification porte le numéro de dossier et le lien direct.
    expect(transmission[0].numeroDossier).toBe('DOS-2026-0001');
    expect(transmission[0].lien).toContain('/?vue=dossiers&dossier=d-1');
  });

  it('VALIDE → EN_COMPTABILITE : notification de transmission à la comptabilité', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    txMocks.utilisateurFindMany.mockResolvedValue([{ id: 'c1' }]);
    const res = await PATCH(requetePatch({ statut: 'EN_COMPTABILITE' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(200);
    expect(notificationsEmises().some((n) => n.type === 'TRANSMISSION' && n.destinataireId === 'c1')).toBe(true);
  });

  it('REJETE : notification au créateur du dossier (historique conservé, clôture)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('EN_ANALYSE'));
    const res = await PATCH(
      requetePatch({ statut: 'REJETE', motifRejet: 'Dossier sans pièces justificatives recevables' }, 'SANTE'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    const rejet = notificationsEmises().find((n) => n.type === 'REJET');
    expect(rejet).toBeDefined();
    expect(rejet!.destinataireId).toBe('u-accueil');
    expect(rejet!.commentaire).toContain('sans pièces');
  });

  it('RETOURNE_* : notification du destinataire nommé avec le motif', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    dbMocks.utilisateurFindUnique.mockResolvedValue({ id: 'u-tech', nom: 'Rabe', role: 'TECHNIQUE', actif: true });
    const res = await PATCH(
      requetePatch({ statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: 'u-tech', retourMotif: 'Corrections attendues sur les références' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(200);
    const retour = notificationsEmises().find((n) => n.type === 'RETOUR');
    expect(retour).toBeDefined();
    expect(retour!.destinataireId).toBe('u-tech');
    expect(retour!.commentaire).toContain('Corrections attendues');
  });

  it('l’expéditeur ne se notifie JAMAIS lui-même (destinataire == acteur filtré)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('VALIDE'));
    // Un seul compte COMPTABILITE actif… qui EST l'acteur de la transition
    // (u-1) : aucune notification ne doit partir vers lui.
    txMocks.utilisateurFindMany.mockResolvedValue([{ id: 'u-1' }]);
    const res = await PATCH(requetePatch({ statut: 'EN_COMPTABILITE' }, 'COMPTABILITE'), CONTEXTE);
    expect(res.status).toBe(200);
    expect(txMocks.notificationCreateMany).not.toHaveBeenCalled();
  });
});

// ─── §6 — Transitions interdites du circuit ──────────────────────────────────

describe('Workflow REÇU — transitions incohérentes refusées', () => {
  it('RETOURNE_GESTIONNAIRE → REJETE : hors matrice → 400', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('RETOURNE_GESTIONNAIRE'));
    const res = await PATCH(
      requetePatch({ statut: 'REJETE', motifRejet: 'rejet depuis un retour non prévu' }, 'TECHNIQUE'),
      CONTEXTE,
    );
    expect(res.status).toBe(400);
    expect(txMocks.dossierUpdate).not.toHaveBeenCalled();
  });

  it('RETOURNE_GESTIONNAIRE → VALIDE (re-transmission du GP) : autorisé', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('RETOURNE_GESTIONNAIRE'));
    const res = await PATCH(requetePatch({ statut: 'VALIDE' }, 'TECHNIQUE'), CONTEXTE);
    expect(res.status).toBe(200);
    expect(txMocks.dossierUpdate.mock.calls[0][0].data.statut).toBe('VALIDE');
  });

  it('RETOURNE_DIRECTEUR_MEDICAL → EN_ANALYSE (le DM re-prend l’analyse) : autorisé pour SANTE', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('RETOURNE_DIRECTEUR_MEDICAL'));
    const res = await PATCH(requetePatch({ statut: 'EN_ANALYSE' }, 'SANTE'), CONTEXTE);
    expect(res.status).toBe(200);
    expect(txMocks.dossierUpdate.mock.calls[0][0].data.statut).toBe('EN_ANALYSE');
  });

  it('RETOURNE_DIRECTEUR_MEDICAL → EN_ANALYSE : interdit pour ACCUEIL', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase('RETOURNE_DIRECTEUR_MEDICAL'));
    const res = await PATCH(requetePatch({ statut: 'EN_ANALYSE' }, 'ACCUEIL'), CONTEXTE);
    expect(res.status).toBe(403);
  });
});
