// @vitest-environment jsdom
/**
 * Tests de l'onglet « Budgets par famille » (vue Assurés) : affichage des
 * familles d'une société (budget, consommation recalculée, reste, avancement),
 * saisie d'un budget (PUT avec assureId/budgetAnnuel), retrait (champ vide →
 * null) et gestion de l'erreur serveur.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import BudgetsFamilles from './budgets-familles';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

// ─── Données de test ──────────────────────────────────────────────────────────

const societes = [{ id: 's1', nom: 'CNAPS' }, { id: 's2', nom: 'MNS' }];

const familles = [
  {
    id: 'a1', nom: 'Rakoto', prenom: 'Jean', matricule: 'M-001',
    societeId: 's1', societeNom: 'CNAPS', nbAyantsDroit: 2,
    budgetAnnuel: 100000, budgetUtilise: 55000, reste: 45000,
  },
  {
    id: 'a2', nom: 'Randria', prenom: null, matricule: null,
    societeId: 's1', societeNom: 'CNAPS', nbAyantsDroit: 0,
    budgetAnnuel: null, budgetUtilise: 0, reste: null,
  },
];

const reponseGet = {
  familles,
  totaux: { familles: 2, budgetTotal: 100000, consommeTotal: 55000, famillesSansBudget: 1 },
};

/** Montant formaté identique au composant, normalisé (fr-FR + Ar, séparateurs → espace simple). */
const ar = (n: number) => `${n.toLocaleString('fr-FR')} Ar`.replace(/[\u202f\u00a0]/g, ' ');

// ─── Stub fetch ───────────────────────────────────────────────────────────────

let fetchMock: ReturnType<typeof vi.fn>;

function stubFetch() {
  fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('/api/assures/budgets?societeId=')) {
      return new Response(JSON.stringify(reponseGet), { status: 200 });
    }
    if (u === '/api/assures/budgets' && init?.method === 'PUT') {
      return new Response(
        JSON.stringify({ message: 'Budget de la famille mis à jour.', assure: { id: 'a2', budgetAnnuel: 50000 } }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ erreur: 'Not found' }), { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('BudgetsFamilles — onglet Budgets par famille', () => {
  it('charge automatiquement la première société et affiche budget, consommation, reste et avancement', async () => {
    const fm = stubFetch();
    render(<BudgetsFamilles societes={societes} canEdit={true} />);

    // Auto-sélection de la 1re société → GET budgets?societeId=s1
    await waitFor(() => {
      expect(fm).toHaveBeenCalledWith(
        expect.stringContaining('/api/assures/budgets?societeId=s1'),
      );
    });

    // Familles + montants formatés (les séparateurs fr-FR sont des espaces
    // fines U+202F : on asserte sur le textContent agrégé, normalisé)
    expect(await screen.findByText('Jean Rakoto')).toBeInTheDocument();
    const textePage = document.body.textContent!.replace(/[\u202f\u00a0]/g, ' ');
    expect(textePage).toContain(ar(100000));                      // budget a1 + budget total
    expect(textePage).toContain(ar(55000));                       // consommé a1
    expect(textePage).toContain(ar(45000));                       // reste a1
    expect(textePage).toContain('55%');                           // avancement 55 000/100 000
    // Famille non budgétée : placeholder de saisie
    expect(screen.getByPlaceholderText('Non budgétée')).toBeInTheDocument();
    // 2 familles → 2 inputs de saisie (canEdit)
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2);
  });

  it('enregistre un budget (PUT avec assureId et budgetAnnuel) puis recharge', async () => {
    const user = userEvent.setup();
    const fm = stubFetch();
    render(<BudgetsFamilles societes={societes} canEdit={true} />);

    const input = await screen.findByLabelText(/Budget annuel de Randria/i);
    await user.type(input, '50000');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const put = fm.mock.calls.find(([u, i]) =>
        String(u) === '/api/assures/budgets' && (i as RequestInit | undefined)?.method === 'PUT',
      );
      expect(put).toBeDefined();
      expect(JSON.parse((put![1] as RequestInit).body as string)).toEqual({
        assureId: 'a2',
        budgetAnnuel: 50000,
      });
    });
    expect(toast.success).toHaveBeenCalledWith('Budget de la famille mis à jour.');
    // Rechargement après enregistrement : 2 GET (initial + après PUT) + 1 PUT
    expect(fm).toHaveBeenCalledTimes(3);
  });

  it('retire le budget si le champ est vidé (PUT budgetAnnuel null)', async () => {
    const user = userEvent.setup();
    const fm = stubFetch();
    render(<BudgetsFamilles societes={societes} canEdit={true} />);

    // a1 est budgétée : vider son champ « 100000 » puis enregistrer
    const input = await screen.findByLabelText(/Budget annuel de Jean Rakoto/);
    expect(input).toHaveValue(100000);
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const put = fm.mock.calls.find(([u, i]) =>
        String(u) === '/api/assures/budgets' && (i as RequestInit | undefined)?.method === 'PUT',
      );
      expect(put).toBeDefined();
      expect(JSON.parse((put![1] as RequestInit).body as string)).toEqual({
        assureId: 'a1',
        budgetAnnuel: null,
      });
    });
  });

  it('signale l\u2019erreur serveur par un toast sans écraser les données', async () => {
    const user = userEvent.setup();
    const fm = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith('/api/assures/budgets?societeId=')) {
        return new Response(JSON.stringify(reponseGet), { status: 200 });
      }
      return new Response(JSON.stringify({ erreur: 'Erreur interne.' }), { status: 500 });
    });
    vi.stubGlobal('fetch', fm);
    render(<BudgetsFamilles societes={societes} canEdit={true} />);

    const input = await screen.findByLabelText(/Budget annuel de Randria/i);
    await user.type(input, '50000');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Erreur interne.');
    });
    // La liste reste affichée (pas de remplacement par un état vide)
    expect(screen.getByText('Jean Rakoto')).toBeInTheDocument();
  });
});
