/**
 * nss-pure.ts — Politique de masquage du NSS (fonctions PURES, importables
 * côté client comme côté serveur).
 *
 * PRINCIPE (P2-03) : le NSS complet n'est jamais transmis aux rôles EXTERNES
 * (portails) ni aux utilisateurs non habilités. Le masquage est appliqué
 * CÔTÉ BACKEND, avant sérialisation de la réponse — le masquage visuel React
 * n'est jamais suffisant. Les exports (CSV/PDF) consomment les mêmes
 * fonctions : ils héritent de la politique sans code distinct.
 *
 * RÔLES (cf. src/lib/data-isolation.ts) :
 *   - Rôles internes (ADMINISTRATEUR, ACCUEIL, TECHNIQUE, COMPTABILITE, SANTE)
 *     → personnel habilité : NSS complet selon les permissions métier déjà
 *     validées (API_PERMISSIONS). Être administrateur ne suffit PAS à
 *     contourner le masquage des routes externes : /api/portail-client masque
 *     systématiquement, quel que soit le rôle.
 *   - Rôles externes (PORTAIL_CLIENT, CONTACT_ENTREPRISE, PRESTATAIRE)
 *     → NSS masqué : seuls les 4 derniers caractères restent lisibles
 *     (ex. 123456789012 → ••••••••9012), l'assuré reste identifiable par
 *     nom/prénom/matricule.
 *
 * IMPORTANT (budget fonctions Vercel) : ce module ne doit importer AUCUN code
 * serveur (db, audit-log…). Il est dans le graphe des composants client — la
 * journalisation serveur vit dans nss.ts (journaillerConsultationNss).
 */

import { INTERNAL_ROLES } from './referentiels';

/**
 * Rôles EXTERNES pour la politique NSS : jamais de NSS complet.
 * NB : PRESTATAIRE a un périmètre distinct dans data-isolation.ts (conventionne
 * avec plusieurs sociétés) mais reste un rôle externe au sens confidentialité —
 * le NSS complet lui est masqué comme aux autres portails.
 */
const ROLES_EXTERNES_NSS = ['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'PRESTATAIRE'] as const;

/** Masque un NSS pour AFFICHAGE : seuls les 4 derniers caractères restent lisibles. */
export function masquerNss(nss: string | null | undefined): string {
  const brut = (nss || '').trim();
  if (!brut) return '—';
  if (brut.length <= 4) return '•'.repeat(brut.length);
  return `${'•'.repeat(brut.length - 4)}${brut.slice(-4)}`;
}

/**
 * Politique FAIL-CLOSED : seuls les rôles INTERNES habilités (liste blanche
 * INTERNAL_ROLES — ADMINISTRATEUR, ACCUEIL, TECHNIQUE, COMPTABILITE, SANTE)
 * voient le NSS complet. Tout autre rôle (externes, PRESTATAIRE, rôle
 * inconnu, rôle absent) reçoit le NSS masqué.
 */
export function peutVoirNssComplet(role: string | null | undefined): boolean {
  return !!role && INTERNAL_ROLES.includes(role as (typeof INTERNAL_ROLES)[number]);
}

/**
 * Applique la politique : NSS complet pour le personnel habilité, masqué
 * pour les rôles externes. Fonction unique utilisée par toutes les routes
 * qui sérialisent un assuré (aucune exception, aucun masquage visuel).
 */
export function nssPourRole(
  nss: string | null | undefined,
  role: string | null | undefined,
): string | null {
  const brut = (nss ?? '').trim();
  if (!brut) return null;
  return peutVoirNssComplet(role) ? brut : masquerNss(brut);
}
