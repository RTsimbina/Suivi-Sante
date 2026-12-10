/**
 * Types et constantes du détail dossier (refactoring P2 — extraits du
 * monolithe dossier-detail.tsx). Source unique partagée par le hook
 * use-dossier-detail et les présentateurs des onglets.
 */
import { TYPES_JUSTIFICATIF } from '@/lib/referentiels';

/**
 * Relation Assure incluse par /api/dossiers/[id]/detail (include: { assure: true })
 * — la réponse renvoie l'objet Prisma COMPLET, jamais une chaîne. Seuls les
 * champs utilisés par les présentateurs sont déclarés (typage structurel).
 */
export interface AssureDetail {
  id: string;
  nom: string;
  prenom: string | null;
  nSS: string | null;
  matricule: string | null;
  typeBeneficiaire: string;
  actif: boolean;
}

/** Relation Prestataire incluse par la même route (include: { prestataire: true }). */
export interface PrestataireDetail {
  id: string;
  nom: string;
  type: string;
}

export interface DossierDetail {
  id: string;
  numeroDossier: string;
  dateReception: string;
  beneficiaire: string;
  // FIX React #31 : relations objets (include Prisma de la route de détail),
  // pas des chaînes — rendre l'objet entier plantait la page.
  assure: AssureDetail | null;
  nSS: string | null;
  typeDossier: string;
  statut: string;
  /** Catégorie de règlement TP/RD — référentiel CATEGORIES_DOSSIER (lib/referentiels). */
  categorieDossier?: string | null;
  source: string;
  prestataire: PrestataireDetail | null;
  prestataireLegacy?: string | null;
  dateSoins: string | null;
  moyenPaiement: string | null;
  observations: string | null;
  montantReclame: number;
  montantValide: number | null;
  ticketModerateur: number | null;
  partPatient: number | null;
  partEntreprise: number | null;
  motifRejet: string | null;
  // ─── Saisie manuelle Règlement — données facture prestataire ───────────────
  numeroTP?: string | null;
  numeroFacture?: string | null;
  nombreFactures?: number | null;
  dateTraitementTechnique: string | null;
  dateReceptionDecompte: string | null;
  datePaiement: string | null;
  referencePaiement: string | null;
  montantPaye: number | null;
  historiqueParsed: HistoriqueEntry[];
  // ─── Circuit cible — priorité, exclusion, rapprochement ───────────────────
  priorite?: string;
  /** DIC en attente (compteur renvoyé par GET /api/dossiers/[id]/detail). */
  dicEnAttente?: number;
  /** Cartographie RD : nombre de pièces déclarées par l'assuré (concordance). */
  nombrePiecesDeclare?: number | null;
  /** Cartographie RD : référence principale de la demande (pièces regroupées). */
  numeroDemande?: string | null;
  /** Cartographie TP : factures individuelles regroupées sous le numéro TP. */
  factures?: FactureDossierDetail[];
  montantExclu?: number | null;
  montantEligible?: number | null;
  typeExclusion?: string | null;
  motifExclusion?: string | null;
  montantISA?: number | null;
  montantCompta?: number | null;
  ecartRapprochement?: number | null;
  societe: { id: string; nom: string };
  gestionnaireAccueil: { id: string; nom: string; service: string } | null;
  gestionnaireTechnique: { id: string; nom: string; service: string } | null;
  gestionnaireCompta: { id: string; nom: string; service: string } | null;
  createur: { id: string; nom: string; email: string; role: string } | null;
  commentaires: CommentaireWithAuteur[];
  justificatifs: JustificatifDossier[];
}

/** Cartographie réception TP — facture individuelle d'un numéro TP. */
export interface FactureDossierDetail {
  id: string;
  numeroFacture: string;
  /** Decimal(18,2) sérialisé en chaîne par le JSON Prisma. */
  montant: string | number;
  /** EN_ATTENTE | VALIDE | REGLEE (statuts.ts FACTURE_STATUTS). */
  statut: string;
  commentaire?: string | null;
  createdAt: string;
}

export interface CommentaireWithAuteur {
  id: string;
  contenu: string;
  prive: boolean;
  createdAt: string;
  auteur: { id: string; nom: string; email: string; role: string } | null;
}

export interface JustificatifDossier {
  id: string;
  type: string;
  nomFichier: string;
  // Le contenu binaire (chemin) n'est plus renvoyé par la réponse de détail :
  // le téléchargement passe par /api/upload?id= qui contrôle le périmètre.
  chemin?: string;
  tailleKo: number | null;
  createdAt: string;
}

export interface HistoriqueEntry {
  date: string;
  statut: string;
  commentaire?: string;
  userId?: string;
}

/** Alerte IA pertinente pour un dossier (retournée par use-dossier-alertes-ia). */
export interface AlerteIa {
  type: string;
  niveau: string;
  message: string;
}

export const JUSTIFICATIF_LABELS: Record<string, string> = Object.fromEntries(
  TYPES_JUSTIFICATIF.map((t) => [t.valeur, t.label])
);

export const JUSTIFICATIF_COLORS: Record<string, string> = {
  FACTURE: 'bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-800',
  ORDONNANCE: 'bg-info-50 dark:bg-info-950/40 text-info-700 dark:text-info-300 border-info-200 dark:border-info-800',
  RIB: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  CARNET_SOINS: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
  DECOMPTE: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 border-orange-200',
  AUTRE: 'bg-muted text-muted-foreground border-border',
};

// Points de couleur de la timeline — alignés sur les couleurs canoniques des statuts
export const HISTORIQUE_STATUT_COLORS: Record<string, string> = {
  RECU: 'bg-slate-400',
  EN_ANALYSE: 'bg-amber-500',
  VALIDE: 'bg-brand-500',
  EN_COMPTABILITE: 'bg-orange-500',
  EN_PAIEMENT: 'bg-info-500',
  PAYE: 'bg-teal-500',
  REJETE: 'bg-red-500',
};
