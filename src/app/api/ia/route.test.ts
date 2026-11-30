/**
 * Tests de la route /api/ia (P2 cahier des charges — chapitre 13.3 :
 * « /api/ia et /api/assistant ne sont pas testées au niveau route ») :
 *   - authentification refusée → la réponse d'échec de checkAuth est retournée ;
 *   - périmètre absent → 403 fail-closed (aucune requête de données) ;
 *   - succès : agrégats IA + prévisions calculées (volume moyen S1,
 *     risque de retard, charge estimée par gestionnaire) ;
 *   - résilience : un agrégat en échec dégrade SEULEMENT sa propre donnée
 *     (fallback sûr), la réponse reste 200.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const authMocks = vi.hoisted(() => ({
  checkAuth: vi.fn().mockResolvedValue(null),
}));

const isolationMocks = vi.hoisted(() => ({
  perimetreDepuisHeaders: vi.fn().mockReturnValue({ societeId: 'soc-1' }),
  refuserHorsPerimetre: vi.fn().mockReturnValue(null),
  avecPerimetreSociete: vi.fn((filtre: Record<string, unknown>) => filtre),
}));

const kpiMocks = vi.hoisted(() => ({
  findRetards: vi.fn(),
  findAnomalies: vi.fn(),
  detectDoublons: vi.fn(),
  findIncoherences: vi.fn(),
  findPiecesManquantes: vi.fn(),
  getMonthlyVolume: vi.fn(),
  getGestionnaireCharge: vi.fn(),
  getStatutCounts: vi.fn(),
}));

vi.mock('@/lib/authorize', () => ({ checkAuth: authMocks.checkAuth }));
vi.mock('@/lib/data-isolation', () => isolationMocks);
vi.mock('@/lib/kpi-queries', () => kpiMocks);

import { GET } from './route';

function requeteGet(query = ''): NextRequest {
  return new Request(`http://localhost/api/ia${query}`) as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  authMocks.checkAuth.mockResolvedValue(null);
  isolationMocks.perimetreDepuisHeaders.mockReturnValue({ societeId: 'soc-1' });
  isolationMocks.refuserHorsPerimetre.mockReturnValue(null);
  kpiMocks.findRetards.mockResolvedValue([]);
  kpiMocks.findAnomalies.mockResolvedValue([]);
  kpiMocks.detectDoublons.mockResolvedValue([]);
  kpiMocks.findIncoherences.mockResolvedValue([]);
  kpiMocks.findPiecesManquantes.mockResolvedValue([]);
  kpiMocks.getMonthlyVolume.mockResolvedValue([]);
  kpiMocks.getGestionnaireCharge.mockResolvedValue([]);
  kpiMocks.getStatutCounts.mockResolvedValue({});
});

describe('GET /api/ia', () => {
  it('refus d\u2019authentification → la réponse de checkAuth est retournée', async () => {
    const refus = Response.json({ erreur: 'non authentifié' }, { status: 401 });
    authMocks.checkAuth.mockResolvedValue(refus);

    const res = await GET(requeteGet());

    expect(res.status).toBe(401);
    expect(kpiMocks.findRetards).not.toHaveBeenCalled();
  });

  it('périmètre absent → 403 fail-closed, AUCUNE requête de données', async () => {
    isolationMocks.perimetreDepuisHeaders.mockReturnValue({});
    const refus = Response.json({ erreur: 'périmètre requis' }, { status: 403 });
    isolationMocks.refuserHorsPerimetre.mockReturnValue(refus);

    const res = await GET(requeteGet());

    expect(res.status).toBe(403);
    expect(kpiMocks.getStatutCounts).not.toHaveBeenCalled();
    expect(kpiMocks.findRetards).not.toHaveBeenCalled();
  });

  it('succès → prévisions calculées (volume moyen S1, risque de retard, charge estimée)', async () => {
    kpiMocks.findRetards.mockResolvedValue([{ id: 'd-1' }, { id: 'd-2' }]);
    kpiMocks.getMonthlyVolume.mockResolvedValue([
      { mois: '2026-01', nbDossiers: 10 },
      { mois: '2026-02', nbDossiers: 20 },
      { mois: '2026-07', nbDossiers: 90 }, // hors S1 : ignoré du calcul
    ]);
    kpiMocks.getStatutCounts.mockResolvedValue({ RECU: 5, EN_ANALYSE: 3, PAYE: 4, REJETE: 2 });
    kpiMocks.getGestionnaireCharge.mockResolvedValue([
      { nom: 'Ravao', service: 'ACCUEIL', dossiersActifs: 6 },
    ]);

    const res = await GET(requeteGet());
    const corps = await res.json();

    expect(res.status).toBe(200);
    expect(corps.retards).toHaveLength(2);
    // S1 : (10 + 20) sur 2 mois de données → volume moyen 15
    expect(corps.previsions.volumeAttendu).toBe(15);
    // Non terminaux : 5 + 3 = 8 ; retards 2 → 25 %
    expect(corps.previsions.risqueRetard).toBe(25);
    // Charge estimée : dossiersActifs + volumeAttendu
    expect(corps.previsions.chargeParGestionnaire[0].chargeEstimee).toBe(21);
  });

  it('un agrégat en échec dégrade seulement sa donnée (fallback sûr), réponse 200', async () => {
    kpiMocks.findAnomalies.mockRejectedValue(new Error('agrégat en panne'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await GET(requeteGet());
    const corps = await res.json();

    expect(res.status).toBe(200);
    expect(corps.anomalies).toEqual([]);
    expect(corps.previsions).toBeDefined();
    err.mockRestore();
  });
});
