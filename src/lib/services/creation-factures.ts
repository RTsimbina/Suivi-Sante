/**
 * Contrôles de réception TP/RD — cartographie des deux formulaires de
 * réception (Tiers payant / Règlement prestataire et Remboursement direct /
 * Remboursement assuré).
 *
 * Contrôles exigés par la spécification :
 *   TP — vérifier l'existence du numéro TP et éviter les doublons ;
 *        vérifier que le prestataire existe dans le référentiel ;
 *        vérifier l'unicité de la facture pour le prestataire concerné ;
 *        le montant global du dossier TP = SOMME de ses factures.
 *   RD — vérifier le rattachement du patient au souscripteur (société) et
 *        ses droits (assuré actif) ; le matricule patient est DÉRIVÉ de
 *        l'assuré sélectionné (source unique, pas de saisie libre).
 *
 * Chaque fonction renvoie un message d'erreur métier (string) ou null :
 * la route POST /api/dossiers les transforme en refus 422 motivé.
 */
import type { PrismaClient } from '@prisma/client';

/** Sous-ensemble du client Prisma utilisé par les contrôles (mockable). */
export type FacturesDb = Pick<
  PrismaClient,
  'dossier' | 'prestataire' | 'factureDossier' | 'assure'
>;

/** Facture individuelle regroupée sous un numéro TP (saisie/API). */
export interface FactureIndividuelle {
  numeroFacture: string;
  montant: number;
  commentaire?: string | null;
}

interface ControlesTpOptions {
  factures: FactureIndividuelle[];
  prestataireId?: string | null;
  numeroTP?: string | null;
}

/** Montant global du dossier TP = somme arrondie à 2 décimales de ses factures. */
export function sommeFactures(factures: FactureIndividuelle[]): number {
  return Math.round(factures.reduce((total, f) => total + f.montant, 0) * 100) / 100;
}

/** Contrôles de réception TP — renvoie le premier problème détecté ou null. */
export async function verifierFacturesTp(
  db: FacturesDb,
  { factures, prestataireId, numeroTP }: ControlesTpOptions
): Promise<string | null> {
  if (factures.length === 0) return null;

  // Chaque facture conserve sa propre identification : numéro obligatoire et
  // unique dans la saisie.
  const numerosVus = new Set<string>();
  for (const facture of factures) {
    const numero = facture.numeroFacture.trim();
    if (!numero) {
      return 'Chaque facture individuelle doit porter son numéro.';
    }
    const cle = numero.toLowerCase();
    if (numerosVus.has(cle)) {
      return `Le numéro de facture « ${numero} » apparaît plusieurs fois dans la saisie.`;
    }
    numerosVus.add(cle);
    if (!(facture.montant > 0)) {
      return `La facture « ${numero} » doit avoir un montant strictement positif.`;
    }
  }

  // Le prestataire doit exister dans le référentiel (flux TP : règlement direct).
  if (prestataireId) {
    const prestataire = await db.prestataire.findUnique({
      where: { id: prestataireId },
      select: { id: true, nom: true, actif: true },
    });
    if (!prestataire) {
      return 'Prestataire introuvable dans le référentiel.';
    }
    if (!prestataire.actif) {
      return `Le prestataire « ${prestataire.nom} » est inactif : impossible de lui rattacher un règlement.`;
    }
  }

  // Existence du numéro TP : éviter les doublons entre dossiers TP.
  const numeroTPTraite = numeroTP?.trim();
  if (numeroTPTraite) {
    const numeroTPExistant = await db.dossier.findFirst({
      where: { numeroTP: numeroTPTraite },
      select: { numeroDossier: true },
    });
    if (numeroTPExistant) {
      return `Le numéro TP « ${numeroTPTraite} » est déjà utilisé par le dossier ${numeroTPExistant.numeroDossier}.`;
    }
  }

  // Unicité de chaque facture pour le prestataire concerné : un même numéro
  // de facture ne peut pas être réglé deux fois (contraigne les doublons
  // entre dossiers du même prestataire).
  if (prestataireId) {
    const numeros = factures.map((f) => f.numeroFacture.trim());
    const factureExistante = await db.factureDossier.findFirst({
      where: {
        numeroFacture: { in: numeros },
        dossier: { prestataireId, categorieDossier: 'REGLEMENT_PRESTATAIRE' },
      },
      select: { numeroFacture: true, dossier: { select: { numeroDossier: true } } },
    });
    if (factureExistante) {
      return `La facture « ${factureExistante.numeroFacture} » existe déjà pour ce prestataire (dossier ${factureExistante.dossier.numeroDossier}).`;
    }
  }

  return null;
}

interface AffiliationOptions {
  assureId: string;
  societeId: string;
}

/**
 * Contrôle RD — unicité de la référence principale de la demande.
 * Spécification « Formulaire de réception – RD », champ Numéro demande :
 * « Vérifier l'unicité du numéro ». Un même numéro de demande ne peut pas
 * regrouper deux dépôts distincts — un doublon signe une resoumission.
 */
export async function verifierNumeroDemande(
  db: FacturesDb,
  numeroDemande: string
): Promise<string | null> {
  const numero = numeroDemande.trim();
  if (!numero) return null;
  const existant = await db.dossier.findFirst({
    where: { numeroDemande: numero },
    select: { numeroDossier: true },
  });
  if (existant) {
    return `Le numéro de demande « ${numero} » est déjà utilisé par le dossier ${existant.numeroDossier}.`;
  }
  return null;
}

/** Contrôle d'affiliation du patient (RD) — rattaché au souscripteur et couvert. */
export async function verifierAffiliationPatient(
  db: FacturesDb,
  { assureId, societeId }: AffiliationOptions
): Promise<string | null> {
  const patient = await db.assure.findUnique({
    where: { id: assureId },
    select: { id: true, nom: true, actif: true, societeId: true },
  });
  if (!patient) {
    return 'Assuré (patient) introuvable.';
  }
  if (!patient.actif) {
    return `Le patient « ${patient.nom} » est inactif : ses droits ne sont plus couverts.`;
  }
  if (patient.societeId !== societeId) {
    return 'Le patient sélectionné n\u2019est pas rattaché au souscripteur (société) du dossier.';
  }
  return null;
}
