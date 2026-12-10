// @vitest-environment jsdom
/**
 * Tests de l'en-tête du détail dossier — nouveaux repères « cartographie » :
 * badge catégorie TP/RD (CATEGORIES_DOSSIER), circuit visuel et sélecteur de
 * statut limité aux transitions autorisées par la matrice du circuit cible.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from '@/components/ui/dialog';
import DossierHeader from './dossier-header';
import type { DossierDetail } from './types';

// Radix Select en jsdom : les APIs de capture de pointeur n'existent pas.
beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
});

/** Dossier minimal valide pour l'en-tête. */
function dossierMinimal(surcharges: Partial<DossierDetail> = {}): DossierDetail {
  return {
    id: 'd1',
    numeroDossier: 'DOS-2026-001',
    dateReception: '2026-12-01T00:00:00.000Z',
    beneficiaire: 'Rakoto Jean',
    assure: null,
    nSS: null,
    typeDossier: 'HOSPITALISATION',
    statut: 'RECU',
    categorieDossier: null,
    source: 'MANUEL',
    prestataire: null,
    dateSoins: null,
    moyenPaiement: null,
    observations: null,
    montantReclame: 100000,
    montantValide: null,
    ticketModerateur: null,
    partPatient: null,
    partEntreprise: null,
    motifRejet: null,
    dateTraitementTechnique: null,
    dateReceptionDecompte: null,
    datePaiement: null,
    referencePaiement: null,
    montantPaye: null,
    historiqueParsed: [],
    societe: { id: 's1', nom: 'CNAPS' },
    gestionnaireAccueil: null,
    gestionnaireTechnique: null,
    gestionnaireCompta: null,
    createur: null,
    commentaires: [],
    justificatifs: [],
    ...surcharges,
  };
}

function rendreHeader(dossier: DossierDetail) {
  return render(
    <Dialog open>
      <DossierHeader
        dossier={dossier}
        nbAlertesIa={0}
        ongletActif="info"
        onOngletChange={() => {}}
        onStatutChange={() => {}}
      />
    </Dialog>,
  );
}

describe('DossierHeader — badge catégorie TP/RD', () => {
  it('affiche la catégorie « Règlement Prestataire (TP) » pour un dossier tiers payant', () => {
    rendreHeader(dossierMinimal({ categorieDossier: 'REGLEMENT_PRESTATAIRE' }));
    expect(screen.getByText('Règlement Prestataire (TP)')).toBeInTheDocument();
  });

  it('affiche la catégorie « Remboursement Assuré (RD) » pour un remboursement direct', () => {
    rendreHeader(dossierMinimal({ categorieDossier: 'REMBOURSEMENT_ASSURE' }));
    expect(screen.getByText('Remboursement Assuré (RD)')).toBeInTheDocument();
  });

  it('n\'affiche pas de badge catégorie quand le dossier n\'en a pas (imports anciens)', () => {
    rendreHeader(dossierMinimal({ categorieDossier: null }));
    expect(screen.queryByText(/Règlement Prestataire \(TP\)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Remboursement Assuré \(RD\)/)).not.toBeInTheDocument();
  });
});

describe('DossierHeader — sélecteur de statut aligné sur le circuit', () => {
  it('depuis RECU, propose seulement : statut actuel, En analyse, Rejeté', async () => {
    const user = userEvent.setup();
    rendreHeader(dossierMinimal({ statut: 'RECU' }));
    await user.click(screen.getByRole('combobox', { name: 'Changer le statut du dossier' }));
    expect(await screen.findByRole('option', { name: 'Reçu (actuel)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'En analyse' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Rejeté' })).toBeInTheDocument();
    // Transitions du circuit non accessibles depuis RECU
    expect(screen.queryByRole('option', { name: 'Validé' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Payé' })).not.toBeInTheDocument();
  });

  it('depuis PAYE (statut terminal), ne propose plus aucune transition', async () => {
    const user = userEvent.setup();
    rendreHeader(dossierMinimal({ statut: 'PAYE' }));
    await user.click(screen.getByRole('combobox', { name: 'Changer le statut du dossier' }));
    expect(await screen.findByRole('option', { name: 'Payé (actuel)' })).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });
});

describe('DossierHeader — circuit visuel intégré', () => {
  it('affiche le repère du circuit avec l\'étape courante du dossier', () => {
    rendreHeader(dossierMinimal({ statut: 'EN_COMPTABILITE' }));
    const circuit = screen.getByRole('list', { name: 'Circuit de traitement du dossier' });
    expect(circuit.querySelector('[aria-current="step"]')).toHaveTextContent('En comptabilité');
  });

  it('signale les DIC en attente dans le circuit (dossier pas prêt au paiement)', () => {
    rendreHeader(dossierMinimal({ statut: 'EN_ANALYSE', dicEnAttente: 2 }));
    expect(screen.getByText('DIC en attente (2)')).toBeInTheDocument();
  });

  it('n\'affiche aucune pastille DIC quand le compteur vaut 0', () => {
    rendreHeader(dossierMinimal({ statut: 'EN_ANALYSE', dicEnAttente: 0 }));
    expect(screen.queryByText(/DIC en attente/)).not.toBeInTheDocument();
  });
});
