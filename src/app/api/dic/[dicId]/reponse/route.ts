import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { parseJsonBody } from "@/lib/validation/parse";
import { z } from "zod";
import {
  DESTINATAIRES_DIC,
  DIC_ECHANGE_TYPES,
  DIC_ECHANGE_DECISIONS,
  DIC_STATUTS,
} from '@/lib/statuts';
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';
import { verifierPlafondAnnuel, fenetreAnnuelle } from "@/lib/plafond-check";
import { trouverBaremeValide } from "@/lib/baremes-validite";
import { sommer, superieurOuEgal, enNombre } from "@/lib/money";
import { synchroniserEtapes } from '@/lib/kpi-etapes';
import {
  creerNotifications,
  destinatairesServiceTechnique,
  utilisateursActifsParRole,
  auteurDepuisHeaders,
  lienDossier,
  NOTIFICATION_TYPES,
} from '@/lib/notifications';

/**
 * Circuit cible §2.2/2.3 + workflow REÇU 2026-12 (Étape 3) — Réponse à une
 * DIC : avis simple OU décision tranchée.
 *
 * Deux formes de réponse :
 *   1. REPONSE (avis, `decision` absent) : réponse append-only, la demande
 *      passe à « REPONSE_TRANSMISE » et le dossier REVIENT dans la file du
      médecin initiateur (statut inchangé EN_ANALYSE, aucune validation
 *      automatique) — comportement historique conservé.
 *   2. DECISION (`decision` = APPROBEE | REJETEE) : le destinataire du DIC
 *      tranche la demande :
 *        - APPROBEE → dossier VALIDE : barèmes et plafonds RE-VÉRIFIÉS côté
 *          serveur sur le montant éligible (jamais contournés par le DIC),
 *          puis notification du responsable TECHNIQUE pour assignation ;
 *        - REJETEE → dossier REJETE définitivement (contenu = motif
 *          obligatoire ≥ 10 caractères), clôturé, historique conservé.
 *
 * Pièces jointes : chaque pièce est déposée sur le dossier via /api/upload
 * (Justificatif) et référencée dans `pieces` [{url, nom}] — affichée et
 * téléchargeable depuis l'onglet DIC, tracée dans l'historique du dossier.
 * Toutes les écritures passent dans UNE transaction avec re-lecture anti-race
 * (une seule réponse fait foi) ; les notifications in-app sont créées dans la
 * même transaction (jamais de notification fantôme).
 */

const reponseSchema = z.object({
  contenu: z.string().trim().min(1, "La réponse est obligatoire").max(5000),
  observation: z.string().trim().max(2000).optional().nullable(),
  // Référence du document complémentaire joint (Justificatif déjà déposé via
  // l'onglet Justificatifs, ou URL de dépôt) — conservée avec la réponse.
  documentUrl: z.string().trim().max(500).optional().nullable(),
  // Workflow REÇU 2026-12 (Étape 3) : décision tranchée du destinataire.
  // APPROBEE → VALIDE (plafonds re-vérifiés) ; REJETEE → REJETE définitif.
  decision: z.enum([DIC_ECHANGE_DECISIONS.APPROBEE, DIC_ECHANGE_DECISIONS.REJETEE]).optional().nullable(),
  // Pièces justificatives jointes : URLs internes retournées par /api/upload
  // (Justificatifs rattachés au dossier) — 10 pièces maximum.
  pieces: z
    .array(
      z.object({
        url: z.string().trim().min(1).max(1000),
        nom: z.string().trim().min(1).max(200),
      })
    )
    .max(10)
    .optional()
    .nullable(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ dicId: string }> }
) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { dicId } = await params;

    const userRole = request.headers.get('x-user-role');
    const userId = request.headers.get('x-user-id');

    const parsed = await parseJsonBody(request, reponseSchema);
    if (!parsed.success) return parsed.response;
    const { contenu, observation, documentUrl, decision, pieces } = parsed.data;

    // Motif obligatoire pour une décision de rejet (dossier clôturé).
    if (decision === DIC_ECHANGE_DECISIONS.REJETEE && contenu.trim().length < 10) {
      return NextResponse.json(
        { erreur: 'Un commentaire justifiant le rejet est obligatoire (10 caractères minimum) — le dossier sera clôturé et cette décision doit pouvoir être auditée.' },
        { status: 400 }
      );
    }

    const dic = await db.dicDemande.findUnique({
      where: { id: dicId },
      include: {
        creeePar: { select: { id: true, nom: true, email: true } },
        echanges: { orderBy: { date: 'asc' } },
        dossier: {
          select: {
            id: true, numeroDossier: true, beneficiaire: true, statut: true, historique: true,
            societeId: true, assureId: true, typeDossier: true, prestataireId: true,
            dateSoins: true, dateReception: true,
            montantReclame: true, montantValide: true, montantEligible: true, montantExclu: true, ticketModerateur: true,
            createurId: true,
          },
        },
      },
    });
    if (!dic) {
      return NextResponse.json({ erreur: 'Demande DIC introuvable.' }, { status: 404 });
    }
    const id = dic.dossierId;

    // ─── Droit de réponse : destinataire nommé, membres du service destinataire
    // (rôle), ou administrateur — selon la configuration du destinataire.
    const configDestinataire = DESTINATAIRES_DIC.find((d) => d.valeur === dic.destinataireService);
    const rolesReponse = configDestinataire?.rolesReponse ?? ['ADMINISTRATEUR'];
    const estDestinataireNomme = !!userId && !!dic.destinataireUserId && userId === dic.destinataireUserId;
    const estRoleHabilite = !!userRole && rolesReponse.includes(userRole);
    if (!estDestinataireNomme && !estRoleHabilite) {
      return NextResponse.json(
        { erreur: `Seuls le destinataire de la DIC et les rôles habilités (${rolesReponse.join(', ')}) peuvent y répondre.` },
        { status: 403 }
      );
    }

    if (dic.statut !== DIC_STATUTS.EN_ATTENTE) {
      return NextResponse.json(
        { erreur: 'Cette DIC a déjà reçu une réponse — créez une NOUVELLE DIC si les informations transmises sont incomplètes (l\u2019historique est conservé).' },
        { status: 409 }
      );
    }

    const dossierCourant = dic.dossier;
    if (dossierCourant.statut !== 'EN_ANALYSE') {
      return NextResponse.json(
        { erreur: `Le dossier n'est plus en analyse (${dossierCourant.statut}) — la réponse ne peut plus être transmise sur cette demande.` },
        { status: 409 }
      );
    }

    // ─── Décision APPROBEE : le barème et les plafonds sont re-vérifiés ──────
    // (montant soumis = montant restant éligible après exclusion partielle,
    // sinon montant demandé — identique à la validation directe du médecin).
    const decisionApprobée = decision === DIC_ECHANGE_DECISIONS.APPROBEE;
    const montantEligibleEffectif = dossierCourant.montantEligible
      ? enNombre(dossierCourant.montantEligible)
      : null;
    const montantSoumisPlafond =
      montantEligibleEffectif ?? enNombre(dossierCourant.montantReclame) ?? 0;

    if (decisionApprobée && dossierCourant.assureId) {
      const plafondResult = await verifierPlafondAnnuel({
        assureId: dossierCourant.assureId,
        societeId: dossierCourant.societeId,
        typeActe: dossierCourant.typeDossier,
        montantDemande: montantSoumisPlafond,
        prestataireId: dossierCourant.prestataireId || undefined,
        excludeDossierId: id,
        datePrestation: dossierCourant.dateSoins ?? dossierCourant.dateReception,
        dateReception: dossierCourant.dateReception, // BIZ-2 : année de réception
      });
      if (!plafondResult.autorise &&
          ['ASSURE_INACTIF', 'PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'PRESTATAIRE_INACTIF'].includes(plafondResult.raison)) {
        return NextResponse.json(
          { erreur: `Décision bloquée : ${plafondResult.message}`, plafondAtteint: true, raison: plafondResult.raison },
          { status: 422 }
        );
      }
    }

    // ─── Transaction : échange append-only + décision sur le dossier ────────
    const resultat = await db.$transaction(async (tx) => {
      // Re-lecture sous transaction : la DIC peut avoir reçu une réponse
      // simultanée — une seule réponse fait foi (unique par demande).
      const actuelle = await tx.dicDemande.findUnique({ where: { id: dicId } });
      if (!actuelle || actuelle.statut !== DIC_STATUTS.EN_ATTENTE) {
        throw new Error('DIC_DEJA_REPONDUE');
      }

      await tx.dicEchange.create({
        data: {
          dicId,
          type: decision ? DIC_ECHANGE_TYPES.DECISION : DIC_ECHANGE_TYPES.REPONSE,
          auteurId: userId || null,
          contenu,
          observation: observation || null,
          documentUrl: documentUrl || null,
          decision: decision || null,
          pieces: pieces && pieces.length > 0 ? pieces : undefined,
        },
      });

      await tx.dicDemande.update({
        where: { id: dicId },
        data: {
          statut: DIC_STATUTS.REPONSE_TRANSMISE,
          reponduParId: userId || null,
          reponduLe: new Date(),
        },
      });

      // ─── Effet de la décision sur le statut du dossier ──────────────────────
      const nouveauStatut = decision
        ? (decisionApprobée ? 'VALIDE' : 'REJETE')
        : null;

      if (nouveauStatut && nouveauStatut !== dossierCourant.statut) {
        // Sérialisation plafond (identique au PATCH) : verrou FOR UPDATE du
        // barème + re-vérification de la consommation annuelle dans la
        // transaction — deux validations simultanées ne peuvent pas dépasser
        // le reliquat.
        if (decisionApprobée && dossierCourant.assureId) {
          const baremeTx = await trouverBaremeValide(tx, {
            societeId: dossierCourant.societeId,
            prestation: dossierCourant.typeDossier,
            date: dossierCourant.dateSoins ?? dossierCourant.dateReception,
          });
          if (baremeTx) {
            await tx.$queryRaw`SELECT "id" FROM "Bareme" WHERE "id" = ${baremeTx.id} FOR UPDATE`;
            const fenetreTx = fenetreAnnuelle(dossierCourant.dateReception ?? new Date());
            const dossiersAnnee = await tx.dossier.findMany({
              where: {
                assureId: dossierCourant.assureId,
                societeId: dossierCourant.societeId,
                typeDossier: dossierCourant.typeDossier,
                dateReception: { gte: fenetreTx.debut, lte: fenetreTx.fin },
                statut: { in: ['EN_ANALYSE', 'VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'] },
                id: { not: id },
              },
              select: { montantPaye: true, montantValide: true, montantEligible: true, montantReclame: true },
            });
            const consomme = sommer(
              dossiersAnnee.map((d) =>
                d.montantPaye ?? d.montantValide
                  ?? (d.montantEligible ? enNombre(d.montantEligible) : null)
                  ?? d.montantReclame),
            );
            const maxConsommable = montantEligibleEffectif
              ? Math.max(montantEligibleEffectif, enNombre(dossierCourant.montantValide) ?? 0)
              : Math.max(enNombre(dossierCourant.montantReclame) ?? 0, enNombre(dossierCourant.montantValide) ?? 0);
            if (superieurOuEgal(consomme.plus(maxConsommable), baremeTx.plafond)) {
              throw new Error(
                `PLAFOND_ATTEINT_TRANSACTION: Plafond ${dossierCourant.typeDossier} atteint lors de la décision DIC`,
              );
            }
          }
        }

        const courant = parserHistorique(dossierCourant.historique);
        const piecesLabel = pieces && pieces.length > 0 ? ` — pièces jointes : ${pieces.map((p) => p.nom).join(', ')}` : '';
        const entree = validerEntreeHistorique({
          date: new Date().toISOString(),
          statut: nouveauStatut,
          statutPrecedent: dossierCourant.statut,
          commentaire: decisionApprobée
            ? `DIC #${dic.numero} — décision APPROBÉE par ${configDestinataire?.label ?? dic.destinataireService} : ${contenu}${piecesLabel}`
            : `DIC #${dic.numero} — décision REJETÉE par ${configDestinataire?.label ?? dic.destinataireService} : ${contenu}${piecesLabel}`,
          ...(userId ? { userId } : {}),
        });

        await tx.dossier.update({
          where: { id },
          data: {
            statut: nouveauStatut,
            ...(decisionApprobée ? {} : { motifRejet: contenu }),
            historique: serialiserHistorique([...courant, entree]),
          },
          select: { id: true, numeroDossier: true, statut: true },
        });

        // Traçabilité KPI : fermeture de l'étape contrôle médical, ouverture
        // de l'étape du service suivant (TECHNIQUE pour VALIDE ; terminale
        // pour REJETE) — même discipline que PATCH /api/dossiers/[id].
        await synchroniserEtapes(tx, {
          dossierId: id,
          statutAvant: dossierCourant.statut,
          statutApres: nouveauStatut,
          gestionnairesApres: {},
          userId,
          userRole,
          source: 'CIRCUIT',
        });
      } else {
        // Avis simple : retour automatique dans la file du médecin conseil
        // initiateur — le dossier RESTE EN_ANALYSE, l'entrée d'historique
        // matérialise le retour ; aucune validation n'est déclenchée.
        const courant = parserHistorique(dossierCourant.historique);
        const piecesLabel = pieces && pieces.length > 0 ? ` — pièces jointes : ${pieces.map((p) => p.nom).join(', ')}` : '';
        const entree = validerEntreeHistorique({
          date: new Date().toISOString(),
          statut: 'EN_ANALYSE',
          commentaire: `DIC #${dic.numero} — réponse transmise${documentUrl ? ` (document : ${documentUrl})` : ''}${piecesLabel} — retour dans la file du médecin conseil initiateur`,
          ...(userId ? { userId } : {}),
        });
        await tx.dossier.update({
          where: { id },
          data: { historique: serialiserHistorique([...courant, entree]) },
        });
      }

      // ─── Notifications in-app (dans la transaction, non bloquantes) ─────────
      const auteur = auteurDepuisHeaders(request.headers);
      const numero = dossierCourant.numeroDossier;
      const baseNotification = {
        dossierId: id,
        numeroDossier: numero,
        expediteurId: auteur.id,
        expediteurNom: auteur.nom,
        expediteurRole: auteur.role,
      };
      const sujetDossier = `Dossier ${numero} — ${dossierCourant.beneficiaire}`;

      if (decisionApprobée) {
        // Décision DIC approbée : le médecin initiateur ET le service
        // technique (dispatching) sont notifiés — le dossier entre dans la
        // file d'assignation.
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: [
            dic.creeeParId,
            ...(await destinatairesServiceTechnique(tx)),
          ],
          type: NOTIFICATION_TYPES.DECISION_DIC,
          titre: 'DIC — décision APPROBÉE',
          message: `${sujetDossier} : la demande d'informations complémentaires a été approuvée — le dossier est validé et entre dans la file du service Technique.`,
          commentaire: contenu,
        });
      } else if (decision === DIC_ECHANGE_DECISIONS.REJETEE) {
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: [dic.creeeParId, dossierCourant.createurId],
          type: NOTIFICATION_TYPES.DECISION_DIC,
          titre: 'DIC — décision REJETÉE',
          message: `${sujetDossier} : la demande a été rejetée définitivement — le dossier est clôturé, l'historique est conservé.`,
          commentaire: contenu,
        });
      } else {
        // Avis simple : retour dans la file du médecin initiateur.
        await creerNotifications(tx, {
          ...baseNotification,
          destinataireIds: [dic.creeeParId],
          type: NOTIFICATION_TYPES.DIC_REPONSE,
          titre: 'DIC — réponse transmise',
          message: `${sujetDossier} : une réponse a été transmise — le dossier est de retour dans votre file de travail (EN_ANALYSE).`,
          commentaire: contenu,
        });
      }

      return { nouveauStatut, decisionApprobée };
    }).catch((e) => {
      if (e instanceof Error && e.message === 'DIC_DEJA_REPONDUE') {
        throw new Error('DIC_DEJA_REPONDUE');
      }
      throw e;
    });

    // ─── Notification au médecin conseil initiateur (e-mail, best-effort) ────
    try {
      if (dic.creeePar?.email) {
        const { envoyerCourriel } = await import('@/lib/mail');
        const objetDecision = decision
          ? (resultat.decisionApprobée ? 'décision APPROBÉE' : 'décision REJETÉE')
          : 'réponse transmise';
        await envoyerCourriel({
          destinataires: [dic.creeePar.email],
          sujet: `DIC #${dic.numero} — ${objetDecision} (dossier ${dossierCourant.numeroDossier})`,
          texte:
            (decision
              ? (resultat.decisionApprobée
                ? `Le destinataire a approuvé votre demande : le dossier est VALIDÉ et transmis au service Technique.\n`
                : `Le destinataire a rejeté votre demande : le dossier est REJETÉ définitivement.\n`)
              : `Le destinataire a transmis sa réponse à votre demande d'informations complémentaires.\n\n`) +
            `Dossier : ${dossierCourant.numeroDossier} — ${dossierCourant.beneficiaire}\n` +
            `Décision/réponse : ${contenu}\n` +
            (documentUrl ? `Document complémentaire : ${documentUrl}\n` : '') +
            (pieces && pieces.length > 0 ? `Pièces jointes : ${pieces.map((p) => p.nom).join(', ')}\n` : '') +
            `\n` +
            (decision
              ? ''
              : `Le dossier est de retour dans votre file de travail (EN_ANALYSE). Vous pouvez valider, exclure ou émettre une nouvelle DIC.`),
        });
      }
    } catch (e) {
      console.warn('DIC : notification e-mail au médecin conseil non envoyée (SMTP indisponible ?)', e);
    }

    const dicMiseAJour = await db.dicDemande.findUnique({
      where: { id: dicId },
      include: { echanges: { orderBy: { date: 'asc' } } },
    });

    return NextResponse.json(
      {
        dicDemande: dicMiseAJour,
        retourMedecinConseil: !decision,
        statutDossier: resultat.nouveauStatut ?? dossierCourant.statut,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'DIC_DEJA_REPONDUE') {
      return NextResponse.json(
        { erreur: 'Cette DIC a déjà reçu une réponse (traitement simultané) — rechargez la demande.' },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message.includes('PLAFOND_ATTEINT_TRANSACTION')) {
      return NextResponse.json(
        {
          erreur: error.message.replace('PLAFOND_ATTEINT_TRANSACTION: ', 'Décision bloquée : '),
          plafondAtteint: true,
        },
        { status: 422 }
      );
    }
    console.error('Erreur réponse DIC :', error);
    return NextResponse.json({ erreur: 'Erreur lors de l\u2019enregistrement de la réponse DIC' }, { status: 500 });
  }
}
