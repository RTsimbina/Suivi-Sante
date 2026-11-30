/**
 * budget-contrats.ts — Source de vérité unique du budget utilisé (P2 du
 * cahier des charges : « Unifier le budget utilisé des contrats »).
 *
 * PROBLÈME corrigé : quatre implémentations divergentes coexistaient —
 *   1. écritures transactionnelles (incrément/diff, ANNULE exclu) ;
 *   2. lectures /api/contrats (reduce inline, ANNULE inclus) ;
 *   3. seed d'installation (SUM SQL, ANNULE inclus) ;
 *   4. courriel mensuel (sommer flatMap, ANNULE inclus) —
 * le solde affiché pouvait différer du solde contrôlé par le plafond.
 *
 * RÈGLE métier unique (BIZ-6, déjà appliquée aux écritures) : un appel de
 * fonds ANNULE ne consomme PAS le budget (le passage à ANNULE décrémente, la
 * réactivation ré-incrémente). C'est elle qui fait désormais autorité partout.
 *
 * CONCEPTION (critères d'acceptation du cahier des charges) :
 *   - SOURCE DE VÉRITÉ = recalcul SQL depuis AppelDeFonds ;
 *   - le champ Contrat.budgetUtilise est conservé comme CACHE, réécrit
 *     depuis la vérité DANS LA MÊME TRANSACTION que chaque écriture ;
 *   - lectures, courriel mensuel et écritures partagent les mêmes fonctions
 *     (calcul pur en mémoire, agrégat SQL en transaction) — plus aucun
 *     moteur parallèle.
 */

import { Prisma } from '@prisma/client';
import { versDecimal, sommer, Decimal, type ValeurMontant } from '@/lib/money';

/** Clause de statut : seuls les appels NON annulés consomment le budget. */
export const APPELS_CONSOMMANTS_WHERE = { statut: { not: 'ANNULE' } } as const;

/** Indique si un appel participe à la consommation du budget. */
export function appelConsommant(statut: string): boolean {
  return statut !== 'ANNULE';
}

/** Budget d'un contrat enrichi (tous les montants en Decimal exact). */
export interface BudgetContrat {
  budget: Decimal;
  utilise: Decimal;
  solde: Decimal;
  /** Pourcentage d'utilisation, arrondi à l'unité (0 si budget nul). */
  taux: number;
}

/**
 * Calcul pur : budget utilisé depuis la liste des appels d'un contrat.
 * Source de vérité : les appels NON annulés. Ne produit jamais NaN
 * (montants absents → 0, budget nul → taux 0). Le solde peut être négatif
 * (dépassement volontairement visible, jamais masqué).
 */
export function calculerBudgetContrat(
  budgetAnnuel: ValeurMontant,
  appels: ReadonlyArray<{ montant: ValeurMontant; statut?: string | null }>,
): BudgetContrat {
  const budget = versDecimal(budgetAnnuel) ?? new Decimal(0);
  const utilise = sommer(
    appels.filter((a) => appelConsommant(a.statut ?? '')).map((a) => a.montant),
  );
  const solde = budget.minus(utilise);
  const taux = budget.greaterThan(0) ? Math.round(utilise.div(budget).mul(100).toNumber()) : 0;
  return { budget, utilise, solde, taux };
}

/**
 * Recalcule la consommation RÉELLE d'un contrat depuis la base (agrégat SQL),
 * à l'intérieur d'une transaction. `saufId` exclut un appel donné (contrôle
 * de plafond « après modification de CET appel »).
 */
export async function sommeAppelsConsommes(
  tx: Prisma.TransactionClient,
  contratId: string,
  saufId?: string,
): Promise<Decimal> {
  const agg = await tx.appelDeFonds.aggregate({
    where: { contratId, ...APPELS_CONSOMMANTS_WHERE, ...(saufId ? { id: { not: saufId } } : {}) },
    _sum: { montant: true },
  });
  return versDecimal(agg._sum.montant) ?? new Decimal(0);
}

/**
 * Réécrit le champ cache Contrat.budgetUtilise depuis la VÉRITÉ (agrégat
 * recalculé), à l'intérieur de la même transaction que l'écriture : le cache
 * ne peut plus diverger, même en cas d'incident entre deux opérations.
 * Retourne la valeur recalculée.
 */
export async function synchroniserBudgetContrat(
  tx: Prisma.TransactionClient,
  contratId: string,
): Promise<Decimal> {
  const utilise = await sommeAppelsConsommes(tx, contratId);
  await tx.contrat.update({
    where: { id: contratId },
    data: { budgetUtilise: utilise.toString() },
  });
  return utilise;
}
