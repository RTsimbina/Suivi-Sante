/**
 * Tests du semoir partagé des données de démonstration (prisma/lib-seed-demo.ts)
 * — fonctions pures de la cartographie réception TP :
 *   - statutFacture : statut de traitement d'une facture selon l'avancement
 *     du dossier TP (règlement suivi facture par facture) ;
 *   - repartir : répartition d'un montant global en 1..N factures dont la
 *     SOMME = montant réclamé (règle de gestion du numéro TP, à 2 décimales).
 */
import { describe, it, expect } from 'vitest';
import { statutFacture, repartir } from './lib-seed-demo';

describe('statutFacture — statut de traitement d\u2019une facture TP', () => {
  it('marque REGLEE les factures des dossiers payés', () => {
    expect(statutFacture('PAYE')).toBe('REGLEE');
  });

  it('marque VALIDE les factures des dossiers validés / en comptabilité', () => {
    expect(statutFacture('VALIDE')).toBe('VALIDE');
    expect(statutFacture('EN_COMPTABILITE')).toBe('VALIDE');
    expect(statutFacture('EN_PAIEMENT')).toBe('VALIDE');
  });

  it('laisse EN_ATTENTE les factures des dossiers en analyse, reçus ou rejetés', () => {
    expect(statutFacture('EN_ANALYSE')).toBe('EN_ATTENTE');
    expect(statutFacture('RECU')).toBe('EN_ATTENTE');
    expect(statutFacture('REJETE')).toBe('EN_ATTENTE');
  });
});

describe('repartir — montant global du numéro TP = somme des factures', () => {
  it('répartit 500 000 Ar en 3 factures dont la somme est exacte', () => {
    const parts = repartir(500000, 3);
    expect(parts).toHaveLength(3);
    expect(parts.reduce((s, p) => s + p, 0)).toBe(500000);
  });

  it('garde une somme exacte avec des centimes non divisibles (30,21 Ar en 2)', () => {
    const parts = repartir(30.21, 2);
    expect(parts[0]).toBe(15.1); // les premières parts portent la base
    expect(parts[1]).toBe(15.11); // la dernière porte le reste de centimes
    expect(parts.reduce((s, p) => s + p, 0)).toBe(30.21);
  });

  it('répartit un montant impaire en 2 (150 000 Ar → 75 000 / 75 000)', () => {
    expect(repartir(150000, 2)).toEqual([75000, 75000]);
  });

  it('une seule facture = le montant global du dossier TP', () => {
    expect(repartir(80000, 1)).toEqual([80000]);
  });
});
