import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { logAuditOperation, getUserInfoFromRequest } from '@/lib/audit-log';
import {
  perimetreDepuisHeaders,
  refuserHorsPerimetre,
  avecPerimetreSociete,
} from "@/lib/data-isolation";
import { Prisma } from "@prisma/client";
import { verifierPlafondAnnuel, fenetreAnnuelle, type PlafondCheckResult } from "@/lib/plafond-check";
import { synchroniserEtapes } from "@/lib/kpi-etapes";
import { serialiserHistorique, validerEntreeHistorique } from "@/lib/historique-dossier";
import { trouverBaremeValide } from "@/lib/baremes-validite";
import { sommer, superieurOuEgal, enNombre } from "@/lib/money";
import { calculerRemboursement } from "@/lib/services/calcul-remboursement";
import { parseJsonBody } from "@/lib/validation/parse";
import { dossierCreateSchema } from "@/lib/validation";
import {
  genererNumeroDossier,
  avecRetryNumeroDossier,
} from "@/lib/numero-dossier";
import { plageDepuisParams, filtreDateChamp } from "@/lib/periodes";
import { whereFichierEspaceTravail, type FichierEspace } from "@/lib/espace-travail";
import { masquerDossierPourRole } from "@/lib/services/serialisation-dossier";
import {
  verifierFacturesTp,
  verifierAffiliationPatient,
  verifierNumeroDemande,
  sommeFactures,
} from "@/lib/services/creation-factures";
import {
  creerNotifications,
  utilisateursActifsParRole,
  auteurDepuisHeaders,
  lienDossier,
  NOTIFICATION_TYPES,
} from "@/lib/notifications";

export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const statut = searchParams.get("statut") || undefined;
    // Circuit cible §3.2 : filtre « urgents uniquement » (priorité ≠ type).
    const priorite = searchParams.get("priorite") || undefined;
    const service = searchParams.get("service") || undefined;
    const societe = searchParams.get("societe") || undefined;
    const search = searchParams.get("search") || undefined;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(
      1000,
      Math.max(1, parseInt(searchParams.get("limit") || "20", 10))
    );

    // ─── Isolation des données (RLS applicatif, voir data-isolation.ts) ────
    // Rôles externes : périmètre société FORCÉ depuis le JWT — tout
    // ?societeId client est ignoré (écrasé). Fail-closed si compte sans société.
    const perimetre = perimetreDepuisHeaders(request.headers);
    const isolationError = refuserHorsPerimetre(perimetre);
    if (isolationError) return isolationError;

    const where: Prisma.DossierWhereInput = {};

    // ─── Filtre de période réutilisable (date de référence : Dossier.dateReception) ───
    // Appliqué AVANT avecPerimetreSociete : le périmètre société reste garanti par-dessus.
    const plage = plageDepuisParams(searchParams);
    Object.assign(where, filtreDateChamp('dateReception', plage));

    // Filter by statut (supports comma-separated: "VALIDE,REJETE")
    if (statut) {
      const statuts = statut.split(',').map(s => s.trim()).filter(Boolean);
      if (statuts.length === 1) {
        where.statut = statuts[0];
      } else if (statuts.length > 1) {
        where.statut = { in: statuts };
      }
    }

    // Filtre priorité (NORMALE | URGENTE) — référentiel PRIORITE_VALEURS.
    if (priorite === 'URGENTE' || priorite === 'NORMALE') {
      where.priorite = priorite;
    }

    // Filtre catégorie TP/RD (cartographie : Règlement Prestataire = tiers
    // payant, Remboursement Assuré = remboursement direct) — référentiel
    // CATEGORIES_DOSSIER ; toute autre valeur de paramètre est ignorée.
    const categorieDossier = searchParams.get("categorieDossier") || undefined;
    if (categorieDossier === 'REGLEMENT_PRESTATAIRE' || categorieDossier === 'REMBOURSEMENT_ASSURE') {
      where.categorieDossier = categorieDossier;
    }

    // Filter by service — maps to which gestionnaire relation to check
    if (service === "RECEPTION") {
      where.gestionnaireAccueilId = { not: null };
    } else if (service === "TECHNIQUE") {
      where.gestionnaireTechniqueId = { not: null };
    } else if (service === "COMPTABILITE") {
      where.gestionnaireComptaId = { not: null };
    }

    // ─── Workflow REÇU 2026-12 — filtres du circuit ──────────────────────────
    // Plage de dates de réception explicite (complète la période globale),
    // assigné technique (compte Utilisateur), file à assigner (VALIDE sans
    // collaborateur), fourchettes de montants.
    const dateReceptionDu = searchParams.get("dateReceptionDu") || undefined;
    const dateReceptionAu = searchParams.get("dateReceptionAu") || undefined;
    if (dateReceptionDu || dateReceptionAu) {
      const borneDate: { gte?: Date; lte?: Date } = {};
      if (dateReceptionDu) {
        const d = new Date(dateReceptionDu);
        if (!isNaN(d.getTime())) borneDate.gte = d;
      }
      if (dateReceptionAu) {
        const d = new Date(dateReceptionAu);
        if (!isNaN(d.getTime())) borneDate.lte = d;
      }
      if (borneDate.gte || borneDate.lte) {
        where.dateReception = { ...(where.dateReception as object), ...borneDate };
      }
    }

    const techniqueAssigneeId = searchParams.get("techniqueAssigneeId") || undefined;
    if (techniqueAssigneeId === 'moi') {
      where.techniqueAssigneeId = request.headers.get('x-user-id') || 'aucun';
    } else if (techniqueAssigneeId) {
      where.techniqueAssigneeId = techniqueAssigneeId;
    }

    // File « à assigner » du dispatching technique : dossiers VALIDÉS sans
    // collaborateur assigné (Étape 4 du workflow).
    if (searchParams.get("aAssigner") === '1') {
      where.statut = 'VALIDE';
      where.techniqueAssigneeId = null;
    }

    // ─── Espace de travail personnel (refonte 2026-12, §7 sécurité) ──────────
    // ?fileEspaceTravail=a-traiter|retours|traites|dispatch : la file de
    // TRAVAIL est construite côté serveur depuis l'identité authentifiée
    // (rôle + id du JWT, serviceResponsable résolu en base) — aucun
    // paramètre client ne peut élargir le périmètre. DG / Administrateur :
    // refus explicite (consultation uniquement, cf. espace-travail.ts).
    const fileEspace = searchParams.get("fileEspaceTravail") || undefined;
    if (fileEspace) {
      if (fileEspace !== 'a-traiter' && fileEspace !== 'retours' && fileEspace !== 'traites' && fileEspace !== 'dispatch') {
        return NextResponse.json({ erreur: "Fichier d'espace de travail inconnu." }, { status: 400 });
      }
      const infoEspace = await getUserInfoFromRequest(request);
      let serviceResponsable: string | null = null;
      if (infoEspace.role === 'RESPONSABLE_SERVICE') {
        const moi = await db.utilisateur.findUnique({
          where: { id: infoEspace.id },
          select: { serviceResponsable: true },
        });
        serviceResponsable = moi?.serviceResponsable ?? null;
      }
      // DIC nommées en attente : leurs dossiers rejoignent « à traiter ».
      let dicDossiersIds: string[] = [];
      if (infoEspace.role === 'TECHNIQUE' || infoEspace.role === 'RESPONSABLE_SERVICE' || infoEspace.role === 'SANTE') {
        const dicNommees = await db.dicDemande.findMany({
          where: { statut: 'EN_ATTENTE', destinataireUserId: infoEspace.id },
          select: { dossierId: true },
        });
        dicDossiersIds = [...new Set(dicNommees.map((d) => d.dossierId))];
      }
      const whereFichier = whereFichierEspaceTravail(
        { role: infoEspace.role ?? '', userId: infoEspace.id, serviceResponsable },
        fileEspace as FichierEspace,
        dicDossiersIds,
      );
      if (!whereFichier) {
        return NextResponse.json(
          { erreur: "Ce compte est en consultation : il ne dispose pas de file de travail." },
          { status: 403 },
        );
      }
      Object.assign(where, whereFichier);
    }

    const filtreMontant = (paramMin: string, paramMax: string): { gte?: number; lte?: number } => {
      const borne: { gte?: number; lte?: number } = {};
      const min = parseFloat(searchParams.get(paramMin) || '');
      const max = parseFloat(searchParams.get(paramMax) || '');
      if (!isNaN(min) && min >= 0) borne.gte = min;
      if (!isNaN(max) && max >= 0) borne.lte = max;
      return borne;
    };
    const borneReclame = filtreMontant('montantReclameMin', 'montantReclameMax');
    if (borneReclame.gte !== undefined || borneReclame.lte !== undefined) {
      where.montantReclame = borneReclame;
    }
    const borneExclu = filtreMontant('montantExcluMin', 'montantExcluMax');
    if (borneExclu.gte !== undefined || borneExclu.lte !== undefined) {
      where.montantExclu = borneExclu;
    }
    const borneEligible = filtreMontant('montantEligibleMin', 'montantEligibleMax');
    if (borneEligible.gte !== undefined || borneEligible.lte !== undefined) {
      where.montantEligible = borneEligible;
    }

    // Filter by societe name (case-insensitive)
    if (societe) {
      where.societe = {
        nom: { contains: societe, mode: "insensitive" },
      };
    }

    // Search by beneficiaire or numeroDossier
    if (search) {
      where.OR = [
        { beneficiaire: { contains: search, mode: "insensitive" } },
        { numeroDossier: { contains: search, mode: "insensitive" } },
      ];
    }

    // ─── Fusion du périmètre : écrase tout societeId client pour les rôles restreints ───
    const skip = (page - 1) * limit;

    const whereFiltre = avecPerimetreSociete(where, perimetre);

    const [dossiers, total] = await Promise.all([
      db.dossier.findMany({
        where: whereFiltre,
        include: {
          societe: true,
          gestionnaireAccueil: true,
          gestionnaireTechnique: true,
          gestionnaireCompta: true,
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      db.dossier.count({ where: whereFiltre }),
    ]);

    // ─── P2-03 / SEC-1 : confidentialité du NSS et des commentaires privés ──
    // Le NSS (copié sur le dossier à la saisie) n'est JAMAIS transmis aux
    // rôles externes : masquage côté backend avant sérialisation. La
    // sérialisation est centralisée avec la route de détail
    // (src/lib/services/serialisation-dossier.ts) pour éviter toute
    // divergence entre liste et détail.
    const dossiersSortie = dossiers.map(d => masquerDossierPourRole(d, perimetre.restricted));

    return NextResponse.json({
      dossiers: dossiersSortie,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching dossiers:", error);
    return NextResponse.json({ erreur: "Erreur lors de la récupération des dossiers" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    // ─── Validation Zod centralisée (type, champs requis, montants, enums) ──
    const parsed = await parseJsonBody(request, dossierCreateSchema);
    if (!parsed.success) return parsed.response;
    const {
      dateReception,
      societeId,
      beneficiaire,
      typeDossier,
      categorieDossier,
      gestionnaireAccueilId,
      montantReclame,
      assureId,
      nSS,
      prestataireId,
      dateSoins,
      moyenPaiement,
      observations,
      source,
      montantValide,
      ticketModerateur,
      numeroTP,
      numeroFacture,
      nombreFactures,
      factures,
      nombrePiecesDeclare,
      numeroDemande,
    } = parsed.data;
    // numeroDossier du client volontairement ignoré : généré côté serveur
    // (voir numéro-dossier.ts — avant : total+1 calculé sur la liste du
    // demandeur, source de doublons dès deux créations simultanées).

    // ─── Cartographie TP/RD — validité de la date de réception/demande ──────
    // Spécification réception (« Vérifier la validité de la date ») : une date
    // dans le futur est une erreur de saisie — tolérance de 24 h pour les
    // décalages de fuseau entre le navigateur et le serveur.
    if (dateReception.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      return NextResponse.json(
        { erreur: 'La date de réception (RD : date de demande) ne peut pas être dans le futur.' },
        { status: 422 }
      );
    }

    // ─── Cartographie TP/RD — champs de référence exigés à la saisie manuelle
    // Les réceptions manuelles portent toujours la référence principale de
    // leur flux (TP : numéro TP + prestataire du référentiel + factures
    // individuelles ; RD : numéro de demande). Les imports Excel historiques
    // (source EXCEL) ne portent pas ces références et restent acceptés.
    if (source === 'MANUEL') {
      if (categorieDossier === 'REGLEMENT_PRESTATAIRE') {
        if (!numeroTP?.trim()) {
          return NextResponse.json(
            { erreur: 'Le numéro TP (référence principale) est obligatoire pour un règlement prestataire (TP).' },
            { status: 422 }
          );
        }
        if (!prestataireId) {
          return NextResponse.json(
            { erreur: 'Le prestataire est obligatoire pour un règlement prestataire (TP) : il doit exister dans le référentiel.' },
            { status: 422 }
          );
        }
        if ((factures ?? []).length === 0) {
          return NextResponse.json(
            { erreur: 'Au moins une facture individuelle est requise sous le numéro TP (structure de gestion : 1..N factures par numéro TP).' },
            { status: 422 }
          );
        }
      } else if (categorieDossier === 'REMBOURSEMENT_ASSURE' && !numeroDemande?.trim()) {
        return NextResponse.json(
          { erreur: 'Le numéro de demande (référence principale) est obligatoire pour un remboursement assuré (RD).' },
          { status: 422 }
        );
      }
    }

    // ─── Vérification du plafond annuel ────────────────────────────────────
    // Si un assureId est fourni, vérifier que le plafond n'est pas atteint.
    // Ce contrôle est le même que simuler-acte, appliqué automatiquement.
    let plafondResult: PlafondCheckResult | null = null;
    if (assureId && societeId && typeDossier && montantReclame) {
      // P1 : le contrôle de plafond utilise la version du barème valide À LA
      // DATE DE LA PRESTATION (dateSoins, à défaut dateReception).
      plafondResult = await verifierPlafondAnnuel({
        assureId,
        societeId,
        typeActe: typeDossier,
        montantDemande: montantReclame,
        prestataireId: prestataireId || undefined,
        datePrestation: dateSoins ?? dateReception,
        dateReception, // BIZ-2 : fenêtre de consommation = année de réception
      });

      // Bloquer si le plafond est atteint (assuré inactif, plafond acte/global épuisé)
      if (!plafondResult.autorise &&
          ['ASSURE_INACTIF', 'PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'PRESTATAIRE_INACTIF'].includes(plafondResult.raison)) {
        return NextResponse.json({ erreur: plafondResult.message,
            plafondAtteint: true,
            plafondDetails: plafondResult.details,
            raison: plafondResult.raison,
          },
          { status: 422 }
        );
      }
    }

    const userId = request.headers.get('x-user-id') || '';

    // ─── SPEC-5 : société active exigée pour un NOUVEAU dossier ─────────────
    // Une société inactive reste consultable (historique, dossiers existants)
    // mais n'accepte plus de création. Contrôle AVANT la transaction — refus
    // motivé 422 (jamais une erreur FK brute en aval si l'ID est inconnu).
    const societeCible = await db.societe.findUnique({
      where: { id: societeId },
      select: { id: true, nom: true, actif: true },
    });
    if (!societeCible) {
      return NextResponse.json({ erreur: 'Société introuvable.' }, { status: 422 });
    }
    if (!societeCible.actif) {
      return NextResponse.json(
        { erreur: `La société « ${societeCible.nom} » est inactive : elle n'accepte plus de nouveaux dossiers.` },
        { status: 422 }
      );
    }

    // ─── Cartographie réception RD — affiliation du patient au souscripteur ─
    // Le patient (assuré principal ou bénéficiaire rattaché) doit appartenir
    // à la société souscriptrice du dossier et avoir des droits actifs. Le
    // matricule patient est DÉRIVÉ de l'assuré sélectionné (pas de saisie
    // libre : source unique Assure.matricule).
    if (assureId) {
      const erreurAffiliation = await verifierAffiliationPatient(db, { assureId, societeId });
      if (erreurAffiliation) {
        return NextResponse.json({ erreur: erreurAffiliation }, { status: 422 });
      }
    }

    // ─── Cartographie réception RD — unicité du numéro de demande ──────────
    // Spécification RD (« Vérifier l'unicité du numéro ») : un même numéro de
    // demande ne peut pas regrouper deux dépôts distincts — un doublon signe
    // une resoumission. Contrôle appliqué dès que la référence est fournie
    // (saisie manuelle comme imports la portant).
    if (numeroDemande?.trim()) {
      const erreurDemande = await verifierNumeroDemande(db, numeroDemande);
      if (erreurDemande) {
        return NextResponse.json({ erreur: erreurDemande }, { status: 422 });
      }
    }

    // ─── Cartographie réception TP — factures individuelles regroupées ──────
    // Un numéro TP peut contenir 1..N factures : contrôles d'unicité (numéro
    // TP, facture/prestataire, référentiel prestataire) + cohérence du
    // montant global (le montant réclamé EST la somme des factures).
    const facturesTp = factures ?? [];
    const totalFacturesTp = facturesTp.length > 0 ? sommeFactures(facturesTp) : null;
    if (facturesTp.length > 0) {
      const erreurFactures = await verifierFacturesTp(db, {
        factures: facturesTp,
        prestataireId: prestataireId ?? null,
        numeroTP: numeroTP ?? null,
      });
      if (erreurFactures) {
        return NextResponse.json({ erreur: erreurFactures }, { status: 422 });
      }
      if (totalFacturesTp !== null && Math.abs(totalFacturesTp - montantReclame) > 0.009) {
        return NextResponse.json(
          { erreur: `Le montant global (${montantReclame} Ar) doit correspondre à la somme des factures individuelles (${totalFacturesTp} Ar).` },
          { status: 422 }
        );
      }
    }

    // ─── Historique initial ────────────────────────────────────────────────
    const historiqueEntries: Record<string, unknown>[] = [
      { date: new Date().toISOString(), statut: "RECU", commentaire: "Dossier créé manuellement" },
    ];

    // Ajouter les alertes de plafond dans l'historique
    if (plafondResult && plafondResult.alertes.length > 0) {
      for (const alerte of plafondResult.alertes) {
        historiqueEntries.push({
          date: new Date().toISOString(),
          statut: "RECU",
          commentaire: `[PLAFOND] ${alerte.message}`,
        });
      }
    }

    // ─── Calcul du montant validé ──────────────────────────────────────────
    // Si le plafond a été vérifié et le montant est partiellement couvert,
    // recalculer montantValide selon le reliquat
    let finalMontantValide = montantValide || null;
    let finalTicketModerateur = ticketModerateur || null;

    if (plafondResult) {
      // P2-04 : règle MÉTIER UNIFIÉE (src/lib/services/calcul-remboursement.ts)
      // — l'assureur valide la prise en charge AUTORISÉE (le plafond annuel
      // borne la prise en charge après application du taux) et le ticket
      // modérateur = dépense − autorisée. Plus aucun calcul local parallèle :
      // les valeurs proviennent du même service que la simulation et la
      // vérification de plafond.
      finalMontantValide = plafondResult.details.partAssureur ?? null;
      finalTicketModerateur = plafondResult.details.ticketModerateur ?? null;
    }

    // ─── P1 : référence du barème à FIGER sur le dossier ───────────────────
    // Le dossier conserve la version exacte utilisée au calcul (id, taux,
    // plafond, période) : le montant reste justifiable même après évolution
    // ou retrait du barème. Aucune rétroactivité sur les dossiers existants.
    // Préférence : la version sélectionnée par le contrôle de plafond (même
    // date de prestation) ; à défaut, celle relue dans la transaction.
    let baremeReference: NonNullable<PlafondCheckResult['details']['baremeApplique']> | null =
      plafondResult?.details.baremeApplique ?? null;

    // Transaction : numéro de dossier généré côté serveur, verrou FOR UPDATE
    // sur le barème (sérialise les créations concurrentes d'un même plafond)
    // et re-vérification du plafond — le tout ATOMIQUE. En cas de collision
    // résiduelle de numéro (course inter-transactions, trou de suppression),
    // avecRetryNumeroDossier rejoue avec un décalage (contrainte UNIQUE = juge).
    const annee =
      dateReception instanceof Date
        ? dateReception.getFullYear()
        : new Date().getFullYear();

    // BIZ-2 : fenêtre de consommation canonique (année de réception) — le
    // chemin transactionnel utilise la MÊME fenêtre que verifierPlafondAnnuel
    // (ancien comportement : année courante ici, divergente du PATCH).
    const fenetreConsommation = fenetreAnnuelle(
      dateReception instanceof Date ? dateReception : new Date(),
    );

    const dossier = await avecRetryNumeroDossier((decalage) =>
      db.$transaction(async (tx) => {
        // Re-vérifier le plafond dans la transaction
        if (assureId && societeId && typeDossier && montantReclame) {
          const baremeTx = await trouverBaremeValide(tx, {
            societeId,
            prestation: typeDossier,
            date: dateSoins ?? dateReception,
          });
          if (baremeTx && !baremeReference) {
            baremeReference = {
              id: baremeTx.id,
              version: baremeTx.version,
              tauxCouverture: baremeTx.tauxCouverture,
              plafond: String(baremeTx.plafond),
              valideDu: baremeTx.valideDu.toISOString(),
              valideAu: baremeTx.valideAu ? baremeTx.valideAu.toISOString() : null,
            };
          }
          if (baremeTx) {
            // FOR UPDATE : la 2e transaction concurrente attend le commit de
            // la 1re, puis relit un total consommé à jour (READ COMMITTED)
            // — avant : deux créations simultanées passaient toutes deux
            // le contrôle et dépassaient le plafond.
            await tx.$queryRaw`SELECT "id" FROM "Bareme" WHERE "id" = ${baremeTx.id} FOR UPDATE`;
          }
          const plafondTx = await tx.dossier.findMany({
            where: {
              assureId,
              societeId,
              typeDossier,
              dateReception: { gte: fenetreConsommation.debut, lte: fenetreConsommation.fin },
              statut: { in: ['EN_ANALYSE', 'VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'] },
            },
            select: { montantValide: true, montantPaye: true, montantReclame: true },
          });
          const consomme = sommer(plafondTx.map(d => d.montantPaye ?? d.montantValide ?? d.montantReclame));
          if (baremeTx && superieurOuEgal(consomme, baremeTx.plafond)) {
            throw new Error(`PLAFOND_ATTEINT_TRANSACTION: Plafond ${typeDossier} atteint lors de la création`);
          }
          // ─── P2-04 : recalcul dans la transaction (consommation À JOUR) ──
          // Le montant pré-calculé hors transaction peut reposer sur une
          // consommation périmée (une création concurrente a committé pendant
          // l'attente du FOR UPDATE) : on recalcule via le SERVICE CENTRAL
          // avec la consommation relue à l'intérieur de la transaction —
          // le montant validé ne dépasse JAMAIS le reliquat réel.
          if (baremeTx) {
            const calculTx = calculerRemboursement({
              montantFrais: montantReclame,
              tauxCouverture: baremeTx.tauxCouverture,
              plafondAnnuel: enNombre(baremeTx.plafond) ?? 0,
              consommationAnterieure: enNombre(consomme) ?? 0,
            });
            finalMontantValide = calculTx.priseEnChargeAutorisee;
            finalTicketModerateur = calculTx.ticketModerateur;
          }
        }

        // ─── Numéro de dossier : GÉNÉRÉ CÔTÉ SERVEUR, dans la transaction ──
        const numeroDossier = await genererNumeroDossier(tx, annee, decalage);

        const dossierCree = await tx.dossier.create({
      data: {
        numeroDossier,
        dateReception,
        societeId,
        beneficiaire,
        typeDossier,
        categorieDossier: categorieDossier ?? null,
        gestionnaireAccueilId: gestionnaireAccueilId ?? null,
        createurId: userId,
        montantReclame,
        assureId: assureId ?? null,
        nSS: nSS ?? null,
        prestataireId: prestataireId ?? null,
        dateSoins: dateSoins ?? null,
        // ─── P1 : justification du remboursement (version du barème figée) ──
        baremeId: baremeReference?.id ?? null,
        baremePrestation: baremeReference ? typeDossier : null,
        baremeTaux: baremeReference?.tauxCouverture ?? null,
        baremePlafond: baremeReference?.plafond ?? null,
        baremeValideDu: baremeReference ? new Date(baremeReference.valideDu) : null,
        baremeValideAu: baremeReference?.valideAu ? new Date(baremeReference.valideAu) : null,
        moyenPaiement: moyenPaiement ?? null,
        observations: observations ?? null,
        // ─── Saisie manuelle Règlement — données facture prestataire ────────
        numeroTP: numeroTP ?? null,
        // Compatibilité des affichages/imports existants : quand les factures
        // individuelles structurées sont fournies, dériver les anciens champs
        // (1ère facture + nombre) — la source de vérité est la table
        // FactureDossier.
        numeroFacture: facturesTp.length > 0 ? facturesTp[0].numeroFacture : (numeroFacture ?? null),
        nombreFactures: facturesTp.length > 0 ? facturesTp.length : (nombreFactures ?? null),
        // Cartographie RD : nombre de pièces déclarées par l'assuré.
        nombrePiecesDeclare: nombrePiecesDeclare ?? null,
        // Cartographie RD : référence principale de la demande de l'assuré —
        // les pièces justificatives sont regroupées sous ce numéro.
        numeroDemande: numeroDemande ?? null,
        statut: "RECU",
        source,
        montantValide: finalMontantValide,
        ticketModerateur: finalTicketModerateur,
        // P3 : historique typé — chaque entrée passe la garde Zod à l'écriture
        historique: serialiserHistorique(historiqueEntries.map(validerEntreeHistorique)),
      },
      include: {
        societe: true,
        gestionnaireAccueil: true,
        gestionnaireTechnique: true,
        gestionnaireCompta: true,
      },
    });

      // ─── Cartographie réception TP : création des factures individuelles ──
      // Dans la MÊME transaction que le dossier — le dossier TP n'existe pas
      // sans ses factures (règle de gestion : 1..N factures par numéro TP).
      if (facturesTp.length > 0) {
        await tx.factureDossier.createMany({
          data: facturesTp.map((facture) => ({
            dossierId: dossierCree.id,
            numeroFacture: facture.numeroFacture.trim(),
            montant: facture.montant,
            statut: 'EN_ATTENTE',
            commentaire: facture.commentaire ?? null,
          })),
        });
      }

      // ─── KPI : ouverture de la période de responsabilité ACCUEIL ─────────
      // Traçabilité serveur dans la même transaction que la création.
      await synchroniserEtapes(tx, {
        dossierId: dossierCree.id,
        statutAvant: null,
        statutApres: 'RECU',
        gestionnairesApres: { ACCUEIL: gestionnaireAccueilId ?? null },
        userId,
        userRole: request.headers.get('x-user-role'),
        source: 'CIRCUIT',
      });

      // ─── Workflow REÇU 2026-12 — Étape 1 : notification du contrôle médical ─
      // Le dossier RECU est transmis au service CONTRÔLE MÉDICAL : tous les
      // médecins conseils actifs sont notifiés (la désignation nominative du
      // médecin-conseil suit via l'assignation — point métier non fixé pour
      // une auto-assignation). Dans la transaction ; échec non bloquant.
      const auteurCreation = auteurDepuisHeaders(request.headers);
      await creerNotifications(tx, {
        destinataireIds: await utilisateursActifsParRole(tx, 'SANTE'),
        type: NOTIFICATION_TYPES.NOUVEAU_DOSSIER,
        titre: 'Nouveau dossier reçu',
        message: `Dossier ${dossierCree.numeroDossier} — ${dossierCree.beneficiaire} créé par le service Accueil : à transmettre au contrôle médical et à assigner pour analyse.`,
        expediteurId: auteurCreation.id,
        expediteurNom: auteurCreation.nom,
        expediteurRole: auteurCreation.role,
        dossierId: dossierCree.id,
        numeroDossier: dossierCree.numeroDossier,
      });

      return dossierCree;
    })); // fin avecRetryNumeroDossier($transaction)

    // Attraper l'erreur de plafond de la transaction
    const response: Record<string, unknown> = { ...dossier } as Record<string, unknown>;
    if (plafondResult) {
      response.plafondCheck = plafondResult;
    }

    // ─── Audit : création de dossier (operationId) ─────────────────────────
    const { nom: auditNom, id: auditId } = await getUserInfoFromRequest(request);
    await logAuditOperation({
      entite: 'Dossier',
      entiteId: dossier.id,
      action: 'CREATION',
      modifiePar: auditNom,
      modifieParId: auditId,
      objet: `Dossier ${dossier.numeroDossier} — ${dossier.beneficiaire}`,
      societeId: dossier.societeId,
      resume: `Montant réclamé : ${dossier.montantReclame} Ar`,
      request,
    });

    return NextResponse.json(response, { status: 201 });
  } catch (error) {
    // Perte de course sur le plafond (re-vérification transactionnelle) :
    // réponse 422 explicite au lieu d'une 500 générique.
    if (error instanceof Error && error.message.startsWith('PLAFOND_ATTEINT_TRANSACTION')) {
      return NextResponse.json(
        { erreur: error.message.replace('PLAFOND_ATTEINT_TRANSACTION: ', ''), plafondAtteint: true },
        { status: 422 }
      );
    }
    console.error("Error creating dossier:", error);
    return NextResponse.json({ erreur: "Erreur lors de la création du dossier" },
      { status: 500 }
    );
  }
}