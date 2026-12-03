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
} from '@/lib/statuts';
import { synchroniserEtapes, synchroniserEtapeControleMedical } from '@/lib/kpi-etapes';
import { dossierUpdateSchema } from "@/lib/validation";
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';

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
        assureId,
        montantValide,
        ticketModerateur,
        nSS,
        prestataireId,
        dateSoins,
        moyenPaiement,
        motifRejet,
        montantPaye,
        datePaiement,
        referencePaiement,
      ].some((champ) => champ !== undefined);
      if (champInterdit) {
        return NextResponse.json(
          { erreur: "Le rôle 'SANTE' ne peut agir que sur la décision médicale : statut, exclusion (partielle/totale), priorité, assignation du contrôle médical et observations." },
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
