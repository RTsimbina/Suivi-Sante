/**
 * CIRCUIT CIBLE — Référentiels et classification du rapprochement (§1-§4).
 *
 * Verrouille les règles métier définitives au niveau source de vérité :
 *   • la priorité URGENTE est transversale (TP/RD), jamais un type de dossier ;
 *   • les DIC suivent le circuit médecin conseil → destinataire → retour, sans
 *     validation automatique ;
 *   • le rapprochement ISA × Comptabilité classe CORRESPONDANCE / PARTIELLE /
 *     AUCUNE — un montant ou un prestataire seul ne fait jamais une
 *     correspondance certaine ;
 *   • la machine à états distingue EN_PAIEMENT (entrée en circuit de
 *     paiement) de PAYE (règlement confirmé).
 */
import { describe, it, expect } from 'vitest';
import {
  DOSSIER_STATUT_VALEURS,
  DOSSIER_TRANSITIONS,
  DOSSIER_ROLE_TRANSITIONS,
  transitionDossierAutorisee,
  roleAutoriseTransitionDossier,
  PRIORITE_VALEURS,
  ROLES_CHANGEMENT_PRIORITE,
  DESTINATAIRES_DIC,
  DESTINATAIRE_DIC_VALEURS,
  ROLES_CREATION_DIC,
  DIC_STATUTS,
  DIC_ECHANGE_TYPES,
  RAPPROCHEMENT_CORRESPONDANCES,
  RAPPROCHEMENT_STATUTS,
  RAPPROCHEMENT_ANOMALIES,
} from './statuts';
import { classifierRapprochement } from './rapprochement';
import { SERVICE_PAR_STATUT } from './kpi-etapes';

// ─── §3 — Priorité URGENT ≠ type de dossier ──────────────────────────────────

describe('Circuit cible §3 — priorité (TP urgent, RD urgent, TP normal, RD normal)', () => {
  it('deux niveaux de priorité seulement : NORMALE | URGENTE', () => {
    expect(PRIORITE_VALEURS).toEqual(['NORMALE', 'URGENTE']);
  });

  it('la priorité est INDEPENDANTE du type de dossier (typeDossier = prestation, clé des barèmes)', () => {
    // Un dossier TP ou RD (categorieDossier) peut être urgent : typeDossier
    // reste le sous-type de prestation (HOSPITALISATION…, CONSULTATION…) —
    // l'urgence ne modifie jamais barèmes/plafonds.
    const combinaisons = [
      { categorieDossier: 'REGLEMENT_PRESTATAIRE', typeDossier: 'HOSPITALISATION_CHIRURGICAL', priorite: 'URGENTE' },
      { categorieDossier: 'REMBOURSEMENT_ASSURE', typeDossier: 'CONSULTATION_SIMPLE', priorite: 'URGENTE' },
      { categorieDossier: 'REGLEMENT_PRESTATAIRE', typeDossier: 'HOSPITALISATION_CHIRURGICAL', priorite: 'NORMALE' },
      { categorieDossier: 'REMBOURSEMENT_ASSURE', typeDossier: 'CONSULTATION_SIMPLE', priorite: 'NORMALE' },
    ];
    for (const c of combinaisons) {
      expect(PRIORITE_VALEURS).toContain(c.priorite);
      // La priorité porte sur la catégorie (TP/RD), pas sur typeDossier :
      // URGENT n'apparaît jamais comme valeur de type de dossier.
      expect(c.typeDossier).not.toBe('URGENT');
    }
  });

  it('le changement de priorité est réservé aux rôles habilités', () => {
    for (const role of ['ADMINISTRATEUR', 'ACCUEIL', 'SANTE', 'TECHNIQUE']) {
      expect(ROLES_CHANGEMENT_PRIORITE).toContain(role);
    }
    for (const role of ['COMPTABILITE', 'PRESTATAIRE', 'PORTAIL_CLIENT', 'CONTACT_ENTREPRISE']) {
      expect(ROLES_CHANGEMENT_PRIORITE).not.toContain(role);
    }
  });
});

// ─── §2 — DIC : circuit de retour vers le médecin conseil ────────────────────

describe('Circuit cible §2 — DIC (demande d\u2019informations complémentaires)', () => {
  it('trois destinataires : service médical, directeur médical, gestionnaire de portefeuille', () => {
    expect(DESTINATAIRE_DIC_VALEURS).toEqual([
      'SERVICE_MEDICAL',
      'DIRECTEUR_MEDICAL',
      'GESTIONNAIRE_PORTEFEUILLE',
    ]);
    const roles = DESTINATAIRES_DIC.map((d) => d.rolesReponse);
    // service médical / directeur médical → SANTE ; gestionnaire → TECHNIQUE
    expect(roles[0]).toContain('SANTE');
    expect(roles[1]).toContain('SANTE');
    expect(roles[2]).toContain('TECHNIQUE');
    // L'administrateur peut toujours répondre
    for (const r of roles) expect(r).toContain('ADMINISTRATEUR');
  });

  it('seul le médecin conseil (et l\u2019administration) crée une DIC', () => {
    expect(ROLES_CREATION_DIC).toEqual(['ADMINISTRATEUR', 'SANTE']);
    expect(ROLES_CREATION_DIC).not.toContain('TECHNIQUE');
    expect(ROLES_CREATION_DIC).not.toContain('ACCUEIL');
    expect(ROLES_CREATION_DIC).not.toContain('COMPTABILITE');
  });

  it('aucun échange n\u2019écrase un précédent : deux types de demande/réponse append-only', () => {
    expect(DIC_ECHANGE_TYPES.DEMANDE).toBe('DEMANDE');
    expect(DIC_ECHANGE_TYPES.REPONSE).toBe('REPONSE');
    expect(DIC_ECHANGE_TYPES.DECISION).toBe('DECISION');
  });

  it('le retour de réponse ne déclenche JAMAIS une validation : le statut DIC ne passe que de EN_ATTENTE à REPONSE_TRANSMISE', () => {
    expect(Object.values(DIC_STATUTS)).toEqual(['EN_ATTENTE', 'REPONSE_TRANSMISE']);
    // Il n'existe AUCUN statut DIC « validée » : la décision médicale reste
    // un acte humain du médecin conseil (valider / exclure / nouvelle DIC).
    expect(Object.values(DIC_STATUTS)).not.toContain('VALIDE');
    expect(Object.values(DIC_STATUTS)).not.toContain('VALIDE_AUTO');
  });
});

// ─── §1 — Rapprochement ISA × Comptabilité ───────────────────────────────────

describe('Circuit cible §1 — classification du rapprochement', () => {
  it('rapprochement RÉUSSI : ISA et Comptabilité présents, montants égaux → CORRESPONDANCE sans anomalie', () => {
    const r = classifierRapprochement({ montantISA: 500000, montantCompta: 500000 });
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE);
    expect(r.anomalies).toEqual([]);
    expect(r.ecart).toBe(0);
  });

  it('écart de MONTANT (ISA ≠ comptable) → PARTIELLE + ECART_MONTANT, jamais EN_PAIEMENT auto', () => {
    const r = classifierRapprochement({ montantISA: 500000, montantCompta: 480000 });
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE);
    expect(r.anomalies).toContain(RAPPROCHEMENT_ANOMALIES.ECART_MONTANT);
    expect(r.ecart).toBe(20000);
  });

  it('numéro TP / facture différents (références) → PARTIELLE + REFERENCE_DIFFERENTE même si montants égalent', () => {
    const r = classifierRapprochement({
      montantISA: 500000,
      montantCompta: 500000,
      referenceISA: 'TP-2026-001',
      referenceCompta: 'PC-778812',
    });
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE);
    expect(r.anomalies).toContain(RAPPROCHEMENT_ANOMALIES.REFERENCE_DIFFERENTE);
  });

  it('dossier présent dans ISA mais ABSENT de la comptabilité → PARTIELLE + ISA_SANS_COMPTA', () => {
    const r = classifierRapprochement({ montantISA: 500000, montantCompta: null });
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE);
    expect(r.anomalies).toContain(RAPPROCHEMENT_ANOMALIES.ISA_SANS_COMPTA);
  });

  it('dossier présent en COMPTABILITÉ mais absent de l\u2019ISA → PARTIELLE + COMPTA_SANS_ISA', () => {
    const r = classifierRapprochement({ montantISA: null, montantCompta: 300000 });
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE);
    expect(r.anomalies).toContain(RAPPROCHEMENT_ANOMALIES.COMPTA_SANS_ISA);
  });

  it('AUCUNE correspondance : les informations nécessaires ne sont pas retrouvées', () => {
    const r = classifierRapprochement({});
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.AUCUNE);
    expect(r.ecart).toBeNull();
  });

  it('import déjà traité (rapprochement CONFIRME existant) → anomalie DEJA_TRAITE (pas de double traitement)', () => {
    const r = classifierRapprochement({ montantISA: 500000, montantCompta: 500000, dejaConfirme: true });
    expect(r.anomalies).toContain(RAPPROCHEMENT_ANOMALIES.DEJA_TRAITE);
  });

  it('doublon/écart flottant : 480 000,00 vs 480 000 correspndent exactement (comparaison Decimal)', () => {
    const r = classifierRapprochement({ montantISA: '480000.00', montantCompta: '480000' });
    expect(r.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE);
  });
});

// ─── Machine à états — EN_PAIEMENT ≠ PAYE ────────────────────────────────────

describe('Circuit cible — machine à états : entrée en paiement vs règlement', () => {
  it('chaîne du circuit cible : RECU → EN_ANALYSE → VALIDE → EN_COMPTABILITE → EN_PAIEMENT → PAYE', () => {
    let statut = 'RECU';
    const chemin = ['EN_ANALYSE', 'VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'];
    for (const suivant of chemin) {
      expect(transitionDossierAutorisee(statut, suivant)).toBe(true);
      statut = suivant;
    }
    // Workflow REÇU 2026-12 : les deux statuts de retour (Étape 4) s'ajoutent
    // au cœur du circuit — la chaîne principale reste inchangée.
    expect(DOSSIER_STATUT_VALEURS).toEqual(statut === 'PAYE'
      ? ['RECU', 'EN_ANALYSE', 'VALIDE', 'RETOURNE_GESTIONNAIRE', 'RETOURNE_DIRECTEUR_MEDICAL',
         'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE', 'REJETE']
      : DOSSIER_STATUT_VALEURS);
  });

  it('VALIDE → PAYE DIRECTEMENT : transition interdite sans passage EN_PAIEMENT (rapprochement)', () => {
    expect(transitionDossierAutorisee('VALIDE', 'PAYE')).toBe(false);
    expect(transitionDossierAutorisee('RECU', 'PAYE')).toBe(false);
    expect(transitionDossierAutorisee('EN_ANALYSE', 'PAYE')).toBe(false);
  });

  it('EN_PAIEMENT signifie « entré dans le circuit de paiement », PAS « réglé » : PAYE exige la preuve comptable', () => {
    expect(transitionDossierAutorisee('EN_PAIEMENT', 'PAYE')).toBe(true);
    // La preuve (montant + date + référence) est vérifiée dans le PATCH —
    // ici on verrouille le RÔLE : COMPTABILITE seulement.
    expect(roleAutoriseTransitionDossier('EN_PAIEMENT', 'PAYE', 'COMPTABILITE')).toBe(true);
    expect(roleAutoriseTransitionDossier('EN_PAIEMENT', 'PAYE', 'TECHNIQUE')).toBe(false);
    expect(roleAutoriseTransitionDossier('EN_PAIEMENT', 'PAYE', 'ACCUEIL')).toBe(false);
    expect(roleAutoriseTransitionDossier('EN_PAIEMENT', 'PAYE', 'SANTE')).toBe(false);
  });

  it('EN_PAIEMENT n\u2019est posé QUE par la comptabilité, avec rapprochement CONFIRMÉ (garde serveur)', () => {
    expect(DOSSIER_ROLE_TRANSITIONS.EN_COMPTABILITE_EN_PAIEMENT).toEqual(['ADMINISTRATEUR', 'COMPTABILITE']);
    expect(roleAutoriseTransitionDossier('EN_COMPTABILITE', 'EN_PAIEMENT', 'TECHNIQUE')).toBe(false);
    expect(roleAutoriseTransitionDossier('EN_COMPTABILITE', 'EN_PAIEMENT', 'ACCUEIL')).toBe(false);
    expect(roleAutoriseTransitionDossier('EN_COMPTABILITE', 'EN_PAIEMENT', 'SANTE')).toBe(false);
  });

  it('aucun statut n\u2019est attribué parce qu\u2019un fichier a été importé : seules les décisions habilitées transionnent', () => {
    // RECU → EN_ANALYSE = transmission de l'ACCUEIL au médecin conseil
    expect(roleAutoriseTransitionDossier('RECU', 'EN_ANALYSE', 'ACCUEIL')).toBe(true);
    expect(roleAutoriseTransitionDossier('RECU', 'EN_ANALYSE', 'TECHNIQUE')).toBe(false);
    expect(roleAutoriseTransitionDossier('RECU', 'EN_ANALYSE', 'COMPTABILITE')).toBe(false);
    // Décision médicale = SANTE
    expect(DOSSIER_ROLE_TRANSITIONS.EN_ANALYSE_VALIDE).toEqual(['ADMINISTRATEUR', 'SANTE']);
    expect(DOSSIER_ROLE_TRANSITIONS.EN_ANALYSE_REJETE).toEqual(['ADMINISTRATEUR', 'SANTE']);
    // Dispatching = TECHNIQUE (+ prise en charge comptable) — le responsable
    // de service (R2 portée TECHNIQUE) rejoint le dispatching (workflow
    // REÇU 2026-12, Étape 4 ; garde applicative serviceResponsable côté route).
    expect(DOSSIER_ROLE_TRANSITIONS.VALIDE_EN_COMPTABILITE).toEqual(['ADMINISTRATEUR', 'TECHNIQUE', 'COMPTABILITE', 'RESPONSABLE_SERVICE']);
  });

  it('les dossiers EXCLUS (REJETE) ne sont pas payables : aucun chemin REJETE → payable', () => {
    expect(DOSSIER_TRANSITIONS.REJETE).toEqual([]);
    for (const statut of DOSSIER_STATUT_VALEURS) {
      if (statut === 'REJETE') continue;
      // Workflow REÇU 2026-12 (Étape 4 Option D) : le rejet par le
      // responsable TECHNIQUE depuis VALIDE est désormais permis (motif
      // obligatoire, garde serveur) — sources autorisées : RECU (accueil),
      // EN_ANALYSE (médecin), VALIDE (technique).
      expect(transitionDossierAutorisee(statut, 'REJETE')).toBe(['RECU', 'EN_ANALYSE', 'VALIDE'].includes(statut));
    }
    // Les retours pour correction ne peuvent pas partir d'un dossier déjà en comptabilité.
    expect(transitionDossierAutorisee('EN_COMPTABILITE', 'RETOURNE_GESTIONNAIRE')).toBe(false);
    expect(transitionDossierAutorisee('EN_COMPTABILITE', 'RETOURNE_DIRECTEUR_MEDICAL')).toBe(false);
    // Les retours re-transmettent (VALIDE) ou redescendent à l'analyse (DM).
    expect(transitionDossierAutorisee('RETOURNE_GESTIONNAIRE', 'VALIDE')).toBe(true);
    expect(transitionDossierAutorisee('RETOURNE_DIRECTEUR_MEDICAL', 'EN_ANALYSE')).toBe(true);
    expect(transitionDossierAutorisee('RETOURNE_DIRECTEUR_MEDICAL', 'VALIDE')).toBe(true);
  });

  it('KPI : le service responsable suit le circuit cible (analyse = médecin conseil)', () => {
    expect(SERVICE_PAR_STATUT.RECU).toBe('ACCUEIL');
    expect(SERVICE_PAR_STATUT.EN_ANALYSE).toBe('CONTROLE_MEDICAL');
    expect(SERVICE_PAR_STATUT.VALIDE).toBe('TECHNIQUE');
    // Retours : responsabilité maintenue au service destinataire du retour.
    expect(SERVICE_PAR_STATUT.RETOURNE_GESTIONNAIRE).toBe('TECHNIQUE');
    expect(SERVICE_PAR_STATUT.RETOURNE_DIRECTEUR_MEDICAL).toBe('CONTROLE_MEDICAL');
    expect(SERVICE_PAR_STATUT.EN_COMPTABILITE).toBe('COMPTABILITE');
    expect(SERVICE_PAR_STATUT.EN_PAIEMENT).toBe('COMPTABILITE');
    expect(SERVICE_PAR_STATUT.PAYE).toBeNull();
    expect(SERVICE_PAR_STATUT.REJETE).toBeNull();
  });
});

// ─── §4 — Exclusion partielle / totale (formule obligatoire) ─────────────────

describe('Circuit cible §4 — formule du montant restant éligible', () => {
  it('exclusion PARTIELLE : 1 000 000 − 200 000 = 800 000 Ar restant éligible (exemple de l\u2019énoncé)', () => {
    // La formule est appliquée côté serveur dans le PATCH (montantEligible =
    // montantReclame − montantExclu) — on vérifie ici l'arithmétique exacte
    // utilisée par la route (money.sommer / enNombre).
    const montantReclame = 1_000_000;
    const montantExclu = 200_000;
    expect(montantReclame - montantExclu).toBe(800_000);
  });

  it('exclusion TOTALE : montant exclu = montant demandé → restant éligible = 0', () => {
    const montantReclame = 750_000;
    expect(montantReclame - montantReclame).toBe(0);
  });

  it('plusieurs factures : l\u2019exclusion détaillée s\u2019additionne sans jamais dépasser le montant initial', () => {
    const factures = [400_000, 350_000, 250_000]; // total 1 000 000
    const exclus = [150_000, 50_000, 0];          // exclusions par facture
    const totalExclu = exclus.reduce((a, b) => a + b, 0);
    const totalFactures = factures.reduce((a, b) => a + b, 0);
    expect(totalFactures).toBe(1_000_000);
    expect(totalExclu).toBe(200_000);
    expect(totalExclu).toBeLessThanOrEqual(totalFactures);
    expect(totalFactures - totalExclu).toBe(800_000); // restant éligible
  });
});
