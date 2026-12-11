/**
 * notifications.ts — Notifications in-app du workflow des dossiers REÇU
 * ────────────────────────────────────────────────────────────────────────────
 * Un modèle Notification par DESTINATAIRE, créé DANS la transaction de
 * l'action du circuit (jamais de notification fantôme, jamais de notification
 * hors cohérence). Chaque notification porte : le numéro du dossier, le type
 * d'action, l'auteur (figé), le destinataire, la date (createdAt), le
 * commentaire éventuel et un LIEN direct vers le dossier.
 *
 * Règles :
 *   - l'EXPÉDITEUR ne se notifie jamais lui-même (filtré ici) ;
 *   - les destinataires sont dédoublonnés et les comptes nuls/inconnus
 *     filtrés (absence de notification aux non-concernés par construction) ;
 *   - un échec de création de notification ne casse JAMAIS l'action métier
 *     (journal console) — symétrique de la discipline d'audit.
 */

import type { Prisma } from '@prisma/client';

/** Types d'actions notifiées (circuit REÇU — Étapes 1 à 5). */
export const NOTIFICATION_TYPES = {
  /** Nouveau dossier créé ou importé — file du service CONTRÔLE MÉDICAL. */
  NOUVEAU_DOSSIER: 'NOUVEAU_DOSSIER',
  /** Dossier transmis à un service / une étape du circuit. */
  TRANSMISSION: 'TRANSMISSION',
  /** Assignation nominative (contrôle médical, technique, comptabilité). */
  ASSIGNATION: 'ASSIGNATION',
  /** Demande d'informations complémentaires (DIC) reçue. */
  DIC_DEMANDE: 'DIC_DEMANDE',
  /** Réponse / avis DIC reçu — retour dans la file du médecin initiateur. */
  DIC_REPONSE: 'DIC_REPONSE',
  /** Décision DIC (APPROBEE / REJETEE). */
  DECISION_DIC: 'DECISION_DIC',
  /** Dossier validé (médical, DIC ou technique) — transmission au circuit. */
  VALIDATION: 'VALIDATION',
  /** Exclusion partielle enregistrée (montant + motif). */
  EXCLUSION: 'EXCLUSION',
  /** Dossier rejeté définitivement. */
  REJET: 'REJET',
  /** Dossier retourné pour correction / informations complémentaires. */
  RETOUR: 'RETOUR',
} as const;

export type TypeNotification = (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

type Tx = Prisma.TransactionClient;

/** Auteur d'une action, lu depuis les headers injectés par le proxy Edge. */
export function auteurDepuisHeaders(headers: Headers): {
  id: string | null;
  nom: string | null;
  role: string | null;
} {
  return {
    id: headers.get('x-user-id'),
    nom: headers.get('x-user-nom'),
    role: headers.get('x-user-role'),
  };
}

/** Chemin frontend direct vers un dossier (vue Table des Dossiers ouverte). */
export function lienDossier(dossierId: string): string {
  return `/?vue=dossiers&dossier=${dossierId}`;
}

/** Identifiants des comptes ACTIFS d'un rôle (résolution côté serveur). */
export async function utilisateursActifsParRole(
  tx: Tx,
  role: string,
): Promise<string[]> {
  const utilisateurs = await tx.utilisateur.findMany({
    where: { role, actif: true },
    select: { id: true },
  });
  return utilisateurs.map((u) => u.id);
}

/**
 * Destinataires du DISPATCHING technique (workflow REÇU, Étape 4) : comptes
 * TECHNIQUE actifs + responsables de service dont la portée est TECHNIQUE
 * (serviceResponsable = 'TECHNIQUE').
 */
export async function destinatairesServiceTechnique(tx: Tx): Promise<string[]> {
  const utilisateurs = await tx.utilisateur.findMany({
    where: {
      actif: true,
      OR: [
        { role: 'TECHNIQUE' },
        { role: 'RESPONSABLE_SERVICE', serviceResponsable: 'TECHNIQUE' },
      ],
    },
    select: { id: true },
  });
  return utilisateurs.map((u) => u.id);
}

export interface EntreeNotifications {
  destinataireIds: Array<string | null | undefined>;
  type: TypeNotification;
  titre: string;
  message: string;
  dossierId?: string | null;
  numeroDossier?: string | null;
  commentaire?: string | null;
  expediteurId?: string | null;
  expediteurNom?: string | null;
  expediteurRole?: string | null;
}

/**
 * Crée les notifications d'une action DANS la transaction courante.
 * Non bloquant : tout échec est journalisé et l'action métier continue.
 */
export async function creerNotifications(tx: Tx, entree: EntreeNotifications): Promise<void> {
  try {
    const uniques = [...new Set(entree.destinataireIds.filter((id): id is string => !!id))];
    const cibles = entree.expediteurId
      ? uniques.filter((id) => id !== entree.expediteurId)
      : uniques;
    if (cibles.length === 0) return;

    await tx.notification.createMany({
      data: cibles.map((destinataireId) => ({
        destinataireId,
        type: entree.type,
        titre: entree.titre,
        message: entree.message,
        dossierId: entree.dossierId ?? null,
        numeroDossier: entree.numeroDossier ?? null,
        commentaire: entree.commentaire ?? null,
        lien: entree.dossierId ? lienDossier(entree.dossierId) : null,
        expediteurId: entree.expediteurId ?? null,
        expediteurNom: entree.expediteurNom ?? null,
        expediteurRole: entree.expediteurRole ?? null,
      })),
    });
  } catch (e) {
    // Une notification manquante ne doit JAMAIS annuler l'action du circuit.
    console.warn('[notifications] création ignorée (échec non bloquant)', e);
  }
}
