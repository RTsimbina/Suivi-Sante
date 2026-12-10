// @vitest-environment jsdom
/**
 * Tests de non-régression A-01 — Table des Dossiers (la Vue Kanban a été
 * SUPPRIMÉE — circuit cible : la vue Liste + le détail dossier sont les seules
 * voies de consultation et de changement de statut) :
 * une erreur API (401/403/500, réseau) doit afficher un état d'erreur
 * distinct avec relance — JAMAIS « Aucun dossier trouvé ».
 */
// @testing-library/jest-dom/vitest
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PeriodeProvider } from '@/lib/periode-context';
import DossiersView from './dossiers-view';
import { navigationEtat } from '@/test-support/navigation-reactive';

vi.mock('next/navigation', async () => {
  const { navigationReactive } = await import('@/test-support/navigation-reactive');
  return navigationReactive();
});


// Le dialog de détail est hors périmètre : on capture l'identifiant transmis
// (ouverture de détail) sans rendre le composant réel.
let detailOuvert: string | null = null;
vi.mock('./dossier-detail', () => ({
  default: ({ dossierId }: { dossierId: string }) => {
    detailOuvert = dossierId;
    return null;
  },
}));

beforeAll(() => {
  // Stubs jsdom requis par Radix / dnd-kit
  Element.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  if (!globalThis.ResizeObserver) {
    // dnd-kit fait `new ResizeObserver(...)` : un vi.fn() n'est pas
    // constructible — stub de classe minimale.
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
});

const dossiers = [
  {
    id: 'd1', numeroDossier: 'DOS-2026-001', dateReception: '2026-01-15T00:00:00Z',
    beneficiaire: 'Rakoto Jean', typeDossier: 'HOSPITALISATION', statut: 'RECU',
    montantReclame: 150000, montantValide: null, montantPaye: null,
    categorieDossier: 'REGLEMENT_PRESTATAIRE',
    societe: { nom: 'CNAPS' },
    gestionnaireAccueil: { nom: 'Ravao' }, gestionnaireTechnique: null, gestionnaireCompta: null,
  },
];

const pagination = { page: 1, limit: 20, total: 1, totalPages: 1 };

function jsonOk(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
}

function jsonErreur(status: number, body: unknown) {
  return Promise.resolve({ ok: false, status, json: () => Promise.resolve(body) });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
  navigationEtat.url = '/';
  detailOuvert = null;
});

function renderDossiers() {
  return render(<PeriodeProvider><DossiersView /></PeriodeProvider>);
}

describe('Table des Dossiers — distinction erreur API / liste vide (A-01)', () => {
  it('affiche les dossiers sur une réponse 200', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ dossiers, pagination })));
    renderDossiers();
    expect(await screen.findByText('DOS-2026-001')).toBeInTheDocument();
  });

  it('affiche « Aucun dossier trouvé » uniquement sur une liste 200 vide', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ dossiers: [], pagination: { ...pagination, total: 0, totalPages: 0 } })));
    renderDossiers();
    expect(await screen.findByText('Aucun dossier trouvé')).toBeInTheDocument();
  });

  it('affiche l\'erreur de l\'API (500) avec relance — jamais « Aucun dossier trouvé »', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonErreur(500, { erreur: 'Erreur serveur' })));
    renderDossiers();
    expect(await screen.findByText('Erreur serveur')).toBeInTheDocument();
    expect(screen.queryByText('Aucun dossier trouvé')).not.toBeInTheDocument();

    // Le bouton Réessayer relance l'appel et rétablit l'affichage
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ dossiers, pagination })));
    await user.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByText('DOS-2026-001')).toBeInTheDocument();
  });

  it('affiche un état d\'erreur sur un échec réseau (catch) — jamais une liste vide', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Network failure'))));
    renderDossiers();
    expect(await screen.findByText('Network failure')).toBeInTheDocument();
    expect(screen.queryByText('Aucun dossier trouvé')).not.toBeInTheDocument();
  });
});

describe('Table des Dossiers — ergonomie (UX)', () => {
  it('ouvre le détail d\'un dossier au clavier (Entrée) — ligne focusable et nommée', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ dossiers, pagination })));
    renderDossiers();
    const ligne = await screen.findByLabelText('Voir le détail du dossier DOS-2026-001');
    expect(ligne).toHaveAttribute('tabindex', '0');

    // Entrée sur la ligne focus → le détail est ouvert (mock capture l'id)
    fireEvent.keyDown(ligne, { key: 'Enter' });
    expect(detailOuvert).toBe('d1');

    // Espace également
    fireEvent.keyDown(ligne, { key: ' ' });
    expect(detailOuvert).toBe('d1');
  });

  it('ne déclenche la recherche qu\'après le debounce (300 ms) — pas une requête par frappe', async () => {
    // Timers RÉELS : la frappe multi-caractères doit produire EXACTEMENT une
    // requête consolidée (la valeur finale), pas une par caractère. Les
    // filtres vivant désormais dans l'URL, la requête part après le
    // router.replace du debounce (mock de navigation réactif).
    const fetchMock = vi.fn((_url: string) => jsonOk({ dossiers, pagination }));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderDossiers();

    // Fetch initial au montage
    await screen.findByPlaceholderText('Rechercher...');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // Saisie de plusieurs caractères : aucune requête supplémentaire immédiate
    const champ = screen.getByPlaceholderText('Rechercher...');
    await user.type(champ, 'rak');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Après la pause du debounce (300 ms) : une seule requête consolidée
    // avec la valeur finale
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
    const url = String(fetchMock.mock.calls[1][0]);
    expect(url).toContain('search=rak');
  });

  it('propose « Réinitialiser les filtres » sur un état vide filtré et rétablit la liste', async () => {
    const fetchMock = vi.fn((_url: string) => jsonOk({ dossiers: [], pagination: { ...pagination, total: 0, totalPages: 0 } }));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderDossiers();

    // Filtre statut actif → état vide guidé (pas le simple « Aucun dossier trouvé »)
    await screen.findByPlaceholderText('Rechercher...');
    await user.click(screen.getByRole('button', { name: 'Reçu' }));
    expect(await screen.findByText('Aucun dossier ne correspond à vos filtres')).toBeInTheDocument();
    expect(screen.queryByText('Aucun dossier trouvé')).not.toBeInTheDocument();

    // Réinitialisation : filtres remis à zéro, requête relancée sans statut
    await user.click(screen.getByRole('button', { name: /Réinitialiser les filtres/ }));
    await waitFor(() => {
      const dernier = String(fetchMock.mock.calls.at(-1)?.[0] ?? '');
      expect(dernier).not.toContain('statut=');
    });
    // La saisie recherche est vidée après le debounce
    await waitFor(() => {
      const dernier = String(fetchMock.mock.calls.at(-1)?.[0] ?? '');
      expect(dernier).not.toContain('search=');
    }, { timeout: 1500 });
  });
});

describe('Table des Dossiers — persistance des filtres après actualisation (F5)', () => {
  it('restaure les filtres depuis l\'URL au montage (statut + urgents + page)', async () => {
    // Équivalent F5 : l'utilisateur recharge /?vue=dossiers&statut=PAYE&urgents=1&page=2
    navigationEtat.url = '/?vue=dossiers&statut=PAYE&urgents=1&page=2';
    const fetchMock = vi.fn((_url: string) => jsonOk({ dossiers, pagination: { ...pagination, page: 2, totalPages: 3 } }));
    vi.stubGlobal('fetch', fetchMock);
    renderDossiers();

    // La requête initiale porte les filtres de l'URL — un seul fetch, aucune
    // requête « à vide » avant la restauration.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('statut=PAYE');
    expect(url).toContain('priorite=URGENTE');
    expect(url).toContain('page=2');

    // Les boutons reflètent l'état restauré
    expect(screen.getByRole('button', { name: 'Payé' })).toHaveClass(/bg-brand-600|bg-primary/);
    // Le bouton Urgents reflète l'état actif (variante « default », pas aria-pressed)
    const urgents = screen.getByRole('button', { name: /Urgents/ });
    expect(urgents.className).toContain('bg-primary');
  });
});

describe('Table des Dossiers — restauration de la recherche (F5)', () => {
  it('le champ de recherche affiche la requête restaurée de l\'URL au montage', async () => {
    navigationEtat.url = '/?vue=dossiers&q=rakoto';
    const fetchMock = vi.fn((_url: string) => jsonOk({ dossiers, pagination }));
    vi.stubGlobal('fetch', fetchMock);
    renderDossiers();

    const champ = screen.getByPlaceholderText('Rechercher...');
    expect(champ).toHaveValue('rakoto');
    // La requête initiale porte la recherche restaurée — aucun fetch « à vide »
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][0])).toContain('search=rakoto');
  });
});

describe('Table des Dossiers — filtre et colonne TP/RD (cartographie §3)', () => {
  /** Dossier TP, dossier RD et dossier sans catégorie (imports anciens). */
  const dossiersTpRd = [
    { ...dossiers[0], id: 'd1', numeroDossier: 'DOS-2026-001', categorieDossier: 'REGLEMENT_PRESTATAIRE' },
    { ...dossiers[0], id: 'd2', numeroDossier: 'DOS-2026-002', beneficiaire: 'Randria Marie', categorieDossier: 'REMBOURSEMENT_ASSURE' },
    { ...dossiers[0], id: 'd3', numeroDossier: 'DOS-2026-003', beneficiaire: 'Soa Paul', categorieDossier: null },
  ];

  it('affiche la colonne Règlement : badge TP et badge RD (infobulle explicative)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ dossiers: dossiersTpRd, pagination: { ...pagination, total: 3, totalPages: 1 } })));
    renderDossiers();
    expect(await screen.findByTitle('Tiers payant — MCI Care règle directement le prestataire de santé')).toBeInTheDocument();
    expect(screen.getByTitle('Remboursement direct — l\'assuré avance les frais et est remboursé de la part couverte')).toBeInTheDocument();
    // Les 3 lignes (dont celle sans catégorie, cellule « — ») sont rendues
    expect(screen.getByLabelText('Voir le détail du dossier DOS-2026-003')).toBeInTheDocument();
  });

  it('le filtre TP/RD interroge l\'API avec categorieDossier et se désactive au re-clic', async () => {
    const fetchMock = vi.fn((_url: string) => jsonOk({ dossiers, pagination }));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderDossiers();
    await screen.findByPlaceholderText('Rechercher...');

    await user.click(screen.getByRole('button', { name: 'TP' }));
    await waitFor(() => {
      const dernier = String(fetchMock.mock.calls.at(-1)?.[0] ?? '');
      expect(dernier).toContain('categorieDossier=REGLEMENT_PRESTATAIRE');
    });

    // Bascule vers RD : le paramètre suit la catégorie sélectionnée
    await user.click(screen.getByRole('button', { name: 'RD' }));
    await waitFor(() => {
      const dernier = String(fetchMock.mock.calls.at(-1)?.[0] ?? '');
      expect(dernier).toContain('categorieDossier=REMBOURSEMENT_ASSURE');
    });

    // Re-clic sur RD actif : le filtre se désactive, paramètre retiré
    await user.click(screen.getByRole('button', { name: 'RD' }));
    await waitFor(() => {
      const dernier = String(fetchMock.mock.calls.at(-1)?.[0] ?? '');
      expect(dernier).not.toContain('categorieDossier=');
    });
  });

  it('propose l\'état vide guidé quand le filtre TP ne renvoie rien', async () => {
    vi.stubGlobal('fetch', vi.fn(() => jsonOk({ dossiers: [], pagination: { ...pagination, total: 0, totalPages: 0 } })));
    const user = userEvent.setup();
    renderDossiers();
    await screen.findByPlaceholderText('Rechercher...');
    await user.click(screen.getByRole('button', { name: 'TP' }));
    expect(await screen.findByText('Aucun dossier ne correspond à vos filtres')).toBeInTheDocument();
    expect(screen.queryByText('Aucun dossier trouvé')).not.toBeInTheDocument();
  });
});
