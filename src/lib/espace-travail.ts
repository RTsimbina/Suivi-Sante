/**
 * ─── Espace de travail personnel (« Mon tableau de bord ») ──────────────────
 *
 * Refonte des espaces de travail (cahier des charges 2026-12) : chaque
 * utilisateur hors ACCUEIL traite ses dossiers depuis « Mon tableau de bord ».
 * La LISTE DE TRAVAIL est construite CÔTÉ SERVEUR à partir de l'identité
 * authentifiée (JWT) — aucun paramètre client ne peut élargir le périmètre :
 *
 *   ACCUEIL              → file REÇU (réception, affectation, transmission)
 *   SANTE                → dossiers EN_ANALYSE qui me sont affectés (affectation
 *                          nominative de l'Accueil) + dossiers non affectés de la
 *                          file du service + retours au directeur médical nommés
 *   TECHNIQUE            → dossiers VALIDE qui lui sont assignés + retours au
 *                          gestionnaire de portefeuille nommé + DIC nommées
 *   RESPONSABLE_SERVICE  → (portée serviceResponsable = TECHNIQUE) toute la
 *                          file VALIDE du service (dispatch inclus) + retours
 *   COMPTABILITE         → dossiers EN_COMPTABILITE et EN_PAIEMENT
 *   DIRECTION_GENERALE / ADMINISTRATEUR → consultation uniquement (pas de
 *                          file de traitement ; les dossiers restent visibles
 *                          dans la Table des Dossiers selon leurs permissions)
 *
 * Le périmètre de la Table des Dossiers (référentiel partagé) reste régi par
 * les permissions existantes — c'est la file de TRAVAIL personnelle qui est
 * ici strictement délimitée.
 */

import type { Prisma } from '@prisma/client';

/** Fichiers de l'espace de travail personnel. */
export type FichierEspace = 'a-traiter' | 'retours' | 'traites' | 'dispatch';

/** Identité serveur minimale nécessaire pour délimiter un périmètre. */
export interface IdentiteTravail {
  role: string;
  userId: string;
  /** Service dirigé (rôle RESPONSABLE_SERVICE uniquement). */
  serviceResponsable?: string | null;
}

/** Statuts de sortie par rôle — « dossiers transmis à l'étape suivante ». */
export const STATUTS_TRANSMISSION_PAR_ROLE: Record<string, string[]> = {
  ACCUEIL: ['EN_ANALYSE'],
  SANTE: ['VALIDE'],
  TECHNIQUE: ['EN_COMPTABILITE'],
  RESPONSABLE_SERVICE: ['EN_COMPTABILITE'],
  COMPTABILITE: ['EN_PAIEMENT', 'PAYE'],
};

/**
 * L'utilisateur dispose-t-il d'une file de travail personnelle ?
 * DG et Administrateur sont en CONSULTATION : aucun traitement ne leur
 * est proposé dans « Mon tableau de bord » (règle du cahier des charges §4).
 */
export function possedeFileTravail(identite: IdentiteTravail): boolean {
  return ['ACCUEIL', 'SANTE', 'TECHNIQUE', 'COMPTABILITE', 'RESPONSABLE_SERVICE'].includes(
    identite.role,
  );
}

/** Le responsable de service dirige le service TECHNIQUE (garde du dispatch). */
export function responsableTechnique(identite: IdentiteTravail): boolean {
  return identite.role === 'RESPONSABLE_SERVICE' && identite.serviceResponsable === 'TECHNIQUE';
}

/**
 * where Prisma d'un fichier de l'espace de travail.
 *
 * @param dicDossiersIds  ids des dossiers portant une DIC EN_ATTENTE nommée
 *                        au demandeur (résolus par la route — requête séparée).
 * @returns null pour un fichier inaccessible au rôle (route → liste vide).
 */
export function whereFichierEspaceTravail(
  identite: IdentiteTravail,
  fichier: FichierEspace,
  dicDossiersIds: string[] = [],
): Prisma.DossierWhereInput | null {
  // Consultation pure : ni DG ni Administrateur ne traitent depuis leur
  // tableau de bord — fail-closed (aucune liste ne leur est construite).
  if (!possedeFileTravail(identite)) return null;

  const moi = identite.userId;

  // « Traité » : j'ai clos une étape de responsabilité sur le dossier
  // (dateFin posée par le PATCH à la transition de sortie).
  if (fichier === 'traites') {
    return {
      etapesKpi: { some: { userId: moi, dateFin: { not: null } } },
    };
  }

  // « Retours reçus » : le dossier m'a été retourné (ou à mon service pour
  // le responsable) pour correction / avis — il redevient traitable (§6.5).
  if (fichier === 'retours') {
    if (identite.role === 'SANTE') {
      return {
        statut: 'RETOURNE_DIRECTEUR_MEDICAL',
        OR: [{ retourDestinataireId: moi }, { retourDestinataireId: null }],
      };
    }
    if (identite.role === 'TECHNIQUE') {
      return { statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: moi };
    }
    if (responsableTechnique(identite)) return { statut: 'RETOURNE_GESTIONNAIRE' };
    return null; // ACCUEIL / COMPTABILITE : pas de retour dans le circuit
  }

  // File de dispatching — réservée au responsable du service TECHNIQUE.
  if (fichier === 'dispatch') {
    if (!responsableTechnique(identite)) return null;
    return { statut: 'VALIDE', techniqueAssigneeId: null };
  }

  // « À traiter » : la file ouverte du rôle.
  switch (identite.role) {
    case 'ACCUEIL':
      // Réception : vérifier les informations, affecter le médecin-conseil,
      // transmettre (ou rejet administratif). L'espace de réception reste la
      // vue Accueil ; le tableau de bord en donne la mesure et l'accès.
      return { statut: 'RECU' };
    case 'SANTE':
      // Affectation nominative (refonte « reste à faire ») : les dossiers que
      // l'Accueil m'a personnellement affectés + les dossiers NON affectés de
      // la file du service (comportement historique — les dossiers existants
      // n'ont pas de médecin nommé) + les retours au directeur médical qui me
      // sont nommés + les DIC nommées.
      return {
        OR: [
          { statut: 'EN_ANALYSE', santeAssigneeId: null },
          { statut: 'EN_ANALYSE', santeAssigneeId: moi },
          { statut: 'RETOURNE_DIRECTEUR_MEDICAL', retourDestinataireId: moi },
          ...(dicDossiersIds.length > 0 ? [{ id: { in: dicDossiersIds } }] : []),
        ],
      };
    case 'TECHNIQUE':
      // Uniquement MES dossiers : assignés par le responsable, retournés à
      // mon nom, ou portant une DIC qui me désigne nommément.
      return {
        OR: [
          { statut: 'VALIDE', techniqueAssigneeId: moi },
          { statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: moi },
          ...(dicDossiersIds.length > 0 ? [{ id: { in: dicDossiersIds } }] : []),
        ],
      };
    case 'RESPONSABLE_SERVICE':
      // Toute la file VALIDE du service technique (dispatch compris) + retours
      // au gestionnaire de portefeuille + DIC nommées.
      return {
        OR: [
          { statut: 'VALIDE' },
          { statut: 'RETOURNE_GESTIONNAIRE' },
          ...(dicDossiersIds.length > 0 ? [{ id: { in: dicDossiersIds } }] : []),
        ],
      };
    case 'COMPTABILITE':
      // Prise en charge comptable (VALIDE→EN_COMPTABILITE) puis circuit de
      // paiement (rapprochement conforme → EN_PAIEMENT → PAYE).
      return { statut: { in: ['EN_COMPTABILITE', 'EN_PAIEMENT'] } };
    default:
      return null;
  }
}

/**
 * where des dossiers « en attente de prise en charge » : dans la file, mais
 * aucune étape ouverte à mon nom (je n'ai pas encore agi dessus).
 */
export function whereEnAttentePriseEnCharge(
  identite: IdentiteTravail,
  whereFichier: Prisma.DossierWhereInput,
): Prisma.DossierWhereInput {
  return {
    AND: [
      whereFichier,
      {
        etapesKpi: {
          none: { userId: identite.userId, dateDebut: { not: null }, dateFin: null },
        },
      },
    ],
  };
}

/** where « en cours de traitement » : prise en charge ouverte, non close. */
export function whereEnCoursTraitement(
  identite: IdentiteTravail,
  whereFichier: Prisma.DossierWhereInput,
): Prisma.DossierWhereInput {
  return {
    AND: [
      whereFichier,
      {
        etapesKpi: {
          some: { userId: identite.userId, dateDebut: { not: null }, dateFin: null },
        },
      },
    ],
  };
}
