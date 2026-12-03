import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { parseJsonBody } from "@/lib/validation/parse";
import { z } from "zod";
import {
  DESTINATAIRES_DIC,
  DIC_ECHANGE_TYPES,
  DIC_STATUTS,
} from '@/lib/statuts';
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';

/**
 * Circuit cible §2.2/2.3 — Réponse à une DIC + RETOUR AUTOMATIQUE au médecin
 * conseil qui a initié la demande.
 *
 * Le destinataire (ou l'administrateur) répond DANS le dossier : la réponse
 * est APPEND-ONLY (aucun échange n'écrase un précédent), les documents
 * complémentaires référencés sont conservés, la demande passe à
 * « REPONSE_TRANSMISE » et le dossier REVIENT AUTOMATIQUEMENT dans la file du
 * médecin initiateur — il est déjà EN_ANALYSE sous sa responsabilité, aucune
 * transition n'est effectuée et AUCUNE validation médicale n'est déclenchée
 * automatiquement. Le médecin reçoit une notification e-mail (best-effort).
 */

const reponseSchema = z.object({
  contenu: z.string().trim().min(1, "La réponse est obligatoire").max(5000),
  observation: z.string().trim().max(2000).optional().nullable(),
  // Référence du document complémentaire joint (Justificatif déjà déposé via
  // l'onglet Justificatifs, ou URL de dépôt) — conservée avec la réponse.
  documentUrl: z.string().trim().max(500).optional().nullable(),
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
    const { contenu, observation, documentUrl } = parsed.data;

    const dic = await db.dicDemande.findUnique({
      where: { id: dicId },
      include: {
        creeePar: { select: { id: true, nom: true, email: true } },
        echanges: { orderBy: { date: 'asc' } },
        dossier: { select: { id: true, numeroDossier: true, beneficiaire: true, statut: true, historique: true } },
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

    // ─── Transaction : réponse append-only + retour automatique au médecin ──
    await db.$transaction(async (tx) => {
      // Re-lecture sous transaction : la DIC peut avoir reçu une réponse
      // simultanée — une seule réponse fait foi (unique par demande).
      const actuelle = await tx.dicDemande.findUnique({ where: { id: dicId } });
      if (!actuelle || actuelle.statut !== DIC_STATUTS.EN_ATTENTE) {
        throw new Error('DIC_DEJA_REPONDUE');
      }

      await tx.dicEchange.create({
        data: {
          dicId,
          type: DIC_ECHANGE_TYPES.REPONSE,
          auteurId: userId || null,
          contenu,
          observation: observation || null,
          documentUrl: documentUrl || null,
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

      // Retour automatique dans la file du médecin conseil initiateur : le
      // dossier RESTE EN_ANALYSE (sa file de travail) — l'entrée d'historique
      // matérialise le retour ; aucune validation médicale n'est déclenchée.
      const courant = parserHistorique(dossierCourant.historique);
      const entree = validerEntreeHistorique({
        date: new Date().toISOString(),
        statut: 'EN_ANALYSE',
        commentaire: `DIC #${dic.numero} — réponse transmise${documentUrl ? ` (document : ${documentUrl})` : ''} — retour dans la file du médecin conseil initiateur`,
        ...(userId ? { userId } : {}),
      });
      await tx.dossier.update({
        where: { id },
        data: { historique: serialiserHistorique([...courant, entree]) },
      });
    }).catch((e) => {
      if (e instanceof Error && e.message === 'DIC_DEJA_REPONDUE') {
        throw new Error('DIC_DEJA_REPONDUE');
      }
      throw e;
    });

    // ─── Notification au médecin conseil initiateur (best-effort) ────────────
    try {
      if (dic.creeePar?.email) {
        const { envoyerCourriel } = await import('@/lib/mail');
        await envoyerCourriel({
          destinataires: [dic.creeePar.email],
          sujet: `DIC #${dic.numero} — réponse transmise (dossier ${dossierCourant.numeroDossier})`,
          texte:
            `Le destinataire a transmis sa réponse à votre demande d'informations complémentaires.\n\n` +
            `Dossier : ${dossierCourant.numeroDossier} — ${dossierCourant.beneficiaire}\n` +
            `Réponse : ${contenu}\n` +
            (documentUrl ? `Document complémentaire : ${documentUrl}\n` : '') +
            `\nLe dossier est de retour dans votre file de travail (EN_ANALYSE). ` +
            `Vous pouvez valider, exclure ou émettre une nouvelle DIC.`,
        });
      }
    } catch (e) {
      console.warn('DIC : notification e-mail au médecin conseil non envoyée (SMTP indisponible ?)', e);
    }

    const dicMiseAJour = await db.dicDemande.findUnique({
      where: { id: dicId },
      include: { echanges: { orderBy: { date: 'asc' } } },
    });

    return NextResponse.json({ dicDemande: dicMiseAJour, retourMedecinConseil: true }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === 'DIC_DEJA_REPONDUE') {
      return NextResponse.json(
        { erreur: 'Cette DIC a déjà reçu une réponse (traitement simultané) — rechargez la demande.' },
        { status: 409 }
      );
    }
    console.error('Erreur réponse DIC :', error);
    return NextResponse.json({ erreur: 'Erreur lors de l\u2019enregistrement de la réponse DIC' }, { status: 500 });
  }
}
