/**
 * Cartographie (cas particulier DIC) — la route de détail expose
 * `dicEnAttente` : le nombre de demandes d'informations complémentaires
 * EN_ATTENTE. Le dossier ne doit pas être considéré comme prêt au paiement
 * tant que ces informations ne sont pas obtenues et examinées (pastille du
 * circuit visuel côté UI).
 *
 * Sécurité : le TABLEAU brut dicDemandes (motifs, destinataires…) est retiré
 * de la réponse pour tous les rôles — son contenu complet reste réservé à
 * l'onglet DIC via /api/dic, qui applique ses propres habilitations.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const authMocks = vi.hoisted(() => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

const dbMocks = vi.hoisted(() => ({
  dossierFindUnique: vi.fn(),
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: authMocks.checkAuth,
}));

vi.mock('@/lib/db', () => ({
  db: {
    dossier: {
      findUnique: dbMocks.dossierFindUnique,
    },
  },
}));

import { GET as getDossierDetail } from './route';

function requete(path: string): NextRequest {
  const r = new Request(`http://localhost${path}`, {
    headers: { 'x-user-id': 'u-admin', 'x-user-role': 'ADMINISTRATEUR' },
  });
  Object.defineProperty(r, 'nextUrl', { value: new URL(`http://localhost${path}`) });
  return r as unknown as NextRequest;
}

/** Dossier tel que le renverrait Prisma avec l'include dicDemandes filtré. */
function dossierBase(dicDemandes: unknown) {
  return {
    id: 'd-1',
    numeroDossier: 'DOS-2026-0001',
    societeId: 'soc-1',
    statut: 'EN_ANALYSE',
    historique: '[]',
    assure: null,
    nSS: null,
    societe: { id: 'soc-1', nom: 'CNAPS' },
    prestataire: null,
    gestionnaireAccueil: null,
    gestionnaireTechnique: null,
    gestionnaireCompta: null,
    createur: null,
    commentaires: [],
    justificatifs: [],
    dicDemandes,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  authMocks.checkAuth.mockResolvedValue(null);
});

describe('GET /api/dossiers/[id]/detail — compteur DIC en attente', () => {
  it('expose dicEnAttente = nombre de DIC EN_ATTENTE et retire dicDemandes du JSON', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase([{ id: 'dic-1' }, { id: 'dic-2' }]));

    const res = await getDossierDetail(requete('/api/dossiers/d-1/detail'), {
      params: Promise.resolve({ id: 'd-1' }),
    });
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.dicEnAttente).toBe(2);
    expect(json.dicDemandes).toBeUndefined();
  });

  it('dicEnAttente vaut 0 quand aucune DIC n\'attend une réponse', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase([]));

    const res = await getDossierDetail(requete('/api/dossiers/d-1/detail'), {
      params: Promise.resolve({ id: 'd-1' }),
    });
    const json = await res.json();
    expect(json.dicEnAttente).toBe(0);
    expect(json.dicDemandes).toBeUndefined();
  });

  it('dicEnAttente vaut 0 et dicDemandes est absent si la relation manque (robustesse)', async () => {
    dbMocks.dossierFindUnique.mockResolvedValue(dossierBase(undefined));

    const res = await getDossierDetail(requete('/api/dossiers/d-1/detail'), {
      params: Promise.resolve({ id: 'd-1' }),
    });
    const json = await res.json();
    expect(json.dicEnAttente).toBe(0);
    expect(json.dicDemandes).toBeUndefined();
  });
});
