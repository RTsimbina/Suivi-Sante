// @vitest-environment jsdom
/**
 * Tests du formulaire de réception — deux formulaires distincts TP/RD
 * (cartographie des informations saisies à la réception).
 *
 * TP (Tiers payant / Règlement prestataire) : référence principale = numéro
 * TP (obligatoire), bénéficiaire du paiement DÉRIVÉ du prestataire sélectionné
 * (lecture seule) ; le numéro TP regroupe 1..N factures individuelles — chaque
 * facture garde son numéro et son montant ; le montant global du dossier est
 * la SOMME automatique, envoyée au serveur avec le tableau des factures.
 *
 * RD (Remboursement assuré) : référence principale = numéro de demande
 * (obligatoire) sous lequel les pièces sont regroupées ; montant réclamé saisi
 * et nombre de pièces justificatives déclarées — pas de section factures TP.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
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

/** Garde bloquante : le toast (sonner) n'est pas monté dans ces tests — on
    vérifie qu'aucune requête de création n'a été émise. */
async function attendreSansPost(postDossier: ReturnType<typeof vi.fn>) {
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(postDossier).not.toHaveBeenCalled();
}

// ─── TP ────────────────────────────────────────────────────────────────────
// Cartographie TP : le bénéficiaire du règlement est DÉRIVÉ du prestataire
// (champ en lecture seule) — il n'est jamais recopié à la main.
const REMPLIR_TP = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.selectOptions(comboboxAvec('soc-1'), 'soc-1');
  await user.selectOptions(comboboxAvec('CONSULTATION_SIMPLE'), 'CONSULTATION_SIMPLE');
};

// ─── RD ────────────────────────────────────────────────────────────────────
// Cartographie RD : le bénéficiaire des soins (patient) reste saisi librement
// (possiblement rattaché à un autre assuré que le souscripteur).
const REMPLIR_RD = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByPlaceholderText('Nom complet'), 'Rakoto Jean');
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
    // Cartographie TP : le justificatif attendu est la facture du prestataire.
    expect(await screen.findByText('Justificatif — Facture du prestataire')).toBeInTheDocument();
    // Miroir de la spécification : titre « Formulaire de réception – TP »,
    // objectif et contrôles affichés sous les champs.
    expect(await screen.findByText('Formulaire de réception – TP (Tiers payant / Règlement prestataire)')).toBeInTheDocument();
    expect(screen.getByText(/Objectif : enregistrer les factures transmises par un prestataire/)).toBeInTheDocument();
    expect(screen.getByText(/Vérifier l\u2019existence du numéro TP/)).toBeInTheDocument();
    expect(screen.getByText(/Vérifier l\u2019unicité de la facture pour le prestataire concerné/)).toBeInTheDocument();

    await REMPLIR_TP(user);
    await user.selectOptions(comboboxAvec('p1'), 'p1');
    // Bénéficiaire du paiement dérivé du prestataire (lecture seule).
    const beneficiaire = screen.getByPlaceholderText('Nom complet') as HTMLInputElement;
    expect(beneficiaire.value).toBe('Clinique A');
    expect(beneficiaire.readOnly).toBe(true);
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

  it('envoie le numéro TP, les factures individuelles et le bénéficiaire dérivé du prestataire', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REGLEMENT_PRESTATAIRE" />);
    await screen.findByText('Réception TP — Factures du prestataire');

    await REMPLIR_TP(user);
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
    // Bénéficiaire du paiement = prestataire (dérivé de la sélection).
    expect(body.beneficiaire).toBe('Clinique A');
    expect(body.montantReclame).toBe(400000);
    expect(body.factures).toEqual([
      { numeroFacture: 'FAC-001', montant: 150000 },
      { numeroFacture: 'FAC-002', montant: 250000 },
    ]);
    // Le numéro de demande est propre au flux RD — jamais envoyé en TP.
    expect(body.numeroDemande).toBeUndefined();
  });

  it('refuse la soumission sans numéro TP (référence principale) sans appeler l\u2019API', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REGLEMENT_PRESTATAIRE" />);
    await screen.findByText('Réception TP — Factures du prestataire');

    await REMPLIR_TP(user);
    await user.selectOptions(comboboxAvec('p1'), 'p1');
    await user.type(screen.getByLabelText('Numéro de la facture 1'), 'FAC-001');
    await user.type(screen.getByLabelText('Montant de la facture 1'), '150000');
    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));

    await attendreSansPost(postDossier);
  });

  it('refuse la soumission sans prestataire (contrôle du référentiel) sans appeler l\u2019API', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REGLEMENT_PRESTATAIRE" />);
    await screen.findByText('Réception TP — Factures du prestataire');

    await REMPLIR_TP(user);
    await user.type(screen.getByLabelText('Numéro de la facture 1'), 'FAC-001');
    await user.type(screen.getByLabelText('Montant de la facture 1'), '150000');
    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));

    // Sans prestataire, le bénéficiaire du règlement ne peut pas être dérivé :
    // la garde bloque avant toute requête.
    await attendreSansPost(postDossier);
  });
});

describe('Formulaire de réception RD — remboursement direct de l\u2019assuré', () => {
  it('n\u2019affiche pas la section factures TP et demande le numéro de demande + nombre de pièces', async () => {
    installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);

    expect(await screen.findByText('Formulaire de réception – RD (Remboursement direct / Remboursement assuré)')).toBeInTheDocument();
    // Miroir de la spécification : objectif et contrôles affichés.
    expect(screen.getByText(/Objectif : enregistrer la demande de remboursement/)).toBeInTheDocument();
    expect(screen.getByText(/Vérifier l\u2019unicité du numéro/)).toBeInTheDocument();
    expect(screen.getByText(/Structure de gestion recommandée : une demande RD peut comporter plusieurs pièces/)).toBeInTheDocument();
    expect(screen.queryByText('Réception TP — Factures du prestataire')).not.toBeInTheDocument();
    // Cartographie RD : référence principale + pièces déclarées.
    expect(screen.getByLabelText('Numéro de demande déclaré par l\'assuré')).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre de pièces justificatives déclarées')).toBeInTheDocument();
    // Cartographie RD : titre des justificatifs adapté au flux.
    expect(screen.getByText('Pièces justificatives de remboursement')).toBeInTheDocument();
    expect(screen.queryByText('Justificatif — Facture du prestataire')).not.toBeInTheDocument();
  });

  it('envoie le numéro de demande, le montant réclamé et le nombre de pièces déclarées, sans factures', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);
    await screen.findByText('Formulaire de réception – RD (Remboursement direct / Remboursement assuré)');

    await REMPLIR_RD(user);
    await user.type(screen.getByLabelText('Numéro de demande déclaré par l\'assuré'), 'RD-2026-001');
    await user.type(screen.getByPlaceholderText('0.00'), '250000');
    await user.type(screen.getByLabelText('Nombre de pièces justificatives déclarées'), '3');
    // Le matricule patient est dérivé de l'assuré sélectionné (RD)
    expect(screen.getByText('MAT-001')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));
    await waitFor(() => expect(postDossier).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(postDossier.mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.categorieDossier).toBe('REMBOURSEMENT_ASSURE');
    // Référence principale du flux RD : le numéro de demande est envoyé.
    expect(body.numeroDemande).toBe('RD-2026-001');
    // Le bénéficiaire des soins (patient) reste la saisie libre.
    expect(body.beneficiaire).toBe('Rakoto Jean');
    expect(body.montantReclame).toBe(250000);
    expect(body.nombrePiecesDeclare).toBe(3);
    expect(body.factures).toBeUndefined();
    expect(body.numeroTP).toBeUndefined();
  });

  it('refuse la soumission sans numéro de demande (référence principale) sans appeler l\u2019API', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);
    await screen.findByText('Formulaire de réception – RD (Remboursement direct / Remboursement assuré)');

    await REMPLIR_RD(user);
    await user.type(screen.getByPlaceholderText('0.00'), '250000');
    await user.type(screen.getByLabelText('Nombre de pièces justificatives déclarées'), '3');
    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));

    await attendreSansPost(postDossier);
  });

  it('affiche le champ Date de demande borné à aujourd\u2019hui (validité de la date)', async () => {
    installerFetch();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);
    await screen.findByText('Formulaire de réception – RD (Remboursement direct / Remboursement assuré)');

    const champ = screen.getByLabelText('Date de dépôt de la demande de remboursement') as HTMLInputElement;
    expect(champ).toBeInTheDocument();
    expect(champ.type).toBe('date');
    // Cartographie RD : la date de demande est préremplie au jour courant et
    // le sélecteur borne la saisie — pas de date future.
    expect(champ.value).toBe(new Date().toISOString().split('T')[0]);
    expect(champ.max).toBe(new Date().toISOString().split('T')[0]);
  });

  it('refuse la soumission avec une date de demande dans le futur sans appeler l\u2019API', async () => {
    const { postDossier } = installerFetch();
    const user = userEvent.setup();
    render(<DossierForm defaultCategorie="REMBOURSEMENT_ASSURE" />);
    await screen.findByText('Formulaire de réception – RD (Remboursement direct / Remboursement assuré)');

    await REMPLIR_RD(user);
    await user.type(screen.getByLabelText('Numéro de demande déclaré par l\'assuré'), 'RD-2026-001');
    await user.type(screen.getByPlaceholderText('0.00'), '250000');
    // Erreur de saisie typique : date de demande dans le futur (garde du
    // hook, en doublon du contrôle serveur).
    const futur = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().split('T')[0];
    fireEvent.change(screen.getByLabelText('Date de dépôt de la demande de remboursement'), {
      target: { value: futur },
    });
    await user.click(screen.getByRole('button', { name: /Enregistrer le dossier/ }));

    await attendreSansPost(postDossier);
  });
});
