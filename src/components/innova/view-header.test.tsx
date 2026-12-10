// @vitest-environment jsdom
/**
 * Test du composant partagé ViewHeader — en-tête de vue (titre + descriptif)
 * homogénéisant l'entrée de chaque module (prise en main).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ViewHeader from './view-header';

describe('ViewHeader — en-tête de vue partagé', () => {
  it('rend le titre en h2 et le descriptif métier', () => {
    render(
      <ViewHeader
        titre="Table des Dossiers"
        description="Tous les dossiers du circuit."
      />,
    );
    const titre = screen.getByRole('heading', { level: 2, name: 'Table des Dossiers' });
    expect(titre).toBeInTheDocument();
    expect(screen.getByText('Tous les dossiers du circuit.')).toBeInTheDocument();
  });
});
