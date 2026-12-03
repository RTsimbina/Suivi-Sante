/**
 * historique-dossier.ts — Typage Zod de l'historique des dossiers (P3 dette
 * technique du cahier des charges : « champ texte {date, statut, commentaire,
 * auteur} sans interrogabilité SQL ni contrainte de structure »).
 *
 * CONCEPTION :
 *   - GARDE STRICTE À L'ÉCRITURE des nouvelles entrées :
 *     validerEntreeHistorique() (Zod .strict()) refuse tout champ inconnu —
 *     plus aucune donnée de structure inconnue ne peut entrer ;
 *   - TOLÉRANCE SUR LE VÉNÉRABLE : les historiques écrits avant ce typage
 *     peuvent être atypiques — parserHistorique() et serialiserHistorique()
 *     préservent ces entrées sans perte (un PATCH qui réécrit l'historique
 *     d'un dossier ancien ne doit JAMAIS effacer ses entrées vénérables) ;
 *   - les trois writers déviants (imports) sont alignés sur la forme
 *     canonique {date, statut, commentaire, auteur?} ;
 *   - la refonte facturation (table dédiée, interrogable en SQL) reste
 *     l'évolution de fond — ce typage borne la dette d'ici là.
 */

import { z } from 'zod';

/**
 * Entrée canonique d'historique — STRICTE : tout champ non déclaré est refusé.
 * `statutPrecedent` et `userId` sont les champs du writer de transition (changement
 * de statut) ; `auteur` le champ générique des imports.
 */
export const entreeHistoriqueSchema = z
  .object({
    /** Date ISO 8601 de l'événement. */
    date: z.string().min(1),
    /** Statut du dossier au moment de l'entrée (RECU, EN_ANALYSE, …). */
    statut: z.string().min(1),
    commentaire: z.string(),
    /** Auteur de l'action, si renseigné. */
    auteur: z.string().optional(),
    /** Statut précédent (writer de transition — PATCH dossiers/[id]). */
    statutPrecedent: z.string().optional(),
    /** Identifiant de l'auteur interne (writer de transition). */
    userId: z.string().optional(),
  })
  .strict();

export type EntreeHistorique = z.infer<typeof entreeHistoriqueSchema>;

/** Erreur de validation d'une entrée d'historique (structure non conformante). */
export class HistoriqueInvalideError extends Error {
  constructor(public readonly problemes: string[]) {
    super(`Historique de dossier invalide : ${problemes.join(' ; ')}`);
    this.name = 'HistoriqueInvalideError';
  }
}

/**
 * GARDE Zod à l'écriture : valide UNE nouvelle entrée et retourne sa valeur
 * typée. Lève HistoriqueInvalideError si la structure n'est pas conforme
 * (champ manquant, type inattendu, champ inconnu).
 */
export function validerEntreeHistorique(entree: unknown): EntreeHistorique {
  const resultat = entreeHistoriqueSchema.safeParse(entree);
  if (!resultat.success) {
    throw new HistoriqueInvalideError(
      resultat.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`),
    );
  }
  return resultat.data;
}

/**
 * Parse tolérant d'un historique stocké : absent/corrompu → [], tableau
 * atypique → préservé tel quel (lecture seule ; les entrées vénérables ne
 * sont jamais écartées de l'affichage ni du re-merge).
 */
export function parserHistorique(json: string | null | undefined): unknown[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Sérialise l'historique complet (entrées vénérables tolérées, nouvelles
 * entrées déjà validées par validerEntreeHistorique). Refuse uniquement ce
 * qui ne peut pas être du JSON structuré (non-tableau, élément non-objet) :
 * la garde de STRUCTURE des nouvelles entrées est faite par la validation
 * Zod, pas ici.
 */
export function serialiserHistorique(entrees: unknown[]): string {
  if (!Array.isArray(entrees)) {
    throw new HistoriqueInvalideError(['(racine) : un tableau est attendu']);
  }
  for (const entree of entrees) {
    if (typeof entree !== 'object' || entree === null || Array.isArray(entree)) {
      throw new HistoriqueInvalideError(['(élément) : un objet est attendu']);
    }
  }
  return JSON.stringify(entrees);
}
