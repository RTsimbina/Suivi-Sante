// @vitest-environment jsdom
/**
 * Tests UX — Vue Direction Générale.
 * L'échec du chargement des KPIs (/api/kpis) doit afficher un bandeau
 * d'erreur explicite avec relance — JAMAIS un squelette bloqué à l'infini
 * (l'ancien rendu `loading || !kpis` restait en squelette si kpis restait null).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DirectionView from './direction-view';

beforeAll(() => {
  // Stub jsdom requis par recharts (ResponsiveContainer)
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
});

const kpis = {
  direction: {
    totalRecus: 10, totalTraites: 6, totalPayes: 4, totalRejetes: 1,
    delaiMoyenGlobal: 5, montantTotalReclame: 1000000, montantTotalPaye: 600000, tauxRejet: 10,
  },
  volumeMensuel: [{ mois: '2026-01', nbDossiers: 10 }],
  parSociete: [{ societeNom: 'CNAPS', nbDossiers: 10, montantReclame: 1000000, montantPaye: 600000, coutMoyen: 100000 }],
  productivite: [],
};

describe('Vue Direction — échec des KPIs : bandeau + relance (pas de squelette infini)', () => {
  it('affiche le bandeau d\'erreur et relance au clic sur Réessayer', async () => {
    const onReessayer = vi.fn();
    render(<DirectionView kpis={null} loading={false} erreur onReessayer={onReessayer} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Impossible de charger les indicateurs');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(onReessayer).toHaveBeenCalledTimes(1);
  });

  it('reste en squelette (pas de bandeau) pendant un simple chargement', () => {
    render(<DirectionView kpis={null} loading />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('rend le tableau de bord quand les KPIs sont là — productivité vide explicitée', () => {
    render(<DirectionView kpis={kpis} loading={false} />);
    expect(screen.getByText('Dossiers reçus')).toBeInTheDocument();
    // tbody vide : message d'état vide au lieu d'un tableau muet
    expect(screen.getByText('Aucune activité sur la période sélectionnée')).toBeInTheDocument();
  });
});
