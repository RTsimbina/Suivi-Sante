// @vitest-environment jsdom
/**
 * Tests UX — Vue Accueil (import Excel + saisie manuelle) :
 * 1. un échec d'import Excel n'est JAMAIS silencieux (toast.error avec le
 *    message de l'API) — l'utilisateur ne peut plus croire que le fichier
 *    a été traité ;
 * 2. la zone de dépôt est activable au clavier (Entrée / Espace) ;
 * 3. l'historique distingue chargement / erreur / liste vide.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import ImportView from './import-view';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const historique = [{
  id: 'h1', source: 'EXCEL', nomFichier: 'recu-janvier.xlsx', nbLignes: 12,
  nbSucces: 10, nbErreurs: 2, createdAt: '2026-01-20T09:00:00Z', _count: { dossiers: 10 },
}];

function jsonOk(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
}
function jsonErreur(body: unknown) {
  return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve(body) });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Vue Accueil — historique des imports', () => {
  it('affiche un état d\'erreur distinct quand l\'historique ne charge pas', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Network failure'))));
    render(<ImportView />);
    expect(await screen.findByRole('alert')).toHaveTextContent("Impossible de charger l'historique");
    // Le message « Aucun import effectué » est réservé à une liste 200 vide
    expect(screen.queryByText('Aucun import effectué.')).not.toBeInTheDocument();
  });

  it('affiche l\'historique sur une réponse 200', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ historiques: historique })));
    render(<ImportView />);
    expect(await screen.findByText('recu-janvier.xlsx')).toBeInTheDocument();
  });
});

describe('Vue Accueil — import Excel', () => {
  it('notifie l\'échec d\'import (toast) avec le message de l\'API', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? jsonErreur({ error: 'Colonnes manquantes : Beneficiaire' })
        : jsonOk({ historiques: [] }),
    ));
    render(<ImportView />);

    // Déposer un fichier puis soumettre la première zone d'import
    const zone = screen.getAllByRole('button', { name: /Sélectionner un fichier Excel à importer/ })[0];
    const input = zone.querySelector('input[type=file]');
    expect(input).not.toBeNull();
    await user.upload(input as HTMLElement, new File(['x'], 'dossiers.xlsx', { type: 'application/vnd.ms-excel' }));
    await user.click(screen.getAllByRole('button', { name: 'Importer le fichier' })[0]);

    await vi.waitFor(() => {
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith('Colonnes manquantes : Beneficiaire');
    });
  });

  it('ouvre le sélecteur de fichier au clavier (Entrée) sur la zone de dépôt', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ historiques: [] })));
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    render(<ImportView />);
    // Deux zones (Remboursement + Règlement) — on cible la première
    const zones = await screen.findAllByRole('button', { name: /Sélectionner un fichier Excel à importer/ });
    expect(zones).toHaveLength(2);
    const zone = zones[0];
    fireEvent.keyDown(zone, { key: 'Enter' });
    expect(clickSpy).toHaveBeenCalled();

    fireEvent.keyDown(zone, { key: ' ' });
    expect(clickSpy).toHaveBeenCalledTimes(2);
    clickSpy.mockRestore();
  });
});
