/**
 * P2 « Unifier le budget utilisé des contrats » — les tests portent DÉSORMAIS
 * sur l'implémentation réelle partagée (src/lib/budget-contrats.ts), utilisée
 * par les écritures transactionnelles, les lectures /api/contrats et le
 * courriel mensuel. Avant : ce fichier validait une COPIE locale de
 * l'algorithme, pendant que quatre implémentations divergentes coexistaient.
 *
 * Règle unique (BIZ-6) : un appel ANNULE ne consomme pas le budget.
 */

import { describe, it, expect } from 'vitest';
import { calculerBudgetContrat } from '@/lib/budget-contrats';

describe('calculerBudgetContrat — source de vérité unique du budget', () => {
  it('retourne 0 pour un contrat sans appels de fonds', () => {
    const result = calculerBudgetContrat(100_000_000, []);
    expect(result.utilise.toNumber()).toBe(0);
    expect(result.solde.toNumber()).toBe(100_000_000);
    expect(result.taux).toBe(0);
  });

  it('calcule correctement avec plusieurs appels', () => {
    const result = calculerBudgetContrat(90_217_864.65, [
      { montant: 15_000_000, statut: 'EN_ATTENTE' },
      { montant: 25_000_000, statut: 'REGLE' },
      { montant: 10_000_000, statut: 'EN_ATTENTE' },
    ]);
    expect(result.utilise.toNumber()).toBe(50_000_000);
    expect(result.solde.toNumber()).toBeCloseTo(40_217_864.65, 1);
    expect(result.taux).toBe(55); // Math.round(50M / 90.2M * 100)
  });

  it('EXCLUT les appels ANNULE (règle BIZ-6 : un appel annulé ne consomme pas)', () => {
    const result = calculerBudgetContrat(1_000_000, [
      { montant: 200_000, statut: 'EN_ATTENTE' },
      { montant: 300_000, statut: 'REGLE' },
      { montant: 100_000, statut: 'ANNULE' },
    ]);
    expect(result.utilise.toNumber()).toBe(500_000);
  });

  it('ne produit jamais NaN — montant undefined dans un appel', () => {
    const result = calculerBudgetContrat(100_000_000, [
      { montant: undefined as unknown as number, statut: 'EN_ATTENTE' },
    ]);
    expect(result.utilise.toNumber()).toBe(0);
    expect(result.solde.toNumber()).toBe(100_000_000);
    expect(isNaN(result.taux)).toBe(false);
  });

  it('ne produit jamais NaN — montant null dans un appel', () => {
    const result = calculerBudgetContrat(100_000_000, [
      { montant: null as unknown as number, statut: 'EN_ATTENTE' },
    ]);
    expect(result.utilise.toNumber()).toBe(0);
    expect(isNaN(result.solde.toNumber())).toBe(false);
  });

  it('ne produit jamais NaN — budgetAnnuel à 0', () => {
    const result = calculerBudgetContrat(0, [{ montant: 50_000, statut: 'REGLE' }]);
    expect(result.taux).toBe(0); // division par zéro protégée
    expect(result.utilise.toNumber()).toBe(50_000);
  });

  it('ne produit jamais NaN — budgetAnnuel undefined', () => {
    const result = calculerBudgetContrat(undefined as unknown as number, [
      { montant: 50_000, statut: 'REGLE' },
    ]);
    expect(result.budget.toNumber()).toBe(0);
    expect(isNaN(result.taux)).toBe(false);
  });

  it('détecte un dépassement budget (solde négatif, jamais masqué)', () => {
    const result = calculerBudgetContrat(100_000, [{ montant: 150_000, statut: 'EN_ATTENTE' }]);
    expect(result.solde.toNumber()).toBe(-50_000);
    expect(result.taux).toBe(150);
  });

  it('arithmétique Decimal exacte sur les montants flottants', () => {
    const result = calculerBudgetContrat(414_740_221.80, [
      { montant: 123_456.78, statut: 'REGLE' },
      { montant: 987_654.32, statut: 'EN_ATTENTE' },
    ]);
    expect(result.utilise.toNumber()).toBeCloseTo(1_111_111.10, 1);
    expect(isNaN(result.solde.toNumber())).toBe(false);
    expect(isNaN(result.taux)).toBe(false);
  });
});
