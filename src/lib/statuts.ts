// ─── Statuts conventionnels — Source de vérité unique ───────────────────────
// Toute la plateforme (vues, portail, APIs, bots, emails, imports) doit
// consommer CE module pour :
//   - les valeurs techniques autorisées,
//   - les libellés affichés,
//   - les couleurs de badges (classes Tailwind dark-mode-safe),
//   - les couleurs hexadécimales (emails, graphiques),
//   - les transitions autorisées et les rôles habilités.
//
// ⚠️ Ne JAMAIS redéfinir un libellé, une couleur ou une liste de statuts
//    ailleurs dans le code. Ajouter/modifier un statut = modifier ce fichier.
// ─────────────────────────────────────────────────────────────────────────────

// ─── Types ──────────────────────────────────────────────────────────────────

export interface StatutConfig {
  /** Valeur technique stockée en base */
  valeur: string;
  /** Libellé français affiché (identique partout) */
  label: string;
  /** Classes Tailwind du badge (fond, texte, bordure) — dark-mode-safe */
  badge: string;
  /** Couleur hexadécimale pour emails HTML et graphiques */
  hex: string;
}

// ─── Dossier.statut ─────────────────────────────────────────────────────────

/** Statuts du cycle de vie d'un dossier, dans l'ordre du workflow. */
export const DOSSIER_STATUTS: StatutConfig[] = [
  {
    valeur: 'RECU',
    label: 'Reçu',
    badge: 'bg-muted text-muted-foreground border-border',
    hex: '#94a3b8',
  },
  {
    valeur: 'EN_ANALYSE',
    label: 'En analyse',
    badge: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    hex: '#f59e0b',
  },
  {
    valeur: 'VALIDE',
    label: 'Validé',
    badge: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    hex: '#10b981',
  },
  {
    // Retour pour correction / informations complémentaires — destinataire :
    // un gestionnaire de portefeuille nommé (service TECHNIQUE). Étape 4 du
    // workflow REÇU 2026-12.
    valeur: 'RETOURNE_GESTIONNAIRE',
    label: 'Retourné au gestionnaire de portefeuille',
    badge: 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    hex: '#8b5cf6',
  },
  {
    // Retour pour correction / avis complémentaire — destinataire : le
    // directeur médical nommé (service CONTRÔLE MÉDICAL, rôle SANTE).
    valeur: 'RETOURNE_DIRECTEUR_MEDICAL',
    label: 'Retourné au directeur médical',
    badge: 'bg-fuchsia-50 dark:bg-fuchsia-950/40 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-200 dark:border-fuchsia-800',
    hex: '#d946ef',
  },
  {
    valeur: 'EN_COMPTABILITE',
    label: 'En comptabilité',
    badge: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 border-orange-200',
    hex: '#f97316',
  },
  {
    valeur: 'EN_PAIEMENT',
    label: 'En paiement',
    badge: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    hex: '#0ea5e9',
  },
  {
    valeur: 'PAYE',
    label: 'Payé',
    badge: 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border-teal-200',
    hex: '#14b8a6',
  },
  {
    valeur: 'REJETE',
    label: 'Rejeté',
    badge: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800',
    hex: '#ef4444',
  },
];

/** Valeurs techniques autorisées (dossiers + imports qui créent des dossiers). */
export const DOSSIER_STATUT_VALEURS: string[] = DOSSIER_STATUTS.map((s) => s.valeur);

/**
 * Transitions autorisées du workflow dossier — CIRCUIT CIBLE :
 *   RECU            ACCUEIL (création, factures, transmission à SANTÉ)
 *   EN_ANALYSE      SANTE / médecin conseil (analyse, DIC, décision médicale)
 *   VALIDE          TECHNIQUE / chargé de sinistre (dispatching, affectation)
 *   EN_COMPTABILITE COMPTABILITÉ (données compta reçues, en attente de rapprochement)
 *   EN_PAIEMENT     COMPTABILITÉ (rapprochement ISA × Comptabilité CONFORME —
 *                   entrée dans le circuit de paiement, règlement PAS encore exécuté)
 *   PAYE            COMPTABILITÉ (règlement confirmé : preuve comptable obligatoire)
 *   REJETE          exclusion médicale TOTALE (SANTE) ou rejet administratif (ACCUEIL, à réception)
 *
 * SUPPRESSIONS par rapport à l'ancien circuit : EN_COMPTABILITE→REJETE et
 * EN_PAIEMENT→REJETE — la comptabilité ne « rejette » pas un dossier.
 * VALIDE→REJETE est RÉINTRODUIT (workflow REÇU 2026-12, Étape 4 Option D) :
 * le responsable du service TECHNIQUE peut rejeter définitivement un dossier
 * validé médicalement, avec MOTIF OBLIGATOIRE (garde serveur dans le PATCH).
 * Les transitions vers EN_PAIEMENT / PAYE restent dans la matrice mais sont
 * CONDITIONNÉES côté serveur (rapprochement conforme / preuve de paiement —
 * cf. PATCH /api/dossiers/[id] et lib/rapprochement.ts).
 */
export const DOSSIER_TRANSITIONS: Record<string, string[]> = {
  RECU: ['EN_ANALYSE', 'REJETE'],
  EN_ANALYSE: ['VALIDE', 'REJETE'],
  VALIDE: ['EN_COMPTABILITE', 'RETOURNE_GESTIONNAIRE', 'RETOURNE_DIRECTEUR_MEDICAL', 'REJETE'],
  RETOURNE_GESTIONNAIRE: ['VALIDE'],
  RETOURNE_DIRECTEUR_MEDICAL: ['EN_ANALYSE', 'VALIDE'],
  EN_COMPTABILITE: ['EN_PAIEMENT'],
  EN_PAIEMENT: ['PAYE'],
  PAYE: [],
  REJETE: [],
};

/**
 * Rôles habilités par transition (clé `${DE}_${VERS}`) — CIRCUIT CIBLE :
 * la décision médicale (VALIDE / REJETE depuis EN_ANALYSE) appartient au
 * médecin conseil (rôle SANTE), plus au service TECHNIQUE ; la comptabilité
 * prend les données en charge (VALIDE→EN_COMPTABILITE) mais ne rejette pas.
 */
export const DOSSIER_ROLE_TRANSITIONS: Record<string, string[]> = {
  // Transmission à SANTÉ par l'accueil (A.4 — circuit cible).
  RECU_EN_ANALYSE: ['ADMINISTRATEUR', 'ACCUEIL'],
  // Rejet administratif à réception (pièces manquantes…) : décision d'accueil,
  // JAMAIS d'analyse médicale (le médecin n'a pas encore le dossier).
  RECU_REJETE: ['ADMINISTRATEUR', 'ACCUEIL'],
  // Décision médicale : VALIDÉ ou EXCLU — médecin conseil uniquement.
  EN_ANALYSE_VALIDE: ['ADMINISTRATEUR', 'SANTE'],
  EN_ANALYSE_REJETE: ['ADMINISTRATEUR', 'SANTE'],
  // Dispatching : le chargé de sinistre (TECHNIQUE) fait avancer le dossier
  // traité vers la comptabilité ; la comptabilité peut aussi prendre les
  // données d'un dossier validé en charge via les imports (rapprochement).
  // RESPONSABLE_SERVICE est admis avec la garde applicative
  // serviceResponsable === 'TECHNIQUE' (vérifiée dans le PATCH).
  VALIDE_EN_COMPTABILITE: ['ADMINISTRATEUR', 'TECHNIQUE', 'COMPTABILITE', 'RESPONSABLE_SERVICE'],
  // ─── Workflow REÇU 2026-12 — Étape 4 : décisions du responsable technique ─
  // Retour au gestionnaire de portefeuille (TECHNIQUE nommé) pour correction
  // ou informations complémentaires — motif obligatoire (garde serveur).
  VALIDE_RETOURNE_GESTIONNAIRE: ['ADMINISTRATEUR', 'TECHNIQUE', 'RESPONSABLE_SERVICE'],
  // Retour au directeur médical (SANTE nommé) — motif obligatoire.
  VALIDE_RETOURNE_DIRECTEUR_MEDICAL: ['ADMINISTRATEUR', 'TECHNIQUE', 'RESPONSABLE_SERVICE'],
  // Rejet définitif par le responsable technique — motif obligatoire.
  VALIDE_REJETE: ['ADMINISTRATEUR', 'TECHNIQUE', 'RESPONSABLE_SERVICE'],
  // Le gestionnaire de portefeuille (TECHNIQUE) corrige puis re-transmet au
  // circuit (VALIDE) — le dossier reprend son cheminement normal.
  RETOURNE_GESTIONNAIRE_VALIDE: ['ADMINISTRATEUR', 'TECHNIQUE', 'RESPONSABLE_SERVICE'],
  // Le directeur médical (SANTE) traite le retour : re-mise en analyse ou
  // validation directe (il dispose des pouvoirs de la décision médicale).
  RETOURNE_DIRECTEUR_MEDICAL_EN_ANALYSE: ['ADMINISTRATEUR', 'SANTE'],
  RETOURNE_DIRECTEUR_MEDICAL_VALIDE: ['ADMINISTRATEUR', 'SANTE'],
  // EN_PAIEMENT : rapprochement ISA × Comptabilité conforme obligatoire
  // (garde serveur dans le PATCH — RAPPROCHEMENT_REQUIS).
  EN_COMPTABILITE_EN_PAIEMENT: ['ADMINISTRATEUR', 'COMPTABILITE'],
  // PAYE : preuve comptable obligatoire (montant + date + référence de
  // paiement — garde serveur PREUVE_PAIEMENT_REQUISE).
  EN_PAIEMENT_PAYE: ['ADMINISTRATEUR', 'COMPTABILITE'],
};

// ─── Priorité d'un dossier (circuit cible §3) ────────────────────────────────
// URGENT n'est PAS un type de dossier : c'est un niveau de priorité applicable
// aux dossiers TP et RD (categorieDossier REMBOURSEMENT_ASSURE /
// REGLEMENT_PRESTATAIRE). Le type de prestation reste Dossier.typeDossier
// (clé des barèmes/plafonds) — l'urgence ne modifie JAMAIS les calculs.

export const PRIORITES_DOSSIER: StatutConfig[] = [
  {
    valeur: 'NORMALE',
    label: 'Normale',
    badge: 'bg-muted text-muted-foreground border-border',
    hex: '#94a3b8',
  },
  {
    valeur: 'URGENTE',
    label: 'Urgente',
    badge: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    hex: '#f43f5e',
  },
];

export const PRIORITE_VALEURS: string[] = PRIORITES_DOSSIER.map((p) => p.valeur);

/** Rôles habilités à modifier la priorité d'un dossier (circuit cible §3.2). */
export const ROLES_CHANGEMENT_PRIORITE: string[] = [
  'ADMINISTRATEUR',
  'ACCUEIL',
  'SANTE',
  'TECHNIQUE',
];

// ─── DIC — Destinataires d'une demande d'informations complémentaires ───────

export interface DestinataireDicConfig {
  valeur: string;
  label: string;
  /** Rôle(s) habilités à RÉPONDRE à une DIC adressée à ce destinataire. */
  rolesReponse: string[];
}

export const DESTINATAIRES_DIC: DestinataireDicConfig[] = [
  {
    valeur: 'SERVICE_MEDICAL',
    label: 'Service médical',
    rolesReponse: ['SANTE', 'ADMINISTRATEUR'],
  },
  {
    valeur: 'DIRECTEUR_MEDICAL',
    label: 'Directeur médical',
    rolesReponse: ['SANTE', 'ADMINISTRATEUR'],
  },
  {
    valeur: 'GESTIONNAIRE_PORTEFEUILLE',
    label: 'Gestionnaire de portefeuille (TECHNIQUE)',
    rolesReponse: ['TECHNIQUE', 'ADMINISTRATEUR'],
  },
];

export const DESTINATAIRE_DIC_VALEURS: string[] = DESTINATAIRES_DIC.map((d) => d.valeur);

/** Rôles habilités à CRÉER une DIC (médecin conseil + supervision). */
export const ROLES_CREATION_DIC: string[] = ['ADMINISTRATEUR', 'SANTE'];

/** Statuts d'une demande DIC. */
export const DIC_STATUTS = {
  EN_ATTENTE: 'EN_ATTENTE',
  REPONSE_TRANSMISE: 'REPONSE_TRANSMISE',
} as const;

/** Types d'échanges DIC (append-only — aucun échange n'écrase un précédent). */
export const DIC_ECHANGE_TYPES = {
  DEMANDE: 'DEMANDE',
  REPONSE: 'REPONSE',
  DECISION: 'DECISION',
} as const;

/**
 * Décision portée par un échange DIC de type DECISION (workflow REÇU 2026-12,
 * Étape 3) : le destinataire du DIC tranche la demande.
 *   APPROBEE → le dossier passe à VALIDE (barème/plafond re-vérifiés côté
 *              serveur) et entre dans la file du responsable TECHNIQUE ;
 *   REJETEE  → le dossier est REJETE définitivement (contenu = motif).
 * Un échange REPONSE sans décision reste un simple avis : retour au médecin.
 */
export const DIC_ECHANGE_DECISIONS = {
  APPROBEE: 'APPROBEE',
  REJETEE: 'REJETEE',
} as const;

/**
 * Rôles habilités au DISPATCHING technique (workflow REÇU 2026-12, Étape 4) :
 * assignation d'un collaborateur, transmission à la comptabilité, retours
 * (gestionnaire de portefeuille / directeur médical) et rejet. Pour le rôle
 * RESPONSABLE_SERVICE, la garde applicative exige serviceResponsable ===
 * 'TECHNIQUE' (vérifiée côté serveur dans PATCH /api/dossiers/[id]).
 */
export const ROLES_DISPATCH_TECHNIQUE: string[] = [
  'ADMINISTRATEUR',
  'TECHNIQUE',
  'RESPONSABLE_SERVICE',
];

// ─── Rapprochement ISA × Comptabilité (circuit cible §1) ─────────────────────

/** Issues possibles du rapprochement d'un dossier. */
export const RAPPROCHEMENT_CORRESPONDANCES = {
  CORRESPONDANCE: 'CORRESPONDANCE',
  PARTIELLE: 'PARTIELLE',
  AUCUNE: 'AUCUNE',
} as const;

/** Statut d'une ligne de rapprochement (CONFIRME = immuable, historisé). */
export const RAPPROCHEMENT_STATUTS = {
  PROPOSE: 'PROPOSE',
  CONFIRME: 'CONFIRME',
  REJETE: 'REJETE',
} as const;

/** Codes d'anomalies de rapprochement (liste de contrôle). */
export const RAPPROCHEMENT_ANOMALIES = {
  ISA_SANS_COMPTA: 'ISA_SANS_COMPTA',
  COMPTA_SANS_ISA: 'COMPTA_SANS_ISA',
  ECART_MONTANT: 'ECART_MONTANT',
  REFERENCE_DIFFERENTE: 'REFERENCE_DIFFERENTE',
  DEJA_TRAITE: 'DEJA_TRAITE',
} as const;

// ─── Contrat.statut ─────────────────────────────────────────────────────────

export const CONTRAT_STATUTS: StatutConfig[] = [
  {
    valeur: 'ACTIF',
    label: 'Actif',
    badge: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    hex: '#10b981',
  },
  {
    valeur: 'EXPIRE',
    label: 'Expiré',
    badge: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800',
    hex: '#ef4444',
  },
  {
    valeur: 'SUSPENDU',
    label: 'Suspendu',
    badge: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    hex: '#f59e0b',
  },
];

export const CONTRAT_STATUT_VALEURS: string[] = CONTRAT_STATUTS.map((s) => s.valeur);

// ─── AppelDeFonds.statut ────────────────────────────────────────────────────

export const APPEL_FONDS_STATUTS: StatutConfig[] = [
  {
    valeur: 'EN_ATTENTE',
    label: 'En attente',
    badge: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    hex: '#f59e0b',
  },
  {
    valeur: 'REGLE',
    label: 'Réglé',
    badge: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    hex: '#10b981',
  },
  {
    valeur: 'ANNULE',
    label: 'Annulé',
    badge: 'bg-muted text-muted-foreground border-border',
    hex: '#94a3b8',
  },
];

export const APPEL_FONDS_STATUT_VALEURS: string[] = APPEL_FONDS_STATUTS.map((s) => s.valeur);

/** Transitions autorisées d'un appel de fonds (corrections possibles vers EN_ATTENTE). */
export const APPEL_FONDS_TRANSITIONS: Record<string, string[]> = {
  EN_ATTENTE: ['REGLE', 'ANNULE'],
  REGLE: ['EN_ATTENTE', 'ANNULE'],
  ANNULE: ['EN_ATTENTE'],
};

// ─── Helpers génériques ─────────────────────────────────────────────────────

/** Retourne la config complète d'un statut, ou undefined si valeur inconnue. */
export function getStatutConfig(
  configs: StatutConfig[],
  valeur: string
): StatutConfig | undefined {
  return configs.find((s) => s.valeur === valeur);
}

// ─── Helpers Dossier (compatibilité avec l'ancien format.ts) ────────────────

/** Libellé français d'un statut dossier (fallback : valeur brute). */
export function dossierStatutLabel(statut: string): string {
  return getStatutConfig(DOSSIER_STATUTS, statut)?.label ?? statut;
}

/** Classes de badge d'un statut dossier (fallback : muted). */
export function dossierStatutBadge(statut: string): string {
  return (
    getStatutConfig(DOSSIER_STATUTS, statut)?.badge ??
    'bg-muted text-muted-foreground border-border'
  );
}

/**
 * Vérifie qu'une transition de statut dossier est autorisée.
 * @returns true si la transition DE→VERS est dans la matrice.
 */
export function transitionDossierAutorisee(de: string, vers: string): boolean {
  return (DOSSIER_TRANSITIONS[de] || []).includes(vers);
}

// ─── Cartographie réception TP — factures individuelles d'un dossier TP ─────
// Un numéro TP regroupe 1..N factures individuelles ; la validation et le
// règlement sont suivis FACTURE PAR FACTURE (modèle FactureDossier).

/** Statuts de traitement d'une facture individuelle d'un dossier TP. */
export const FACTURE_STATUTS: StatutConfig[] = [
  {
    valeur: 'EN_ATTENTE',
    label: 'En attente',
    badge: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    hex: '#f59e0b',
  },
  {
    valeur: 'VALIDE',
    label: 'Validée',
    badge: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    hex: '#10b981',
  },
  {
    valeur: 'REGLEE',
    label: 'Réglée',
    badge: 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    hex: '#0ea5e9',
  },
];

/** Libellé français d'un statut de facture (fallback : valeur brute). */
export function factureStatutLabel(statut: string): string {
  return getStatutConfig(FACTURE_STATUTS, statut)?.label ?? statut;
}

/** Classes de badge d'un statut de facture (fallback : muted). */
export function factureStatutBadge(statut: string): string {
  return (
    getStatutConfig(FACTURE_STATUTS, statut)?.badge ??
    'bg-muted text-muted-foreground border-border'
  );
}

/**
 * Vérifie que le rôle est habilité à effectuer la transition DE→VERS.
 * Si aucune règle de rôle n'existe pour cette transition, l'accès est permis
 * (comportement historique conservé).
 */
export function roleAutoriseTransitionDossier(
  de: string,
  vers: string,
  role: string | undefined | null
): boolean {
  const allowed = DOSSIER_ROLE_TRANSITIONS[`${de}_${vers}`];
  if (!allowed) return true;
  if (!role) return true;
  return allowed.includes(role);
}

/** Vérifie qu'une transition appel de fonds est autorisée. */
export function transitionAppelFondsAutorisee(de: string, vers: string): boolean {
  return (APPEL_FONDS_TRANSITIONS[de] || []).includes(vers);
}
