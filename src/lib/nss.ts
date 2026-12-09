/**
 * nss.ts — Politique de confidentialité du Numéro de Sécurité Sociale (NSS)
 * — partie SERVEUR (journalisation d'audit).
 *
 * PRINCIPE (P2-03) : le NSS complet n'est jamais transmis aux rôles EXTERNES
 * (portails) ni aux utilisateurs non habilités. Le masquage est appliqué
 * CÔTÉ BACKEND, avant sérialisation de la réponse — le masquage visuel React
 * n'est jamais suffisant. Les exports (CSV/PDF) consomment les mêmes
 * fonctions : ils héritent de la politique sans code distinct.
 *
 * JOURNALISATION (P2-03C) : toute révélation exceptionnelle du NSS complet
 * (consultation ciblée d'un assuré par le personnel habilité, ex. Contrôle
 * Santé) est tracée via journaillerConsultationNss — QUI (id + rôle), QUAND,
 * quelle société, quel bénéficiaire (par identifiant, JAMAIS par NSS), quel
 * motif. Le NSS complet n'est jamais écrit dans le journal (immutabilité du
 * journal : src/lib/audit-immutabilite.test.ts).
 *
 * IMPORTANT (budget fonctions Vercel) : les fonctions PURES de masquage
 * (masquerNss, peutVoirNssComplet, nssPourRole) vivent dans ./nss-pure —
 * elles sont réexportées ici pour compatibilité. Ce fichier nss.ts ne doit
 * PAS être importé par un composant client : il atteint audit-log → db →
 * node-postgres, ce qui casse le bundle navigateur/Edge (Turbopack).
 */

import { logParametreChange } from './audit-log';

// Compatibilité : la politique de masquage reste exportée depuis '@/lib/nss'.
export { masquerNss, peutVoirNssComplet, nssPourRole } from './nss-pure';

/** Paramètres de journalisation d'une révélation exceptionnelle du NSS complet. */
export interface ConsultationNssParams {
  /** Identifiant de l'assuré concerné (JAMAIS son NSS). */
  assureId: string;
  /** Société concernée (isolation + filtrage du journal). */
  societeId?: string | null;
  /** Nom/prénom du bénéficiaire (identifiant métier, non sensible au sens NSS). */
  beneficiaire?: string;
  /** Qui consulte : nom affichable + identifiant + rôle. */
  modifiePar: string;
  modifieParId?: string;
  roleUtilisateur?: string;
  /** Motif de la consultation (ex. 'Vérification Contrôle Santé'). */
  motif: string;
  /** Requête HTTP (IP / navigateur / session extraits par audit-log). */
  request?: Request;
}

/**
 * Trace une révélation exceptionnelle du NSS complet dans le journal d'audit
 * immuable. Échec non bloquant : la consultation légitime ne doit jamais
 * échouer parce que le journal est indisponible. Le NSS complet n'est JAMAIS
 * passé à cette fonction : seule la référence de l'assuré est journalisée.
 */
export async function journaillerConsultationNss(
  params: ConsultationNssParams,
): Promise<void> {
  try {
    await logParametreChange({
      entite: 'Assure',
      entiteId: params.assureId,
      champ: 'nSS',
      ancienneValeur: null,
      // Valeur fixe, SANS le NSS lui-même : le journal prouve le QUI / QUAND /
      // QUOI sans jamais recopier la donnée confidentielle.
      nouvelleValeur: 'CONSULTATION_NSS_COMPLET',
      action: 'CONSULTATION',
      niveau: 'SENSIBLE',
      module: 'NSS',
      objet: params.beneficiaire
        ? `Révélation NSS — bénéficiaire : ${params.beneficiaire}`
        : 'Révélation NSS',
      societeId: params.societeId ?? undefined,
      motif: params.motif,
      modifiePar: params.modifiePar,
      modifieParId: params.modifieParId,
      roleUtilisateur: params.roleUtilisateur,
      request: params.request,
    });
  } catch (error) {
    console.error(
      `[NSS] Échec de la journalisation de consultation (assuré ${params.assureId}):`,
      error,
    );
  }
}
