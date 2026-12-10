// @vitest-environment jsdom
/**
 * Tests du détail dossier — cartographie réception TP/RD :
 *   - FacturesDossier : factures individuelles d'un numéro TP (total = somme,
 *     statut de traitement affiché facture par facture) ;
 *   - JustificatifsTab : concordance des pièces déclarées / enregistrées (RD).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import FacturesDossier from './factures-dossier';
import JustificatifsTab from './justificatifs-tab';
import type { FactureDossierDetail, JustificatifDossier } from './types';

beforeAll(() => {
  // Stubs jsdom requis par Radix (Select de l'onglet justificatifs)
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

/** Exemple de la spécification : TP-2026-001 → 3 factures, total 500 000 Ar. */
const facturesTp: FactureDossierDetail[] = [
  { id: 'f1', numeroFacture: 'FAC-001', montant: '150000', statut: 'REGLEE', createdAt: '2026-12-08T00:00:00Z' },
  { id: 'f2', numeroFacture: 'FAC-002', montant: '250000', statut: 'VALIDE', createdAt: '2026-12-08T00:00:01Z' },
  { id: 'f3', numeroFacture: 'FAC-003', montant: '100000', statut: 'EN_ATTENTE', createdAt: '2026-12-08T00:00:02Z' },
];

describe('FacturesDossier — factures individuelles regroupées sous le numéro TP', () => {
  it('affiche chaque facture avec son numéro, son montant et son statut de traitement', () => {
    render(<FacturesDossier factures={facturesTp} />);
    expect(screen.getByText('Factures individuelles (3)')).toBeInTheDocument();
    expect(screen.getByText('FAC-001')).toBeInTheDocument();
    expect(screen.getByText('FAC-003')).toBeInTheDocument();
    expect(screen.getByText('Réglée')).toBeInTheDocument();
    expect(screen.getByText('Validée')).toBeInTheDocument();
    expect(screen.getByText('En attente')).toBeInTheDocument();
  });

  it('affiche le total du numéro TP = somme des factures (500 000 Ar)', () => {
    render(<FacturesDossier factures={facturesTp} />);
    expect(screen.getByText(/Total du numéro TP/)).toBeInTheDocument();
    expect(screen.getByText(/500\s000\sAr/)).toBeInTheDocument();
  });

  it('ne rend rien sans factures (imports EXCEL sans détail individuel)', () => {
    const { container } = render(<FacturesDossier factures={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('JustificatifsTab — concordance des pièces déclarées (cartographie RD)', () => {
  const pieces: JustificatifDossier[] = [
    { id: 'j1', type: 'FACTURE', nomFichier: 'fac-001.pdf', createdAt: '2026-12-08T00:00:00Z', tailleKo: 120 },
    { id: 'j2', type: 'ORDONNANCE', nomFichier: 'ordonnance.pdf', createdAt: '2026-12-08T00:01:00Z', tailleKo: 80 },
    { id: 'j3', type: 'AUTRE', nomFichier: 'recu.jpg', createdAt: '2026-12-08T00:02:00Z', tailleKo: 30 },
  ];

  function rendre(justificatifs: JustificatifDossier[], declarees: number | null) {
    return render(
      <JustificatifsTab
        justificatifs={justificatifs}
        uploadFile={null}
        uploadType="FACTURE"
        onTypeChange={() => {}}
        onSelectFichier={() => {}}
        uploading={false}
        onEnvoyer={() => {}}
        nombrePiecesDeclare={declarees}
      />
    );
  }

  it('confirme la concordance quand toutes les pièces déclarées sont enregistrées', () => {
    rendre(pieces, 3);
    const bandeau = screen.getByTestId('concordance-pieces');
    expect(bandeau).toHaveTextContent(/3.*enregistrée\(s\) pour 3 déclarée\(s\)/);
    expect(bandeau).toHaveTextContent('concordance vérifiée');
  });

  it('signale l\u2019écart quand des pièces déclarées manquent (présence, lisibilité, conformité)', () => {
    rendre(pieces.slice(0, 1), 3);
    const bandeau = screen.getByTestId('concordance-pieces');
    expect(bandeau).toHaveTextContent(/1.*enregistrée\(s\) pour 3 déclarée\(s\)/);
    expect(bandeau).toHaveTextContent('écart à vérifier');
  });

  it('n\u2019affiche pas le bandeau sans nombre déclaré (flux TP, données antérieures)', () => {
    rendre(pieces, null);
    expect(screen.queryByTestId('concordance-pieces')).not.toBeInTheDocument();
  });
});
