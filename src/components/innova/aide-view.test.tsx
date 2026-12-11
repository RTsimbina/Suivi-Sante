// @vitest-environment jsdom
/**
 * Tests de la partie GÉRÉE de l'Aide (cahier §1/§2) :
 *   - les guides stockés en base s'affichent pour tous (consultation) ;
 *   - l'éditeur (bouton « Nouveau guide », actions Modifier/Supprimer)
 *     n'apparaît QU'avec le niveau MODIFICATION du module « aide » —
 *     Direction Générale (défaut §2) et surcharges ;
 *   - les niveaux de la matrice viennent du contexte (NiveauxProvider).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AideView from './aide-view';
import { NiveauxProvider } from '@/lib/permissions-context';

const GUIDES = [
  {
    id: 'ga1',
    titre: 'Déposer un dossier pas à pas',
    categorie: 'Prise en main',
    contenu: 'Étape 1 — ouvrir Accueil.\nÉtape 2 — remplir le formulaire.',
    ordre: 0,
    updatedAt: '2026-12-11T08:00:00.000Z',
  },
];

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockImplementation((url: string) => {
    if (url === '/api/aide') {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ guides: GUIDES }) } as Response);
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) } as Response);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('AideView — guides gérés', () => {
  it('affiche les guides en consultation, sans actions d\u2019écriture (niveau CONSULTATION)', async () => {
    render(
      <NiveauxProvider niveaux={{ aide: 'CONSULTATION' }}>
        <AideView />
      </NiveauxProvider>,
    );
    expect(await screen.findByText('Déposer un dossier pas à pas')).toBeInTheDocument();
    expect(screen.getByText(/Étape 1 — ouvrir Accueil/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nouveau guide/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Modifier le guide/ })).not.toBeInTheDocument();
    // Le contenu statique reste présent (modules + glossaire)
    expect(screen.getByText('À quoi sert chaque module')).toBeInTheDocument();
    expect(screen.getByText('Glossaire')).toBeInTheDocument();
  });

  it('avec MODIFICATION (DG — défaut §2) : éditeur visible et publication appelée', async () => {
    const user = userEvent.setup();
    render(
      <NiveauxProvider niveaux={{ aide: 'MODIFICATION' }}>
        <AideView />
      </NiveauxProvider>,
    );
    expect(await screen.findByText('Déposer un dossier pas à pas')).toBeInTheDocument();
    const bouton = screen.getByRole('button', { name: /Nouveau guide/ });
    expect(bouton).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Modifier le guide/ }).length).toBeGreaterThan(0);

    // Publication d'un nouveau guide
    await user.click(bouton);
    await user.type(screen.getByLabelText('Titre'), 'Gérer les groupes de prestataires');
    await user.type(screen.getByLabelText('Catégorie'), 'Gestion');
    await user.type(screen.getByLabelText('Contenu'), 'Étape 1 — ouvrir Prestataires.\nÉtape 2 — cliquer sur Nouveau groupe.');
    await user.click(screen.getByRole('button', { name: /Publier/ }));

    await waitFor(() => {
      const appels = fetchMock.mock.calls.filter(([u, init]) => String(u) === '/api/aide' && init?.method === 'POST');
      expect(appels).toHaveLength(1);
      const corps = JSON.parse(appels[0][1].body);
      expect(corps.titre).toBe('Gérer les groupes de prestataires');
    });
  });

  it('avec AUCUN (rôle sans le module) : même pas la consultation d\u2019actions', async () => {
    render(
      <NiveauxProvider niveaux={{ aide: 'AUCUN' }}>
        <AideView />
      </NiveauxProvider>,
    );
    // La vue ne devrait en principe pas être atteinte (menu masqué + garde
    // d'URL), mais si elle l'est : aucune action d'écriture ne s'affiche.
    expect(await screen.findByText('Déposer un dossier pas à pas')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nouveau guide/ })).not.toBeInTheDocument();
  });
});
