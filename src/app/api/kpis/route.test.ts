/**
 * Tests du SCOpage par rôle de /api/kpis — « Mon tableau de bord est propre
 * à chaque utilisateur » (exigence client) :
 *   - ADMINISTRATEUR + DIRECTION_GENERALE : payload global complet (vue
 *     « Direction Générale ») — agrégats stratégiques, volume mensuel,
 *     finances par société, productivité tous services ;
 *   - TECHNIQUE : SEULEMENT la section technique + la productivité de SON
 *     service (celle que sa vue affiche) — jamais les agrégats DG ;
 *   - COMPTABILITE : SEULEMENT la section comptabilité + les finances par
 *     société — jamais la productivité inter-services ni les totaux DG.
 * Le scopage est SERVEUR (info.role issu du JWT posé par le proxy Edge) :
 * aucun outillage côté client ne peut élargir le périmètre.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const queries = vi.hoisted(() => ({
  getStatutCounts: vi.fn(),
  getTotalSums: vi.fn(),
  getSocieteBreakdown: vi.fn(),
  getMonthlyVolume: vi.fn(),
  getAvgDelaiPaiement: vi.fn(),
  getAvgDelaiTransfert: vi.fn(),
  getAvgDelaiAnalyse: vi.fn(),
  getGestionnaireProductivite: vi.fn(),
  round2: (n: number) => Math.round(n * 100) / 100,
}));

vi.mock('@/lib/kpi-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/kpi-queries')>()),
  ...queries,
}));

vi.mock('@/lib/authorize', () => ({
  checkAuth: vi.fn(async () => null),
}));

const infoMock = vi.hoisted(() => ({ getUserInfoFromRequest: vi.fn() }));
vi.mock('@/lib/audit-log', () => ({
  getUserInfoFromRequest: infoMock.getUserInfoFromRequest,
}));

vi.mock('@/lib/data-isolation', () => ({
  perimetreDepuisHeaders: vi.fn(() => ({})),
  refuserHorsPerimetre: vi.fn(() => null),
  avecPerimetreSociete: vi.fn((where: unknown) => where),
}));

vi.mock('@/lib/periodes', () => ({
  plageDepuisParams: vi.fn(() => ({ debut: new Date('2026-01-01'), fin: new Date('2026-12-31') })),
  filtreDateChamp: vi.fn(() => ({})),
}));

import { GET } from './route';

const PRODUCTIVITE = [
  { gestionnaireNom: 'Rakoto (TECH)', service: 'TECHNIQUE', nbDossiers: 12, montantTraite: 100, tempsMoyenTraitement: 30 },
  { gestionnaireNom: 'Ranaivo (COMPTA)', service: 'COMPTABILITE', nbDossiers: 8, montantTraite: 200, tempsMoyenTraitement: 20 },
];

function req(): NextRequest {
  // NextRequest réel : la route lit request.nextUrl.searchParams.
  return new NextRequest(new Request('https://innova.test/api/kpis'));
}

beforeEach(() => {
  vi.clearAllMocks();
  queries.getStatutCounts.mockResolvedValue({ RECU: 10, EN_ANALYSE: 3, VALIDE: 4, PAYE: 3, REJETE: 1, EN_PAIEMENT: 2 });
  queries.getTotalSums.mockResolvedValue({ total: 10, montantReclame: 1000, montantPaye: 700, montantValide: 800 });
  queries.getSocieteBreakdown.mockResolvedValue([
    { societeId: 's1', societeNom: 'Société A', nbDossiers: 6, montantReclame: 600, montantPaye: 400, coutMoyen: 100 },
  ]);
  queries.getMonthlyVolume.mockResolvedValue([{ mois: '2026-11', nbDossiers: 5 }]);
  queries.getAvgDelaiPaiement.mockResolvedValue(2.5);
  queries.getAvgDelaiTransfert.mockResolvedValue(1.1);
  queries.getAvgDelaiAnalyse.mockResolvedValue(3.3);
  queries.getGestionnaireProductivite.mockResolvedValue(PRODUCTIVITE);
});

describe('scopage /api/kpis par rôle', () => {
  it('ADMINISTRATEUR : payload global complet (agrégats DG inclus)', async () => {
    infoMock.getUserInfoFromRequest.mockResolvedValue({ id: 'u-admin', nom: 'Admin', role: 'ADMINISTRATEUR' });
    const res = await GET(req());
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(Object.keys(d).sort()).toEqual(['comptabilite', 'direction', 'parSociete', 'productivite', 'reception', 'technique', 'volumeMensuel']);
    expect(d.direction.totalRecus).toBe(10);
    expect(d.productivite).toHaveLength(2);
  });

  it('DIRECTION_GENERALE : payload global complet (lecture seule côté Edge)', async () => {
    infoMock.getUserInfoFromRequest.mockResolvedValue({ id: 'u-dg', nom: 'DG', role: 'DIRECTION_GENERALE' });
    const d = await (await GET(req())).json();
    expect(d.direction).toBeDefined();
    expect(d.volumeMensuel).toBeDefined();
    expect(d.parSociete).toBeDefined();
  });

  it('TECHNIQUE : section technique + productivité du service SEULEMENT', async () => {
    infoMock.getUserInfoFromRequest.mockResolvedValue({ id: 'u-tech', nom: 'Tech', role: 'TECHNIQUE' });
    const res = await GET(req());
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(Object.keys(d).sort()).toEqual(['productivite', 'technique']);
    expect(d.technique.totalValides).toBe(4);
    expect(d.productivite.map((p: { service: string }) => p.service)).toEqual(['TECHNIQUE']);
    expect(d.direction).toBeUndefined();
    expect(d.parSociete).toBeUndefined();
    expect(d.volumeMensuel).toBeUndefined();
  });

  it('COMPTABILITE : section comptabilité + finances par société SEULEMENT', async () => {
    infoMock.getUserInfoFromRequest.mockResolvedValue({ id: 'u-compta', nom: 'Compta', role: 'COMPTABILITE' });
    const d = await (await GET(req())).json();
    expect(Object.keys(d).sort()).toEqual(['comptabilite', 'parSociete']);
    expect(d.comptabilite.paiementsEffectues).toBe(3);
    expect(d.parSociete).toHaveLength(1);
    expect(d.direction).toBeUndefined();
    expect(d.productivite).toBeUndefined();
  });
});
