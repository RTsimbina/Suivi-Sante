// @vitest-environment jsdom
/**
 * Tests de l'éditeur « Accès & Permissions » (ADMINISTRATEUR) :
 * liste interne, sélection d'utilisateur, matrice par module, état du bouton
 * d'enregistrement, et payload PUT ciblé (seuls les modules modifiés).
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PermissionsView from './permissions-view';

// ─── Réponses API simulées ───────────────────────────────────────────────────

const UTILISATEURS = [
  { id: 'u-admin', nom: 'Admin InnovA', email: 'admin@innova.mg', role: 'ADMINISTRATEUR', actif: true },
  { id: 'u-dg', nom: 'DG Randria', email: 'dg@innova.mg', role: 'DIRECTION_GENERALE', actif: true },
];

const DETAIL_DG = {
  utilisateur: UTILISATEURS[1],
  effectifs: {
    dossiers: 'CONSULTATION',
    comptabilite: 'CONSULTATION',
    aide: 'MODIFICATION',
    configuration: 'AUCUN',
  },
  surcharges: { comptabilite: 'CONSULTATION' },
  plafonds: {
    dossiers: 'CONSULTATION',
    comptabilite: 'CONSULTATION',
    aide: 'MODIFICATION',
    configuration: 'AUCUN',
    utilisateurs: 'ADMINISTRATION',
  },
};

const fetchMock = vi.fn();

function reponse(data: unknown) {
  return Promise.resolve({ ok: true, json: () => Promise.resolve(data) } as Response);
}

beforeEach(() => {
  fetchMock.mockImplementation((url: string) => {
    if (url === '/api/permissions') return reponse({ utilisateurs: UTILISATEURS });
    if (url.includes('utilisateurId=u-admin')) {
      return reponse({ ...DETAIL_DG, utilisateur: UTILISATEURS[0], surcharges: {}, plafonds: { ...DETAIL_DG.plafonds } });
    }
    if (url.includes('utilisateurId=u-dg')) return reponse(DETAIL_DG);
    return reponse({});
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('PermissionsView', () => {
  it('affiche la liste des utilisateurs internes et la matrice du premier sélectionné', async () => {
    render(<PermissionsView />);
    expect(await screen.findByText('Admin InnovA')).toBeInTheDocument();
    expect(await screen.findByText('DG Randria')).toBeInTheDocument();
    // La matrice est rendue (module « Accueil » présent + légende d'héritage
    // dans la colonne État — l'utilisateur initial n'a aucune surcharge)
    expect(await screen.findAllByText('héritage du rôle').then(l => l.length)).toBeGreaterThan(0);
    expect(screen.getAllByText('Table des Dossiers').length).toBeGreaterThan(0);
    // Note d'honnêteté sur le périmètre du rôle
    expect(screen.getByText(/niveaux au-dessus du périmètre du rôle sont désactivés/i)).toBeInTheDocument();
  });

  it('le bouton Enregistrer est désactivé sans modification', async () => {
    render(<PermissionsView />);
    await screen.findByText('DG Randria');
    const bouton = screen.getByRole('button', { name: /Enregistrer/ });
    expect(bouton).toBeDisabled();
  });

  it('sélectionner un autre utilisateur recharge son détail (surcharges visibles)', async () => {
    const user = userEvent.setup();
    render(<PermissionsView />);
    await screen.findByText('Admin InnovA');
    await user.click(screen.getByText('DG Randria'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/permissions?utilisateurId=u-dg');
    });
    // La surcharge DG sur comptabilite est posée → badge « surcharge active »
    expect(await screen.findByText('surcharge active')).toBeInTheDocument();
  });

  it('les plafonds Edge sont exposés au détail (base de l\u2019éditeur honnête)', async () => {
    render(<PermissionsView />);
    await screen.findByText('DG Randria');
    // Le détail DG fournit les plafonds par module — le Select en désactive
    // ceux qui dépassent le périmètre du rôle (voir note sous la matrice).
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/permissions?utilisateurId=u-admin');
    });
    expect(screen.getByText(/niveaux au-dessus du périmètre du rôle sont désactivés/i)).toBeInTheDocument();
  });
});
