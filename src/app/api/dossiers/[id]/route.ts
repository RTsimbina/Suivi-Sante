import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { verifierPlafondAnnuel, fenetreAnnuelle } from "@/lib/plafond-check";
import { logAuditOperation, getUserInfoFromRequest } from '@/lib/audit-log';
import { enNombre, egaux, superieurA, sommer, superieurOuEgal } from "@/lib/money";
import { trouverBaremeValide } from "@/lib/baremes-validite";
import { parseJsonBody } from "@/lib/validation/parse";
import {
  DOSSIER_TRANSITIONS,
  DOSSIER_ROLE_TRANSITIONS,
  PRIORITE_VALEURS,
  ROLES_CHANGEMENT_PRIORITE,
  RAPPROCHEMENT_CORRESPONDANCES,
  RAPPROCHEMENT_STATUTS,
  ROLES_DISPATCH_TECHNIQUE,
} from '@/lib/statuts';
import { synchroniserEtapes, synchroniserEtapeControleMedical } from '@/lib/kpi-etapes';
import { dossierUpdateSchema } from "@/lib/validation";
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';
import {
  creerNotifications,
  utilisateursActifsParRole,
  destinatairesServiceTechnique,
  auteurDepuisHeaders,
  lienDossier,
  NOTIFICATION_TYPES,
} from '@/lib/notifications';

// Matrices centralisées dans src/lib/statuts.ts (DOSSIER_TRANSITIONS / DOSSIER_ROLE_TRANSITIONS)

/** Rôles autorisés à saisir une PREUVE de paiement (montant/date/référence). */
const ROLES_PREUVE_PAIEMENT = ['ADMINISTRATEUR', 'COMPTABILITE'];
/** Rôles autorisés à saisir une exclusion médicale (partielle ou totale). */
const ROLES_EXCLUSION = ['ADMINISTRATEUR', 'SANTE'];
/** Rôles autorisés à modifier le montant validé (décision médicale / finance). */
const ROLES_MONTANT_VALIDE = ['ADMINISTRATEUR', 'SANTE', 'COMPTABILITE'];

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { id } = await params;

    const userRole = request.headers.get('x-user-role');
    const userId = request.headers.get('x-user-id');

    // ─── Validation Zod centralisée (whitelist stricte des champs PATCH) ────
    // Tout champ non déclaré (ex : montantReclame, numeroDossier, historique,
    // montantEligible) est supprimé avant traitement — montantEligible est
    // toujours CALCULÉ côté serveur.
    const parsed = await parseJsonBody(request, dossierUpdateSchema);
    if (!parsed.success) return parsed.response;
    const {
      statut,
      gestionnaireAccueilId,
      gestionnaireTechniqueId,
      gestionnaireComptaId,
      gestionnaireControleMedicalId,
      techniqueAssigneeId,
      santeAssigneeId,
      retourDestinataireId,
      retourMotif,
      assureId,
      montantValide,
      ticketModerateur,
      nSS,
      prestataireId,
      dateSoins,
      moyenPaiement,
      observations,
      motifRejet,
      priorite,
      motifPriorite,
      montantExclu,
      motifExclusion,
      montantPaye,
      datePaiement,
      referencePaiement,
    } = parsed.data;

    // ─── Workflow REÇU 2026-12 — Étape 4 : DISPATCHING technique ────────────
    // L'assignation d'un collaborateur (compte Utilisateur du service
    // TECHNIQUE) et les retours pour correction sont le fait du responsable :
    // ADMINISTRATEUR, TECHNIQUE, RESPONSABLE_SERVICE (portée TECHNIQUE —
    // garde ci-dessous). Toute autre action de dispatch est refusée.
    const dispatchDemande =
      techniqueAssigneeId !== undefined ||
      retourDestinataireId !== undefined ||
      retourMotif !== undefined;
    if (dispatchDemande && (!userRole || !ROLES_DISPATCH_TECHNIQUE.includes(userRole))) {
      return NextResponse.json(
        { erreur: "Seuls le responsable du service TECHNIQUE (rôles TECHNIQUE / RESPONSABLE_SERVICE portée TECHNIQUE) et l'administrateur peuvent assigner un collaborateur technique ou retourner un dossier." },
        { status: 403 }
      );
    }

    // ─── Refonte espaces de travail — affectation nominative médecin-conseil ──
    // L'Accueil affecte le médecin-conseil à la transmission à l'analyse
    // (cahier des charges §2.A) ; l'administrateur peut réaffecter. L'affectation
    // accompagne TOUJOURS la transition vers EN_ANALYSE (validation ci-dessous).
    const affectationSanteDemandee = santeAssigneeId !== undefined;
    if (affectationSanteDemandee && (!userRole || !['ACCUEIL', 'ADMINISTRATEUR'].includes(userRole))) {
      return NextResponse.json(
        { erreur: "Seuls l'accueil (à la transmission à l'analyse) et l'administrateur peuvent affecter un médecin-conseil." },
        { status: 403 }
      );
    }
    if (affectationSanteDemandee && userRole === 'ACCUEIL' && statut !== 'EN_ANALYSE') {
      return NextResponse.json(
        { erreur: "L'affectation d'un médecin-conseil accompagne la transmission du dossier à l'analyse (RECU → EN_ANALYSE)." },
        { status: 400 }
      );
    }

    // RESPONSABLE_SERVICE : portée FORCÉE au service TECHNIQUE, et champs
    // bornés au dispatching (statut, assignation, retours, priorité).
    let estR2Technique = false;
    if (userRole === 'RESPONSABLE_SERVICE') {
      const utilisateurCourant = await db.utilisateur.findUnique({
        where: { id: userId || '' },
        select: { serviceResponsable: true, actif: true },
      });
      if (!utilisateurCourant?.actif || utilisateurCourant.serviceResponsable !== 'TECHNIQUE') {
        return NextResponse.json(
          { erreur: "Le responsable de service ne peut agir sur les dossiers que dans la portée du service TECHNIQUE." },
          { status: 403 }
        );
      }
      estR2Technique = true;
      const champHorsDispatch = [
        gestionnaireAccueilId,
        gestionnaireTechniqueId,
        gestionnaireComptaId,
        gestionnaireControleMedicalId,
        assureId,
        montantValide,
        ticketModerateur,
        nSS,
        prestataireId,
        dateSoins,
        moyenPaiement,
        observations,
        motifRejet,
        montantExclu,
        motifExclusion,
        montantPaye,
        datePaiement,
        referencePaiement,
      ].some((champ) => champ !== undefined);
      if (champHorsDispatch) {
        return NextResponse.json(
          { erreur: "Le responsable du service TECHNIQUE ne peut agir que sur le dispatching : statut (transmission à la comptabilité, retours, rejet), assignation d'un collaborateur technique et priorité." },
          { status: 403 }
        );
      }
    }

    // ─── A-03 : ACCUEIL borne au statut + priorité ──────────────────────────
    // Le circuit cible (A.4) : l'accueil CRÉE et TRANSMET le dossier au
    // service SANTÉ et marque l'urgence à la réception. Il ne prend JAMAIS de
    // décision médicale ni de validation financière — toutes les transitions
    // restent de toute façon contrôlées par DOSSIER_TRANSITIONS +
    // DOSSIER_ROLE_TRANSITIONS plus bas (403).
    if (userRole === 'ACCUEIL') {
      const autreChampPresent = [
        gestionnaireAccueilId,
        gestionnaireTechniqueId,
        gestionnaireComptaId,
        gestionnaireControleMedicalId,
        techniqueAssigneeId,
        // santeAssigneeId AUTORISÉ pour l'accueil : affectation nominative du
        // médecin-conseil à la transmission (refonte espaces de travail) —
        // gardée ci-dessus (rôle + transition EN_ANALYSE uniquement).
        retourDestinataireId,
        retourMotif,
        assureId,
        montantValide,
        ticketModerateur,
        nSS,
        prestataireId,
        dateSoins,
        moyenPaiement,
        observations,
        motifRejet,
        montantExclu,
        motifExclusion,
        montantPaye,
        datePaiement,
        referencePaiement,
      ].some((champ) => champ !== undefined);
      if ((!statut && priorite === undefined) || autreChampPresent) {
        return NextResponse.json(
          { erreur: "Le rôle 'ACCUEIL' ne peut modifier que le statut (transmission) et la priorité du dossier." },
          { status: 403 }
        );
      }
    }

    // ─── R3 (circuit cible) : SANTE = décision médicale ─────────────────────
    // Le médecin conseil analyse, demande une DIC, exclut (partiellement ou
    // totalement) et valide. Il ne touche PAS aux assignations des autres
    // services ni aux données comptables.
    if (userRole === 'SANTE') {
      const champInterdit = [
        gestionnaireAccueilId,
        gestionnaireTechniqueId,
        gestionnaireComptaId,
        techniqueAssigneeId,
        santeAssigneeId,
        retourDestinataireId,
        retourMotif,
        assureId,
        montantValide,
        ticketModerateur,
        nSS,
        prestataireId,
        dateSoins,
        moyenPaiement,
        montantPaye,
        datePaiement,
        referencePaiement,
      ].some((champ) => champ !== undefined);
      if (champInterdit) {
        return NextResponse.json(
          { erreur: "Le rôle 'SANTE' ne peut agir que sur la décision médicale : statut, motif de rejet, exclusion (partielle/totale), priorité, assignation du contrôle médical et observations." },
          { status: 403 }
        );
      }
    }

    // ─── Circuit cible : garde financière — le chargé de sinistre (TECHNIQUE)
    // répartit les dossiers, il ne valide PAS financièrement (D.3).
    if (userRole === 'TECHNIQUE' && montantValide !== undefined) {
      return NextResponse.json(
        { erreur: "Le rôle 'TECHNIQUE' ne peut pas modifier le montant validé (validation médicale / financière)." },
        { status: 403 }
      );
    }

    // ─── Circuit cible : la preuve de paiement est comptable ────────────────
    if ((montantPaye !== undefined || datePaiement !== undefined || referencePaiement !== undefined)
        && userRole && !ROLES_PREUVE_PAIEMENT.includes(userRole)) {
      return NextResponse.json(
        { erreur: "Seuls les rôles 'COMPTABILITE' et 'ADMINISTRATEUR' peuvent saisir les éléments de paiement." },
        { status: 403 }
      );
    }

    const existing = await db.dossier.findUnique({
      where: { id },
      include: { societe: true },
    });

    if (!existing) {
      return NextResponse.json({ erreur: "Dossier introuvable" }, { status: 404 });
    }

    // ─── Refonte espaces de travail — garde de périmètre nominatif (§7) ──────
    // Un dossier affecté nommément n'est modifiable que par son affectataire
    // (ou le destinataire nommé d'un retour) : le collaborateur / le médecin
    // d'à côté ne peut pas traiter le dossier d'un autre, même si la matrice
    // de transitions lui donnerait le droit par statut. Serveur uniquement —
    // un appel API direct ne contourne pas l'interface.
    if (userRole === 'TECHNIQUE' && existing.techniqueAssigneeId && existing.techniqueAssigneeId !== userId) {
      return NextResponse.json(
        { erreur: "Ce dossier est assigné à un autre collaborateur du service Technique — il n'est pas dans votre périmètre de travail." },
        { status: 403 }
      );
    }
    if (userRole === 'SANTE' && existing.santeAssigneeId && existing.santeAssigneeId !== userId && existing.retourDestinataireId !== userId) {
      return NextResponse.json(
        { erreur: "Ce dossier est affecté à un autre médecin-conseil — il n'est pas dans votre périmètre de travail." },
        { status: 403 }
      );
    }

    // ─── Workflow REÇU 2026-12 — verrouillage post-transmission (Étape 1) ────
    // Règle fondamentale : après transmission au contrôle médical, l'ACCUEIL
    // perd le droit de modifier le dossier — contrôle CÔTÉ SERVEUR (un appel
    // API direct ne contourne pas l'interface). Seul le dossier RECU reste
    // actionnable par l'accueil (transmission RECU → EN_ANALYSE / rejet à
    // réception) ; l'ADMINISTRATEUR n'est pas borné par ce verrou.
    if (userRole === 'ACCUEIL' && existing.statut !== 'RECU') {
      return NextResponse.json(
        { erreur: "Dossier transmis : le service ACCUEIL ne peut plus le modifier. Seul le service actuellement responsable du traitement peut agir (contrôle côté backend)." },
        { status: 403 }
      );
    }

    // ─── Circuit cible : priorité URGENTE ≠ type de dossier ─────────────────
    const prioriteChange = priorite !== undefined && priorite !== existing.priorite;
    if (priorite !== undefined && !PRIORITE_VALEURS.includes(priorite)) {
      return NextResponse.json({ erreur: `Priorité invalide (${PRIORITE_VALEURS.join(' | ')}).` }, { status: 400 });
    }
    if (prioriteChange && (!userRole || !ROLES_CHANGEMENT_PRIORITE.includes(userRole))) {
      return NextResponse.json(
        { erreur: `Le rôle '${userRole}' n'est pas autorisé à changer la priorité d'un dossier.` },
        { status: 403 }
      );
    }

    // ─── Circuit cible : exclusion médicale partielle / totale ──────────────
    // montantEligible = montantReclame − montantExclu (formule obligatoire).
    // TOTALE : montant exclu = montant demandé → statut REJETE (exclusion).
    // PARTIELLE : le dossier reste exploitable avec le montant restant éligible.
    const exclusionDemandee = montantExclu !== undefined;
    let statutEffectif = statut;
    if (exclusionDemandee) {
      if (!userRole || !ROLES_EXCLUSION.includes(userRole)) {
        return NextResponse.json(
          { erreur: "Seuls les rôles 'SANTE' et 'ADMINISTRATEUR' peuvent décider d'une exclusion médicale." },
          { status: 403 }
        );
      }
      if (existing.statut !== 'EN_ANALYSE') {
        return NextResponse.json(
          { erreur: "L'exclusion médicale ne s'applique qu'à un dossier en analyse (EN_ANALYSE) — décision du médecin conseil." },
          { status: 409 }
        );
      }
      if (!motifExclusion || !motifExclusion.trim()) {
        return NextResponse.json(
          { erreur: "Un motif d'exclusion est obligatoire (exclusion partielle ou totale)." },
          { status: 400 }
        );
      }
      const exclu = enNombre(montantExclu) ?? 0;
      const reclame = enNombre(existing.montantReclame) ?? 0;
      if (superieurA(exclu, reclame)) {
        return NextResponse.json(
          { erreur: `Le montant exclu (${exclu}) ne peut pas dépasser le montant initial demandé (${reclame}).` },
          { status: 400 }
        );
      }
      const totale = egaux(exclu, reclame);
      if (totale) {
        // Exclusion totale : décision médicale REJETE (rôle SANTE/ADMIN via
        // la matrice EN_ANALYSE_REJETE), motif porté par motifExclusion et
        // motifRejet (affichage portails), montant initial JAMAIS écrasé.
        if (statutEffectif && statutEffectif !== 'REJETE') {
          return NextResponse.json(
            { erreur: "Une exclusion totale impose le statut REJETE — aucun autre statut ne peut être demandé simultanément." },
            { status: 400 }
          );
        }
        statutEffectif = 'REJETE';
      } else if (statutEffectif && statutEffectif !== existing.statut) {
        return NextResponse.json(
          { erreur: "Une exclusion partielle conserve le dossier en analyse — la validation suit, avec le montant restant éligible." },
          { status: 400 }
        );
      }
    }

    // ─── Workflow REÇU 2026-12 — commentaire obligatoire au rejet ────────────
    // Toute transition vers REJETE (décision médicale, exclusion totale,
    // rejet du responsable technique) exige un MOTIF explicite (≥ 10
    // caractères) : porté par motifRejet, ou par motifExclusion pour une
    // exclusion totale (reporté dans motifRejet à l'enregistrement).
    const motifRejetEffectif = (motifRejet ?? motifExclusion ?? '').trim();
    if (statutEffectif === 'REJETE' && motifRejetEffectif.length < 10) {
      return NextResponse.json(
        { erreur: 'Un commentaire justifiant le rejet est obligatoire (10 caractères minimum) — le dossier est clôturé et cette décision doit pouvoir être auditée.' },
        { status: 400 }
      );
    }

    // ─── Workflow REÇU 2026-12 — retours pour correction (Étape 4 B/C) ───────
    // Retour au gestionnaire de portefeuille (TECHNIQUE nommé) ou au
    // directeur médical (SANTE nommé) : destinataire + motif OBLIGATOIRES.
    // Les champs retour* sans transition de retour sont refusés (aucune
    // modification confuse du dossier).
    const retourDemande =
      statutEffectif === 'RETOURNE_GESTIONNAIRE' || statutEffectif === 'RETOURNE_DIRECTEUR_MEDICAL';
    if (retourDemande) {
      const motifRetour = (retourMotif ?? '').trim();
      if (motifRetour.length < 10) {
        return NextResponse.json(
          { erreur: 'Un commentaire expliquant les corrections ou informations attendues est obligatoire (10 caractères minimum).' },
          { status: 400 }
        );
      }
      if (!retourDestinataireId) {
        return NextResponse.json(
          { erreur: statutEffectif === 'RETOURNE_GESTIONNAIRE'
            ? "Le destinataire du retour (gestionnaire de portefeuille, service TECHNIQUE) doit être nommé."
            : "Le destinataire du retour (directeur médical, service CONTRÔLE MÉDICAL) doit être nommé." },
          { status: 400 }
        );
      }
      const destinataire = await db.utilisateur.findUnique({
        where: { id: retourDestinataireId },
        select: { id: true, nom: true, role: true, actif: true },
      });
      const roleAttendu = statutEffectif === 'RETOURNE_GESTIONNAIRE' ? 'TECHNIQUE' : 'SANTE';
      if (!destinataire || !destinataire.actif || destinataire.role !== roleAttendu) {
        return NextResponse.json(
          { erreur: `Le destinataire du retour doit être un utilisateur actif du service ${roleAttendu === 'TECHNIQUE' ? 'TECHNIQUE (gestionnaire de portefeuille)' : 'CONTRÔLE MÉDICAL (directeur médical)'}.` },
          { status: 400 }
        );
      }
    } else if ((retourDestinataireId !== undefined || retourMotif !== undefined)) {
      return NextResponse.json(
        { erreur: "Le destinataire et le motif de retour ne s'appliquent qu'aux transitions de retour (RETOURNE_GESTIONNAIRE / RETOURNE_DIRECTEUR_MEDICAL)." },
        { status: 400 }
      );
    }

    // ─── Refonte espaces de travail — validation de l'affectation médicale ────
    // Le médecin-conseil affecté doit être un compte Utilisateur ACTIF du
    // service SANTE, et l'affectation ne s'applique qu'à un dossier transmis
    // à l'analyse (EN_ANALYSE).
    if (santeAssigneeId !== undefined && santeAssigneeId) {
      const medecin = await db.utilisateur.findUnique({
        where: { id: santeAssigneeId },
        select: { id: true, nom: true, role: true, actif: true },
      });
      if (!medecin || !medecin.actif || medecin.role !== 'SANTE') {
        return NextResponse.json(
          { erreur: "Le médecin-conseil affecté doit être un utilisateur actif du service Contrôle médical." },
          { status: 400 }
        );
      }
      const statutPourAffectation = statutEffectif ?? existing.statut;
      if (statutPourAffectation !== 'EN_ANALYSE') {
        return NextResponse.json(
          { erreur: "L'affectation d'un médecin-conseil ne s'applique qu'à un dossier transmis à l'analyse (EN_ANALYSE)." },
          { status: 409 }
        );
      }
    }

    // ─── Workflow REÇU 2026-12 — assignation du collaborateur technique ──────
    // Le dossier assigné doit être un compte Utilisateur ACTIF du service
    // TECHNIQUE, et l'assignation ne s'applique qu'aux dossiers VALIDÉS
    // (file du dispatching — Étape 4).
    if (techniqueAssigneeId !== undefined && techniqueAssigneeId) {
      const assigne = await db.utilisateur.findUnique({
        where: { id: techniqueAssigneeId },
        select: { id: true, nom: true, role: true, actif: true },
      });
      if (!assigne || !assigne.actif || assigne.role !== 'TECHNIQUE') {
        return NextResponse.json(
          { erreur: "Le collaborateur assigné doit être un utilisateur actif du service TECHNIQUE." },
          { status: 400 }
        );
      }
      const statutPourAssignation = statutEffectif ?? existing.statut;
      if (statutPourAssignation !== 'VALIDE') {
        return NextResponse.json(
          { erreur: "L'assignation à un collaborateur technique ne s'applique qu'à un dossier validé (VALIDE) — file du dispatching." },
          { status: 409 }
        );
      }
    }

    // ─── Partie 1 : Changement de statut ─────────────────────────────────
    const updateData: Record<string, unknown> = {};
    const assignComments: string[] = [];
    const commentaireStatut: string[] = [];

    // BIZ-1 : montant validé applicatif après ce PATCH (null si absent/vidé)
    const nouveauMontantValide = montantValide !== undefined ? (montantValide || null) : null;
    // Circuit cible : montant soumis au barème/plafond = montant restant
    // éligible (exclusion partielle), sinon montant demandé.
    const montantEligibleEffectif: number | null = exclusionDemandee
      ? (enNombre(existing.montantReclame) ?? 0) - (enNombre(montantExclu) ?? 0)
      : (existing.montantEligible ? enNombre(existing.montantEligible) : null);
    const montantSoumisPlafond = montantEligibleEffectif ?? (enNombre(existing.montantReclame) ?? 0);

    if (statutEffectif) {
      // Le schéma Zod garantit déjà que statut ∈ VALID_STATUTS.
      if (existing.statut === statutEffectif) {
        return NextResponse.json({ erreur: `Le dossier est déjà dans le statut "${statutEffectif}"` },
          { status: 400 }
        );
      }

      const allowed = DOSSIER_TRANSITIONS[existing.statut] || [];
      if (!allowed.includes(statutEffectif)) {
        return NextResponse.json({ erreur: `Transition non autorisée de "${existing.statut}" vers "${statutEffectif}"` },
          { status: 400 }
        );
      }

      const transitionKey = `${existing.statut}_${statutEffectif}`;
      const allowedRoles = DOSSIER_ROLE_TRANSITIONS[transitionKey];

      if (allowedRoles && userRole && !allowedRoles.includes(userRole)) {
        return NextResponse.json({ erreur: `Le rôle '${userRole}' n'est pas autorisé à effectuer la transition de "${existing.statut}" vers "${statutEffectif}"` },
          { status: 403 }
        );
      }

      // ─── Circuit cible §1.3 : EN_PAIEMENT = rapprochement conforme ────────
      // Impossible de passer en paiement sur la seule base d'un import ou d'une
      // affectation : le dernier rapprochement du dossier doit être CONFIRMÉ
      // (automatiquement — CORRESPONDANCE sans anomalie — ou manuellement avec
      // justification pour un rapprochement partiel vérifié).
      if (existing.statut === 'EN_COMPTABILITE' && statutEffectif === 'EN_PAIEMENT') {
        const dernierRapprochement = await db.rapprochementLigne.findFirst({
          where: { dossierId: id, statutRapprochement: RAPPROCHEMENT_STATUTS.CONFIRME },
          orderBy: { date: 'desc' },
        });
        if (!dernierRapprochement) {
          return NextResponse.json(
            {
              erreur: 'Transition bloquée : aucun rapprochement ISA × Comptabilité CONFIRMÉ pour ce dossier. ' +
                'Lancez le rapprochement (POST /api/comptabilite/rapprochement) puis confirmez-le.',
              raison: 'RAPPROCHEMENT_REQUIS',
            },
            { status: 422 }
          );
        }
        if (dernierRapprochement.correspondance !== RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE
            && !dernierRapprochement.justificationConfirmation) {
          return NextResponse.json(
            {
              erreur: 'Transition bloquée : le rapprochement du dossier est PARTIEL (écarts détectés) et n\u2019a pas été ' +
                'confirmé manuellement avec justification. Aucun passage automatique en paiement d\u2019un rapprochement incomplet.',
              raison: 'RAPPROCHEMENT_INCOMPLET',
              anomalies: JSON.parse(dernierRapprochement.anomalies || '[]'),
            },
            { status: 422 }
          );
        }
        commentaireStatut.push(
          `EN_PAIEMENT — rapprochement ISA × Comptabilité confirmé (${dernierRapprochement.correspondance}, ` +
          `écart : ${dernierRapprochement.ecart ?? 0})`,
        );
      }

      // ─── Circuit cible §1 : PAYÉ = preuve comptable ───────────────────────
      // EN_PAIEMENT signifie « entré dans le circuit de paiement », PAS
      // « réglé » : le règlement réel exige montant + date + référence.
      if (existing.statut === 'EN_PAIEMENT' && statutEffectif === 'PAYE') {
        const payeEffectif = montantPaye !== undefined ? (montantPaye || null) : existing.montantPaye;
        const dateEffectif = datePaiement !== undefined ? datePaiement : existing.datePaiement;
        const referenceEffectif = referencePaiement !== undefined ? referencePaiement : existing.referencePaiement;
        if (!payeEffectif || (enNombre(payeEffectif) ?? 0) <= 0) {
          return NextResponse.json(
            {
              erreur: 'Transition bloquée : le statut PAYE exige une preuve comptable (montant payé). ' +
                'EN_PAIEMENT ne signifie pas que le règlement a été exécuté.',
              raison: 'PREUVE_PAIEMENT_REQUISE',
            },
            { status: 422 }
          );
        }
        if (!dateEffectif || !referenceEffectif || !referenceEffectif.trim()) {
          return NextResponse.json(
            {
              erreur: 'Transition bloquée : le statut PAYE exige une preuve comptable (date de paiement + référence de paiement).',
              raison: 'PREUVE_PAIEMENT_REQUISE',
            },
            { status: 422 }
          );
        }
        commentaireStatut.push('PAYE — règlement confirmé par la comptabilité (montant, date et référence de paiement enregistrés)');
      }

      // ─── Vérification du plafond à la transition EN_ANALYSE → VALIDE ──
      // Circuit cible §4.4 : le barème et les plafonds portent sur le MONTANT
      // RESTANT ÉLIGIBLE (après exclusion partielle), jamais sur le montant
      // exclu ni deux fois le même dossier.
      if (existing.statut === 'EN_ANALYSE' && statutEffectif === 'VALIDE') {
        const dossierAssureId = assureId || existing.assureId;
        if (dossierAssureId) {
          const plafondResult = await verifierPlafondAnnuel({
            assureId: dossierAssureId,
            societeId: existing.societeId,
            typeActe: existing.typeDossier,
            montantDemande: montantSoumisPlafond,
            prestataireId: prestataireId || existing.prestataireId || undefined,
            excludeDossierId: id,
            // P1 : tarification à la date de la prestation du dossier.
            datePrestation: existing.dateSoins ?? existing.dateReception,
            dateReception: existing.dateReception, // BIZ-2 : fenêtre = année de réception
          });

          // Bloquer si plafond épuisé
          if (!plafondResult.autorise &&
              ['ASSURE_INACTIF', 'PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'PRESTATAIRE_INACTIF'].includes(plafondResult.raison)) {
            return NextResponse.json({ erreur: `Transition bloquée : ${plafondResult.message}`,
                plafondAtteint: true,
                plafondDetails: plafondResult.details,
                raison: plafondResult.raison,
              },
              { status: 422 }
            );
          }

          // Auto-calcul du ticket modérateur depuis les details du plafond
          if (plafondResult.details && !existing.ticketModerateur) {
            updateData.ticketModerateur = plafondResult.details.ticketModerateur || null;
          }
        }
      }
    }

    // ─── Partie 2 : Champs modifiables ────────────────────────────────────

    // Gestionnaires
    if (gestionnaireAccueilId !== undefined) {
      updateData.gestionnaireAccueilId = gestionnaireAccueilId || null;
      if (gestionnaireAccueilId && !existing.gestionnaireAccueilId) {
        assignComments.push('Assigné à un gestionnaire Accueil');
      }
    }
    if (gestionnaireTechniqueId !== undefined) {
      updateData.gestionnaireTechniqueId = gestionnaireTechniqueId || null;
      if (gestionnaireTechniqueId && !existing.gestionnaireTechniqueId) {
        assignComments.push('Assigné à un gestionnaire Technique');
      }
    }
    if (gestionnaireComptaId !== undefined) {
      updateData.gestionnaireComptaId = gestionnaireComptaId || null;
      if (gestionnaireComptaId && !existing.gestionnaireComptaId) {
        assignComments.push('Assigné à un gestionnaire Comptabilité');
      }
    }
    // ─── R3 — Assignation native du contrôle médical ─────────────────────────
    // Même mécanique que les services du circuit ; l'étape KPI ouverte du
    // contrôle médical est synchronisée (complétion / réaffectation /
    // désaffectation) dans la transaction ci-dessous.
    if (gestionnaireControleMedicalId !== undefined) {
      updateData.gestionnaireControleMedicalId = gestionnaireControleMedicalId || null;
      if (gestionnaireControleMedicalId && !existing.gestionnaireControleMedicalId) {
        assignComments.push('Assigné à un gestionnaire Contrôle médical');
      }
    }

    // ─── Workflow REÇU 2026-12 — Étape 4 : assignation du collaborateur ──────
    if (techniqueAssigneeId !== undefined) {
      updateData.techniqueAssigneeId = techniqueAssigneeId || null;
      if (techniqueAssigneeId && !existing.techniqueAssigneeId) {
        assignComments.push('Assigné à un collaborateur du service Technique');
      }
    }

    // ─── Refonte espaces de travail — affectation nominative médecin-conseil ──
    if (santeAssigneeId !== undefined) {
      updateData.santeAssigneeId = santeAssigneeId || null;
      if (santeAssigneeId && !existing.santeAssigneeId) {
        assignComments.push('Affecté à un médecin-conseil du contrôle médical');
      }
    }

    // ─── Workflow REÇU 2026-12 — Étape 4 B/C : effet des retours ─────────────
    // Le dossier quitte la file du collaborateur assigné et appartient au
    // destinataire du retour (droits réactivés pour lui via la matrice
    // DOSSIER_ROLE_TRANSITIONS) ; l'historique porte le motif.
    if (retourDemande) {
      const motifRetour = (retourMotif ?? '').trim();
      updateData.retourDestinataireId = retourDestinataireId || null;
      updateData.retourMotif = motifRetour;
      updateData.retourneLe = new Date();
      updateData.techniqueAssigneeId = null;
      commentaireStatut.push(
        statutEffectif === 'RETOURNE_GESTIONNAIRE'
          ? `Retour au gestionnaire de portefeuille — motif : ${motifRetour}`
          : `Retour au directeur médical — motif : ${motifRetour}`,
      );
    }

    // Assuré
    if (assureId !== undefined) {
      updateData.assureId = assureId || null;
    }

    // Prestataire
    if (prestataireId !== undefined) {
      updateData.prestataireId = prestataireId || null;
    }

    // Champs financiers et administratifs
    if (montantValide !== undefined) {
      const newMontantValide = montantValide || null;
      // ─── BIZ-1 : re-vérification du plafond dès qu'un assureId existe ──────
      // Ancien comportement : le contrôle ne portait que sur quatre statuts
      // (VALIDE, EN_COMPTABILITE, EN_PAIEMENT, PAYE) — un montant validé
      // envoyé avec la transition EN_ANALYSE → VALIDE (ou posé sur un dossier
      // RECU) contournait totalement le plafond. Le dépassement de reliquat
      // (MONTANT_DEPASSE_RELIQUAT) est désormais bloquant : la consommation
      // annuelle cumule montantPaye ?? montantValide ?? montantReclame, un
      // montant validé supérieur au reliquat pulvérisait le plafond.
      // (Règle « dépassement autorisé sur approbation spéciale » à valider
      // fonctionnellement — décision n°1 du rapport.)
      if (newMontantValide !== null && !egaux(newMontantValide, existing.montantValide)
          && !!(assureId || existing.assureId)) {
        const plafondRecheck = await verifierPlafondAnnuel({
          assureId: assureId || existing.assureId || undefined,
          societeId: existing.societeId,
          typeActe: existing.typeDossier,
          montantDemande: newMontantValide,
          excludeDossierId: id,
          // P1 : tarification à la date de la prestation du dossier.
          datePrestation: existing.dateSoins ?? existing.dateReception,
          dateReception: existing.dateReception, // BIZ-2 : fenêtre = année de réception
        });
        if (!plafondRecheck.autorise &&
            ['PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'MONTANT_DEPASSE_RELIQUAT'].includes(plafondRecheck.raison)) {
          return NextResponse.json(
            { erreur: `Modification bloquée : ${plafondRecheck.message}`, plafondAtteint: true, plafondDetails: plafondRecheck.details },
            { status: 422 }
          );
        }
      }
      updateData.montantValide = newMontantValide;
    }
    if (ticketModerateur !== undefined) {
      // Verifier que le ticket modérateur ne depasse pas le montant reclame
      // (la non-négativité et le type number sont garantis par le schéma Zod).
      const tm = ticketModerateur ?? 0;
      // Comparaison exacte Decimal (plan P3) — isZero car un objet Decimal
      // est toujours truthy, contrairement au number 0 de l'ancien schéma.
      if (!existing.montantReclame.isZero() && superieurA(tm, existing.montantReclame)) {
        return NextResponse.json({ erreur: "Le ticket modérateur ne peut pas depasser le montant reclame." }, { status: 400 });
      }
      updateData.ticketModerateur = ticketModerateur || null;
    }
    if (nSS !== undefined) updateData.nSS = nSS || null;
    if (dateSoins !== undefined) updateData.dateSoins = dateSoins ?? null;
    if (moyenPaiement !== undefined) updateData.moyenPaiement = moyenPaiement || null;
    if (observations !== undefined) updateData.observations = observations || null;
    if (motifRejet !== undefined) updateData.motifRejet = motifRejet || null;

    // ─── Circuit cible : preuve de paiement (COMPTABILITE) ──────────────────
    if (montantPaye !== undefined) updateData.montantPaye = montantPaye || null;
    if (datePaiement !== undefined) updateData.datePaiement = datePaiement ?? null;
    if (referencePaiement !== undefined) updateData.referencePaiement = referencePaiement || null;

    // ─── Circuit cible : priorité ────────────────────────────────────────────
    if (priorite !== undefined) {
      updateData.priorite = priorite;
      if (prioriteChange) {
        updateData.prioriteParId = userId || null;
        updateData.prioriteLe = new Date();
        commentaireStatut.push(
          priorite === 'URGENTE'
            ? `Priorité URGENTE posée${motifPriorite ? ` — motif : ${motifPriorite}` : ''}`
            : 'Priorité ramenée à NORMALE',
        );
        if (motifPriorite !== undefined) updateData.motifPriorite = motifPriorite || null;
      }
    }

    // ─── Circuit cible : exclusion médicale ──────────────────────────────────
    if (exclusionDemandee) {
      const exclu = enNombre(montantExclu) ?? 0;
      const reclame = enNombre(existing.montantReclame) ?? 0;
      const totale = egaux(exclu, reclame);
      const reste = sommer([existing.montantReclame, -exclu]);
      updateData.montantExclu = montantExclu;
      updateData.montantEligible = reste;
      updateData.typeExclusion = totale ? 'TOTALE' : 'PARTIELLE';
      updateData.motifExclusion = motifExclusion || null;
      updateData.excluParId = userId || null;
      updateData.excluLe = new Date();
      if (totale) {
        // Compatibilité affichage portails : le motif de rejet porte le motif
        // d'exclusion. Le montant initial (montantReclame) n'est JAMAIS écrasé.
        updateData.motifRejet = motifExclusion || null;
        commentaireStatut.push(
          `Exclusion TOTALE — montant exclu : ${exclu}, montant restant éligible : 0. Motif : ${motifExclusion}`,
        );
      } else {
        commentaireStatut.push(
          `Exclusion PARTIELLE — montant demandé : ${reclame}, montant exclu : ${exclu}, ` +
          `montant restant éligible : ${reste}. Motif : ${motifExclusion}`,
        );
      }
    }

    // Auto-set dateTraitementTechnique si transition vers EN_ANALYSE
    if (statutEffectif === 'EN_ANALYSE' && !existing.dateTraitementTechnique) {
      updateData.dateTraitementTechnique = new Date();
    }
    // Auto-set dateReceptionDecompte si transition vers EN_COMPTABILITE
    if (statutEffectif === 'EN_COMPTABILITE' && !existing.dateReceptionDecompte) {
      updateData.dateReceptionDecompte = new Date();
    }

    // Si ni statut ni gestionnaire ni autre champ à modifier
    if (!statutEffectif && Object.keys(updateData).length === 0) {
      return NextResponse.json({ erreur: "Aucune modification demandée" },
        { status: 400 }
      );
    }

    // ─── Historique ────────────────────────────────────────────────────────
    // P3 : parse tolérant centralisé (historique-dossier.ts) — les entrées
    // vénérables atypiques sont préservées, jamais écartées du re-merge.
    const currentHistorique: unknown[] = parserHistorique(existing.historique);

    const newHistorique = [...currentHistorique];

    if (statutEffectif) {
      // P3 : typage Zod à l'écriture — l'entrée est validée (strict)
      newHistorique.push(validerEntreeHistorique({
        date: new Date().toISOString(),
        statut: statutEffectif,
        statutPrecedent: existing.statut,
        commentaire: commentaireStatut.length > 0
          ? commentaireStatut.join(' ; ')
          : 'Changement de statut',
        ...(userId ? { userId } : {}),
      }));
    } else if (commentaireStatut.length > 0) {
      // Circuit cible : une PRIORITÉ seule ou une EXCLUSION PARTIELLE (sans
      // transition) est aussi un événement tracé du dossier — l'historique
      // conserve l'auteur, la date et le détail (montants, motif).
      newHistorique.push(validerEntreeHistorique({
        date: new Date().toISOString(),
        statut: existing.statut,
        commentaire: commentaireStatut.join(' ; '),
        ...(userId ? { userId } : {}),
      }));
    }

    if (assignComments.length > 0) {
      newHistorique.push(validerEntreeHistorique({
        date: new Date().toISOString(),
        statut: statutEffectif ?? existing.statut,
        commentaire: assignComments.join('. '),
        ...(userId ? { userId } : {}),
      }));
    }

    // ─── P2-04D8 : sérialisation des remboursements simultanés ─────────────
    // C'est la transition RECU → EN_ANALYSE qui fait ENTRER un dossier dans
    // la consommation annuelle (statuts EN_ANALYSE..PAYE comptent) : deux
    // dossiers passant simultanément en analyse sur un même reliquat doivent
    // être SÉRALISÉS (verrou FOR UPDATE du barème + re-vérification dans la
    // même transaction), sinon le plafond annuel restant est dépassé.
    // La transition EN_ANALYSE → VALIDE est aussi vérifiée en transaction
    // (montants modifiés, pré-réservations concurrentes).
    const transitionEntreeConsommation =
      statutEffectif === 'EN_ANALYSE' && existing.statut === 'RECU' && !!(assureId || existing.assureId);
    const transitionValide =
      statutEffectif === 'VALIDE' && existing.statut === 'EN_ANALYSE' && !!(assureId || existing.assureId);
    // BIZ-1 : un changement de montantValide sur un dossier DÉJÀ en
    // consommation modifie le plafond consommé — il est sérialisé comme les
    // transitions (verrou FOR UPDATE + re-vérification dans la transaction).
    const montantValideChange =
      montantValide !== undefined &&
      (montantValide || null) !== null &&
      !egaux(montantValide, existing.montantValide) &&
      !!(assureId || existing.assureId);
    const statutConsommant = ['EN_ANALYSE', 'VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'].includes(existing.statut);
    const transitionSerrialisee =
      transitionEntreeConsommation || transitionValide || (montantValideChange && statutConsommant);

    // ─── Mise à jour ──────────────────────────────────────────────────────
    // Transaction unique : contrôle de plafond (verrou FOR UPDATE du barème,
    // re-vérification READ COMMITTED) ET traçabilité KPI (périodes de
    // responsabilité) committés ensemble — aucune étape orpheline.
    const updated = await db.$transaction(async (tx) => {
      if (transitionSerrialisee) {
        const baremeTx = await trouverBaremeValide(tx, {
          societeId: existing.societeId,
          prestation: existing.typeDossier,
          date: existing.dateSoins ?? existing.dateReception,
        });
        if (baremeTx) {
          // FOR UPDATE : l'opération concurrente attend le commit, puis
          // relit une consommation à jour (READ COMMITTED).
          await tx.$queryRaw`SELECT "id" FROM "Bareme" WHERE "id" = ${baremeTx.id} FOR UPDATE`;
          // BIZ-2 : même fenêtre annuelle que verifierPlafondAnnuel
          // (année de la réception du dossier — plus d'année courante).
          const fenetreTx = fenetreAnnuelle(existing.dateReception ?? new Date());
          const dossiersAnnee = await tx.dossier.findMany({
            where: {
              assureId: assureId || existing.assureId,
              societeId: existing.societeId,
              typeDossier: existing.typeDossier,
              dateReception: {
                gte: fenetreTx.debut,
                lte: fenetreTx.fin,
              },
              statut: { in: ['EN_ANALYSE', 'VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'] },
              id: { not: id },
            },
            select: { montantPaye: true, montantValide: true, montantEligible: true, montantReclame: true },
          });
          // Circuit cible §4.4 : la consommation porte sur le montant restant
          // éligible quand une exclusion partielle a été décidée — les montants
          // exclus ne sont jamais comptés deux fois.
          const consomme = sommer(
            dossiersAnnee.map(d =>
              d.montantPaye ?? d.montantValide
                ?? (d.montantEligible ? enNombre(d.montantEligible) : null)
                ?? d.montantReclame),
          );
          if (transitionEntreeConsommation || transitionValide) {
            // ─── BIZ-1 : contrôle sur le montant EFFECTIVEMENT consommé ──
            // Après la transition, le dossier consomme le montant restant
            // éligible (exclusion partielle) sinon max(montantReclame,
            // montantValide) — symétriquement à la branche d'entrée.
            const maxConsommable = montantEligibleEffectif
              ? Math.max(
                  montantEligibleEffectif,
                  enNombre(montantValide ?? existing.montantValide) ?? 0,
                )
              : Math.max(
                  enNombre(existing.montantReclame) ?? 0,
                  enNombre(montantValide ?? existing.montantValide) ?? 0,
                );
            if (superieurOuEgal(
              consomme.plus(maxConsommable),
              baremeTx.plafond,
            )) {
              throw new Error(
                `PLAFOND_ATTEINT_TRANSACTION: Plafond ${existing.typeDossier} atteint lors de la ${transitionValide ? 'validation' : 'passage en analyse'}`,
              );
            }
          } else if (montantValideChange) {
            // ─── BIZ-1 : montantValide modifié hors transition ──────────
            // La contribution future du dossier au plafond devient
            // montantPaye ?? nouveau montantValide ?? montant éligible ?? montantReclame.
            const contributionFuture = existing.montantPaye
              ?? nouveauMontantValide
              ?? montantEligibleEffectif
              ?? existing.montantReclame;
            if (superieurOuEgal(
              consomme.plus(enNombre(contributionFuture) ?? 0),
              baremeTx.plafond,
            )) {
              throw new Error(
                `PLAFOND_ATTEINT_TRANSACTION: Plafond ${existing.typeDossier} atteint lors de la modification du montant validé`,
              );
            }
          }
        }
      }

      const dossier = await tx.dossier.update({
        where: { id },
        data: {
          ...(statutEffectif ? { statut: statutEffectif } : {}),
          ...updateData,
          historique: serialiserHistorique(newHistorique),
        },
        include: {
          societe: true,
          gestionnaireAccueil: true,
          gestionnaireTechnique: true,
          gestionnaireCompta: true,
        },
      });

      // ─── KPI : synchronisation des périodes de responsabilité ─────────────
      // Fermeture de l'étape du service quitté, ouverture de la nouvelle,
      // réaffectation si un gestionnaire change — chaque période reste
      // attribuée à son responsable (aucun transfert de temps au dernier).
      await synchroniserEtapes(tx, {
        dossierId: id,
        statutAvant: existing.statut,
        statutApres: statutEffectif ?? null,
        gestionnairesApres: {
          ACCUEIL: updateData.gestionnaireAccueilId !== undefined
            ? (updateData.gestionnaireAccueilId as string | null)
            : existing.gestionnaireAccueilId,
          TECHNIQUE: updateData.gestionnaireTechniqueId !== undefined
            ? (updateData.gestionnaireTechniqueId as string | null)
            : existing.gestionnaireTechniqueId,
          COMPTABILITE: updateData.gestionnaireComptaId !== undefined
            ? (updateData.gestionnaireComptaId as string | null)
            : existing.gestionnaireComptaId,
          CONTROLE_MEDICAL: updateData.gestionnaireControleMedicalId !== undefined
            ? (updateData.gestionnaireControleMedicalId as string | null)
            : existing.gestionnaireControleMedicalId,
        },
        userId,
        userRole,
        source: 'CIRCUIT',
      });

      // ─── R3 : synchronisation de l'étape KPI du contrôle médical ──────────
      // Le contrôle médical est hors circuit des statuts : l'alignement de son
      // étape ouverte sur l'assignation (complétion / réaffectation /
      // désaffectation) est fait ici, dans la même transaction.
      if (updateData.gestionnaireControleMedicalId !== undefined) {
        await synchroniserEtapeControleMedical(
          tx, id, (updateData.gestionnaireControleMedicalId as string | null),
        );
      }

      // ─── Workflow REÇU 2026-12 : notifications in-app du circuit ────────────
      // Créées DANS la transaction (jamais de notification fantôme) ; un
      // échec est journalisé sans annuler l'action (creerNotifications).
      // Les utilisateurs non concernés ne reçoivent rien ; l'expéditeur
      // jamais lui-même (gestion dans creerNotifications).
      const auteur = auteurDepuisHeaders(request.headers);
      const numero = dossier.numeroDossier ?? existing.numeroDossier;
      const baseNotification = {
        dossierId: id,
        numeroDossier: numero,
        expediteurId: auteur.id,
        expediteurNom: auteur.nom,
        expediteurRole: auteur.role,
      };
      const sujetDossier = `Dossier ${numero} — ${existing.beneficiaire}`;

      if (statutEffectif === 'EN_ANALYSE') {
        // Transmission à l'analyse. Refonte espaces de travail : si le dossier
        // est affecté nommément (affectation posée dans ce PATCH ou existante),
        // le médecin-conseil NOMMÉ SEUL est informé de sa nouvelle affectation
        // (cahier des charges §6.2) ; sinon, file du service (tous les médecins
        // conseils actifs) — comportement historique des dossiers non affectés.
        const medecinAssigne = (updateData.santeAssigneeId as string | null) ?? existing.santeAssigneeId;
        if (medecinAssigne) {
          await creerNotifications(tx, {
            ...baseNotification,
            destinataireIds: [medecinAssigne],
            type: NOTIFICATION_TYPES.ASSIGNATION,
            titre: 'Dossier affecté — contrôle médical',
            message: `${sujetDossier} vous est affecté pour analyse (contrôle médical).`,
            commentaire: commentaireStatut.join(' ; ') || null,
          });
        } else {
          await creerNotifications(tx, {
            ...baseNotification,
            destinataireIds: await utilisateursActifsParRole(tx, 'SANTE'),
            type: NOTIFICATION_TYPES.TRANSMISSION,
            titre: 'Nouveau dossier en analyse',
            message: `${sujetDossier} vous est transmis pour analyse (contrôle médical).`,
            commentaire: commentaireStatut.join(' ; ') || null,
          });
        }
      } else if (statutEffectif === 'VALIDE') {
        // Validation (décision médicale, retour du directeur médical ou du
        // gestionnaire de portefeuille) → file du DISPATCHING technique :
        // à assigner à un collaborateur du service Technique.
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: await destinatairesServiceTechnique(tx),
          type: NOTIFICATION_TYPES.VALIDATION,
          titre: 'Dossier validé — à assigner',
          message: `${sujetDossier} est validé et attend l'assignation à un collaborateur du service Technique.`,
          commentaire: commentaireStatut.join(' ; ') || null,
        });
      } else if (statutEffectif === 'EN_COMPTABILITE') {
        // Transmission automatique au service COMPTABILITÉ (Étape 5) : tous
        // les comptes du service sont notifiés (l'identité de l'assistant
        // administratif assigné est une donnée métier non fixée).
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: await utilisateursActifsParRole(tx, 'COMPTABILITE'),
          type: NOTIFICATION_TYPES.TRANSMISSION,
          titre: 'Dossier transmis à la comptabilité',
          message: `${sujetDossier} est transmis au service Comptabilité — décisions, montants calculés, commentaires et pièces consultables dans le dossier.`,
          commentaire: commentaireStatut.join(' ; ') || null,
        });
      } else if (statutEffectif === 'REJETE') {
        // Clôture par rejet : le créateur (ACCUEIL) et le collaborateur
        // technique éventuel sont informés ; l'historique est conservé.
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: [existing.createurId, existing.techniqueAssigneeId],
          type: NOTIFICATION_TYPES.REJET,
          titre: 'Dossier rejeté',
          message: `${sujetDossier} a été rejeté définitivement — le dossier est clôturé, l'intégralité de l'historique est conservée.`,
          commentaire: motifRejetEffectif,
        });
      } else if (retourDemande && statutEffectif) {
        // Retour pour correction : notification du destinataire nommé.
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: [retourDestinataireId],
          type: NOTIFICATION_TYPES.RETOUR,
          titre: statutEffectif === 'RETOURNE_GESTIONNAIRE'
            ? 'Dossier retourné par le service Technique'
            : 'Dossier retourné par le service Technique (avis du directeur médical attendu)',
          message: `${sujetDossier} vous est retourné pour correction / informations complémentaires.`,
          commentaire: (retourMotif ?? '').trim(),
        });
      }

      // Assignation nominative du collaborateur technique (avec ou sans
      // transition) — le destinataire est l'assigné lui-même.
      if (techniqueAssigneeId) {
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: [techniqueAssigneeId],
          type: NOTIFICATION_TYPES.ASSIGNATION,
          titre: 'Dossier assigné',
          message: `${sujetDossier} vous est assigné pour traitement.`,
        });
      }

      return dossier;
    });

    // ─── Audit champ par champ (1 operationId pour l'opération) ────────────
    // Valeurs converties comme en base pour éviter les faux positifs de diff
    const valeursEnvoyees: Record<string, unknown> = { ...updateData };
    if (statutEffectif) valeursEnvoyees.statut = statutEffectif;
    const { nom: auditNom, id: auditId } = await getUserInfoFromRequest(request);
    await logAuditOperation({
      entite: 'Dossier', entiteId: id, action: 'MODIFICATION',
      modifiePar: auditNom, modifieParId: auditId,
      objet: `Dossier ${existing.numeroDossier} — ${existing.beneficiaire}`,
      societeId: existing.societeId,
      ancien: existing as unknown as Record<string, unknown>,
      nouveau: valeursEnvoyees,
      request,
    });

    return NextResponse.json(updated);
  } catch (error) {
    // ─── P2-04D8 : échec EXPLICITE de la validation si le plafond est atteint
    // pendant la transaction sérialisée (deux validations simultanées) ─────
    if (error instanceof Error && error.message.includes('PLAFOND_ATTEINT_TRANSACTION')) {
      return NextResponse.json(
        {
          erreur: error.message.replace('PLAFOND_ATTEINT_TRANSACTION: ', 'Transition bloquée : '),
          plafondAtteint: true,
        },
        { status: 422 },
      );
    }
    console.error("Error updating dossier:", error);
    return NextResponse.json({ erreur: "Erreur lors de la mise à jour du dossier" },
      { status: 500 }
    );
  }
}
