import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { verifierPlafondAnnuel, fenetreAnnuelle } from "@/lib/plafond-check";
import { logAuditOperation, getUserInfoFromRequest } from '@/lib/audit-log';
import { enNombre, egaux, superieurA, sommer, superieurOuEgal } from "@/lib/money";
import { trouverBaremeValide } from "@/lib/baremes-validite";
import { parseJsonBody } from "@/lib/validation/parse";
import { DOSSIER_TRANSITIONS, DOSSIER_ROLE_TRANSITIONS } from '@/lib/statuts';
import { synchroniserEtapes, synchroniserEtapeControleMedical } from '@/lib/kpi-etapes';
import { dossierUpdateSchema } from "@/lib/validation";
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';

// Matrices centralisées dans src/lib/statuts.ts (DOSSIER_TRANSITIONS / DOSSIER_ROLE_TRANSITIONS)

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
    // Tout champ non déclaré (ex : montantReclame, numeroDossier, historique)
    // est supprimé avant traitement.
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
    } = parsed.data;

    // ─── A-03 : ACCUEIL borne au SEUL changement de statut ──────────────────
    // La matrice API (api-permissions.ts) autorise ACCUEIL sur PATCH pour le
    // glisser-déposer Kanban. Sans cette porte, le même PATCH lui ouvrirait
    // tous les autres champs (montants, ticket modérateur, assignations,
    // assuré, prestataire…) — aucune modification générale de dossier n'est
    // accordée à ce rôle. Les transitions restent de toute façon contrôlées
    // par DOSSIER_TRANSITIONS + DOSSIER_ROLE_TRANSITIONS plus bas (403).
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
      ].some((champ) => champ !== undefined);
      if (!statut || autreChampPresent) {
        return NextResponse.json(
          { erreur: "Le rôle 'ACCUEIL' ne peut modifier que le statut du dossier." },
          { status: 403 }
        );
      }
    }

    // ─── R3 : SANTE borné au SEUL champ gestionnaireControleMedicalId ────────
    // La matrice API autorise SANTE sur PATCH pour l'assignation native du
    // contrôle médical (sélecteur « Assignation du contrôle médical » de
    // l'onglet Traitement KPI). Sans cette porte, le même PATCH lui ouvrirait
    // tous les autres champs — symétrique de la garde A-03 pour ACCUEIL.
    if (userRole === 'SANTE') {
      const autreChampPresent = [
        statut,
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
        observations,
        motifRejet,
      ].some((champ) => champ !== undefined);
      if (autreChampPresent) {
        return NextResponse.json(
          { erreur: "Le rôle 'SANTE' ne peut modifier que l'assignation du contrôle médical." },
          { status: 403 }
        );
      }
    }

    const existing = await db.dossier.findUnique({
      where: { id },
      include: { societe: true },
    });

    if (!existing) {
      return NextResponse.json({ erreur: "Dossier introuvable" }, { status: 404 });
    }

    // ─── Partie 1 : Changement de statut ─────────────────────────────────
    const updateData: Record<string, unknown> = {};
    const assignComments: string[] = [];

    // BIZ-1 : montant validé applicatif après ce PATCH (null si absent/vidé)
    const nouveauMontantValide = montantValide !== undefined ? (montantValide || null) : null;

    if (statut) {
      // Le schéma Zod garantit déjà que statut ∈ VALID_STATUTS.
      if (existing.statut === statut) {
        return NextResponse.json({ erreur: `Le dossier est déjà dans le statut "${statut}"` },
          { status: 400 }
        );
      }

      const allowed = DOSSIER_TRANSITIONS[existing.statut] || [];
      if (!allowed.includes(statut)) {
        return NextResponse.json({ erreur: `Transition non autorisée de "${existing.statut}" vers "${statut}"` },
          { status: 400 }
        );
      }

      const transitionKey = `${existing.statut}_${statut}`;
      const allowedRoles = DOSSIER_ROLE_TRANSITIONS[transitionKey];

      if (allowedRoles && userRole && !allowedRoles.includes(userRole)) {
        return NextResponse.json({ erreur: `Le rôle '${userRole}' n'est pas autorisé à effectuer la transition de "${existing.statut}" vers "${statut}"` },
          { status: 403 }
        );
      }

      // ─── Vérification du plafond à la transition EN_ANALYSE → VALIDE ──
      if (existing.statut === 'EN_ANALYSE' && statut === 'VALIDE') {
        const dossierAssureId = assureId || existing.assureId;
        if (dossierAssureId) {
          const plafondResult = await verifierPlafondAnnuel({
            assureId: dossierAssureId,
            societeId: existing.societeId,
            typeActe: existing.typeDossier,
            montantDemande: enNombre(existing.montantReclame) ?? 0,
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

    // Auto-set dateTraitementTechnique si transition vers EN_ANALYSE
    if (statut === 'EN_ANALYSE' && !existing.dateTraitementTechnique) {
      updateData.dateTraitementTechnique = new Date();
    }
    // Auto-set dateReceptionDecompte si transition vers EN_COMPTABILITE
    if (statut === 'EN_COMPTABILITE' && !existing.dateReceptionDecompte) {
      updateData.dateReceptionDecompte = new Date();
    }

    // Si ni statut ni gestionnaire ni autre champ à modifier
    if (!statut && Object.keys(updateData).length === 0) {
      return NextResponse.json({ erreur: "Aucune modification demandée" },
        { status: 400 }
      );
    }

    // ─── Historique ────────────────────────────────────────────────────────
    // P3 : parse tolérant centralisé (historique-dossier.ts) — les entrées
    // vénérables atypiques sont préservées, jamais écartées du re-merge.
    const currentHistorique: unknown[] = parserHistorique(existing.historique);

    const newHistorique = [...currentHistorique];

    if (statut) {
      // P3 : typage Zod à l'écriture — l'entrée est validée (strict)
      newHistorique.push(validerEntreeHistorique({
        date: new Date().toISOString(),
        statut,
        statutPrecedent: existing.statut,
        commentaire: 'Changement via Kanban',
        ...(userId ? { userId } : {}),
      }));
    }

    if (assignComments.length > 0) {
      newHistorique.push(validerEntreeHistorique({
        date: new Date().toISOString(),
        statut: existing.statut,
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
      statut === 'EN_ANALYSE' && existing.statut === 'RECU' && !!(assureId || existing.assureId);
    const transitionValide =
      statut === 'VALIDE' && existing.statut === 'EN_ANALYSE' && !!(assureId || existing.assureId);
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
            select: { montantPaye: true, montantValide: true, montantReclame: true },
          });
          const consomme = sommer(
            dossiersAnnee.map(d => d.montantPaye ?? d.montantValide ?? d.montantReclame),
          );
          if (transitionEntreeConsommation || transitionValide) {
            // ─── BIZ-1 : contrôle sur le montant EFFECTIVEMENT consommé ──
            // Après la transition, le dossier consomme
            // max(montantReclame, montantValide) — le contrôle porte sur ce
            // montant, symétriquement à la branche d'entrée en consommation.
            const maxConsommable = Math.max(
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
            // montantPaye ?? nouveau montantValide ?? montantReclame.
            const contributionFuture = existing.montantPaye
              ?? nouveauMontantValide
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
          ...(statut ? { statut } : {}),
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
        statutApres: statut ?? null,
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
    if (statut) valeursEnvoyees.statut = statut;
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
