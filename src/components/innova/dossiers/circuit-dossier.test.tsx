// @vitest-environment jsdom
/**
 * Tests du circuit visuel du dossier — progression dans le circuit cible
 * (cartographie fonctionnelle §1/§5) : étapes ordonnées, étape courante
 * marquée, branche terminale « Rejeté ».
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import CircuitDossier from './circuit-dossier';

/** Les 6 étapes ordonnées du circuit (source de vérité lib/statuts.ts). */
const ETAPES = ['Reçu', 'En analyse', 'Validé', 'En comptabilité', 'En paiement', 'Payé'];

function etapeCourante() {
  return screen.queryByRole('list', { name: 'Circuit de traitement du dossier' })
    ?.querySelector('[aria-current="step"]');
}

describe('CircuitDossier — repère du circuit cible', () => {
  it('affiche les 6 étapes du circuit dans l\'ordre, l\'étape courante marquée', () => {
    render(<CircuitDossier statut="EN_ANALYSE" />);
    ETAPES.forEach((libelle) => {
      expect(screen.getByText(libelle)).toBeInTheDocument();
    });
    const courante = etapeCourante();
    expect(courante).not.toBeNull();
    expect(courante).toHaveTextContent('En analyse');
  });

  it('n\'affiche pas d\'étape courante quand le dossier est rejeté, mais la branche « Rejeté »', () => {
    render(<CircuitDossier statut="REJETE" />);
    expect(etapeCourante()).toBeNull();
    expect(screen.getByText('Rejeté')).toBeInTheDocument();
  });

  it('marque la dernière étape courante pour un dossier payé (branche « Rejeté » absente)', () => {
    render(<CircuitDossier statut="PAYE" />);
    expect(etapeCourante()).toHaveTextContent('Payé');
    expect(screen.queryByText('Rejeté')).not.toBeInTheDocument();
  });
});

describe('CircuitDossier — pastille DIC en attente (cartographie, cas particulier DIC)', () => {
  it('affiche la pastille ambre avec le nombre de DIC en attente', () => {
    render(<CircuitDossier statut="EN_ANALYSE" dicEnAttente={2} />);
    expect(screen.getByText('DIC en attente (2)')).toBeInTheDocument();
  });

  it('n\'affiche pas de pastille quand aucune DIC n\'attend (0 ou absent)', () => {
    const { unmount } = render(<CircuitDossier statut="EN_ANALYSE" dicEnAttente={0} />);
    expect(screen.queryByText(/DIC en attente/)).not.toBeInTheDocument();
    unmount();
    render(<CircuitDossier statut="VALIDE" />);
    expect(screen.queryByText(/DIC en attente/)).not.toBeInTheDocument();
  });
});
