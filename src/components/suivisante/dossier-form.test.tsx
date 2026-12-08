// @vitest-environment jsdom
/**
 * Tests du formulaire de réception — deux formulaires distincts TP/RD
 * (cartographie des informations saisies à la réception).
 *
 * TP (Tiers payant / Règlement prestataire) : le numéro TP regroupe 1..N
 * factures individuelles — chaque facture garde son numéro et son montant ;
 * le montant global du dossier est la SOMME automatique, envoyée au serveur
 * avec le tableau des factures.
 *
 * RD (Remboursement direct / Remboursement assuré) : montant réclamé saisi
 * et nombre de pièces justificatives déclarées — pas de section factures TP.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DossierForm from './dossier-form';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(() => vi.unstubAllGlobals());

function jsonOk(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
}

/** Router fetch : référentiels au montage + capture du POST de création. */
function installerFetch() {
  const postDossier = vi.fn((_url: string, _init?: RequestInit) =>
    Promise.resolve({ ok: true, status: 201, json: () => Promise.resolve({ id: 'd-new', numeroDossier: 'DOS-2026-099' }) })
  );
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/api/dossiers/societes')) return jsonOk([{ id: 'soc-1', nom: 'CNAPS' }]);
    if (u.includes('/api/dossiers/gestionnaires')) return jsonOk([{ id: 'g1', nom: 'Ravao', service: 'ACCUEIL' }]);
    if (u.includes('/api/assures')) {
      return jsonOk({ assures: [{ id: 'a1', nom: 'Rakoto', prenom: 'Jean', nSS: 'SS-1', matricule: 'MAT-001', societeId: 'soc-1' }] });
    }
    if (u.includes('/api/prestataires')) {
      return jsonOk({ prestataires: [{ id: 'p1', nom: 'Clinique A', type: 'CLINIQUE', actif: true }] });
    }
    if (u === '/api/dossiers' && init?.method === 'POST') return postDossier(url, init);
    // calcul barème debouncé et routes inconnues : sans réponse utile
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, postDossier };
}

/** Trouve le select natif qui propose l'option valeur (les Labels n'ont pas d'id). */
function comboboxAvec(valeur: string): HTMLElement {
  const sel = screen.getAllByRole('combobox').find((s) => s.querySelector(`option[value="${valeur}"]`));
  if (!sel) throw new Error(`Select introuvable pour l'option ${valeur}`);
  return sel;
}

const REMPLIR_BASE = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByPlaceholderText('Nom complet'), 'Rakoto Jean');
  // Sélection de l'assuré : préremplit N° SS et société (matricule dérivé RD)
  await user.selectOptions(comboboxAvec('a1'), 'a1');
  await user.selectOptions(comboboxAvec('soc-1'), 'soc-1');
  await user.selectOptions(comboboxAvec('CONSULTATION_SIMPLE'), 'CONSULTATION_SIMPLE');
};

describe('Formulaire de réception TP — factures individuelles regroupées sous le numéro TP', () => {
  it('propose le tableau de factures et calcule le montant global = somme automatique', async () => {
    installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REGLEMENT_PRESTATAIRE" />);

    expect(await screen.findByText('Réception TP — Factures du prestataire')).toBeInTheDocument();

    await REMPLIR_BASE(user);
    await user.selectOptions(comboboxAvec('p1'), 'p1');
    await user.type(screen.getByPlaceholderText('Référence du dossier de tiers payant'), 'TP-2026-001');

    // Facture 1 : 150 000 Ar — le montant global suit automatiquement
    await user.type(screen.getByLabelText('Numéro de la facture 1'), 'FAC-001');
    await user.type(screen.getByLabelText('Montant de la facture 1'), '150000');
    expect(screen.getByTestId('total-factures')).toHaveTextContent(/150\s000\sAr/);

    // Facture 2 : 250 000 Ar — total 400 000 Ar (le montant global reste la somme)
    await user.click(screen.getByRole('button', { name: 'Ajouter une facture' }));
    await user.type(screen.getByLabelText('Numéro de la facture 2'), 'FAC-002');
    await user.type(screen.getByLabelText('Montant de la facture 2'), '250000');
    expect(screen.getByTestId('total-factures')).toHaveTextContent(/400\s000\sAr/);
    expect(screen.getByDisplayValue('400000')).toHaveAttribute('readonly');
  });

  it('envoie le numéro TP et les factures individuelles, avec le montant global = somme', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REGLEMENT_PRESTATAIRE" />);
    await screen.findByText('Réception TP — Factures du prestataire');

    await REMPLIR_BASE(user);
    await user.selectOptions(comboboxAvec('p1'), 'p1');
    await user.type(screen.getByPlaceholderText('Référence du dossier de tiers payant'), 'TP-2026-001');
    await user.type(screen.getByLabelText('Numéro de la facture 1'), 'FAC-001');
    await user.type(screen.getByLabelText('Montant de la facture 1'), '150000');
    await user.click(screen.getByRole('button', { name: 'Ajouter une facture' }));
    await user.type(screen.getByLabelText('Numéro de la facture 2'), 'FAC-002');
    await user.type(screen.getByLabelText('Montant de la facture 2'), '250000');

    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));
    await waitFor(() => expect(postDossier).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(postDossier.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.categorieDossier).toBe('REGLEMENT_PRESTATAIRE');
    expect(body.numeroTP).toBe('TP-2026-001');
    expect(body.montantReclame).toBe(400000);
    expect(body.factures).toEqual([
      { numeroFacture: 'FAC-001', montant: 150000 },
      { numeroFacture: 'FAC-002', montant: 250000 },
    ]);
  });

  it('refuse la soumission sans prestataire (contrôle du référentiel) sans appeler l\u2019API', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REGLEMENT_PRESTATAIRE" />);
    await screen.findByText('Réception TP — Factures du prestataire');

    await REMPLIR_BASE(user);
    await user.type(screen.getByLabelText('Numéro de la facture 1'), 'FAC-001');
    await user.type(screen.getByLabelText('Montant de la facture 1'), '150000');
    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));

    // Garde bloquante avant toute requête : le toast (sonner) n'est pas monté
    // dans ce test — on vérifie que le POST n'a pas été émis.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(postDossier).not.toHaveBeenCalled();
  });
});

describe('Formulaire de réception RD — remboursement direct de l\u2019assuré', () => {
  it('n\u2019affiche pas la section factures TP et demande le nombre de pièces déclarées', async () => {
    installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);

    expect(await screen.findByText('Nouveau dossier — Remboursement Assuré')).toBeInTheDocument();
    expect(screen.queryByText('Réception TP — Factures du prestataire')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Nombre de pièces justificatives déclarées')).toBeInTheDocument();
  });

  it('envoie le montant réclamé et le nombre de pièces déclarées, sans factures', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);
    await screen.findByText('Nouveau dossier — Remboursement Assuré');

    await REMPLIR_BASE(user);
    await user.type(screen.getByPlaceholderText('0.00'), '250000');
    await user.type(screen.getByLabelText('Nombre de pièces justificatives déclarées'), '3');
    // Le matricule patient est dérivé de l'assuré sélectionné (RD)
    expect(screen.getByText('MAT-001')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));
    await waitFor(() => expect(postDossier).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(postDossier.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.categorieDossier).toBe('REMBOURSEMENT_ASSURE');
    expect(body.montantReclame).toBe(250000);
    expect(body.nombrePiecesDeclare).toBe(3);
    expect(body.factures).toBeUndefined();
  });
});
