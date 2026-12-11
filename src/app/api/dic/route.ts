import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { parseJsonBody } from "@/lib/validation/parse";
import { z } from "zod";
import {
  DESTINATAIRE_DIC_VALEURS,
  DESTINATAIRES_DIC,
  DIC_STATUTS,
  ROLES_CREATION_DIC,
} from '@/lib/statuts';
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';
import {
  creerNotifications,
  utilisateursActifsParRole,
  auteurDepuisHeaders,
  NOTIFICATION_TYPES,
} from '@/lib/notifications';

/**
 * Circuit cible §2 — DIC : Demande d'informations complémentaires.
 *
 * POST : le médecin conseil (rôle SANTE) demande des informations
 * complémentaires à l'un des trois destinataires (service médical, directeur
 * médical, gestionnaire de portefeuille TECHNIQUE). Le dossier reste
 * EN_ANALYSE (il n'est PAS validé) ; la demande est journalisée dans
 * l'historique dossier ; une notification e-mail best-effort est envoyée au
 * destinataire nommé s'il existe.
 *
 * GET : liste des demandes DIC d'un dossier (échanges inclus) — membres
 * internes. L'identifiant du dossier est passé en ?dossierId=….
 *
 * (Chemin STATIQUE /api/dic : la matrice de permissions API est à base de
 * préfixes littéraux — un chemin dynamique /api/dossiers/[id]/dic ne serait
 * pas résolu et retomberait sur /api/dossiers, dont POST exclut SANTE.)
 */

const dicCreateSchema = z.object({
  dossierId: z.string().trim().min(1).max(64),
  destinataireService: z.enum(DESTINATAIRE_DIC_VALEURS as [string, ...string[]]),
  // Utilisateur précis visé — OBLIGATOIRE pour GESTIONNAIRE_PORTEFEUILLE
  // (membre TECHNIQUE identifié), optionnel pour les files de service.
  destinataireUserId: z.string().trim().min(1).max(64).optional().nullable(),
  // Alternative pragmatique au sélecteur d'utilisateurs (aucune liste
  // d'utilisateurs exposée hors administration) : l'e-mail du destinataire
  // nommé est résolu côté serveur.
  destinataireEmail: z.string().trim().email().max(200).optional().nullable(),
  motif: z.string().trim().min(1, "Le motif de la demande est obligatoire").max(2000),
  informationsAttendues: z
    .string()
    .trim()
    .min(1, "Les informations attendues sont obligatoires")
    .max(5000),
  piecesDemandees: z.string().trim().max(2000).optional().nullable(),
});

export async function GET(
  request: NextRequest,
) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const dossierId = searchParams.get('dossierId');
  if (!dossierId) {
    return NextResponse.json({ erreur: 'Paramètre dossierId requis.' }, { status: 400 });
  }

  const dicDemandes = await db.dicDemande.findMany({
    where: { dossierId },
    orderBy: { numero: 'asc' },
    include: {
      echanges: { orderBy: { date: 'asc' } },
      destinataire: { select: { id: true, nom: true, email: true, role: true } },
      creeePar: { select: { id: true, nom: true, email: true } },
    },
  });

  return NextResponse.json({ dicDemandes });
}

export async function POST(
  request: NextRequest,
) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const userRole = request.headers.get('x-user-role');
    const userId = request.headers.get('x-user-id');

    if (!userRole || !ROLES_CREATION_DIC.includes(userRole)) {
      return NextResponse.json(
        { erreur: "Seuls le médecin conseil (SANTE) et l'administrateur peuvent créer une DIC." },
        { status: 403 }
      );
    }

    const parsed = await parseJsonBody(request, dicCreateSchema);
    if (!parsed.success) return parsed.response;
    const { dossierId: id, destinataireService, destinataireUserId: destinataireUserIdDirect, destinataireEmail, motif, informationsAttendues, piecesDemandees } = parsed.data;
    // Résolution du destinataire nommé : par identifiant OU par e-mail
    // (l'e-mail est la seule saisie praticable hors administration).
    let destinataireUserId = destinataireUserIdDirect ?? null;
    if (!destinataireUserId && destinataireEmail) {
      const parEmail = await db.utilisateur.findUnique({
        where: { email: destinataireEmail.toLowerCase() },
        select: { id: true },
      });
      if (!parEmail) {
        return NextResponse.json({ erreur: 'Aucun utilisateur actif avec cet e-mail destinataire.' }, { status: 400 });
      }
      destinataireUserId = parEmail.id;
    }

    const dossier = await db.dossier.findUnique({
      where: { id },
      select: { id: true, numeroDossier: true, statut: true, societeId: true, historique: true, beneficiaire: true },
    });
    if (!dossier) {
      return NextResponse.json({ erreur: 'Dossier introuvable' }, { status: 404 });
    }

    // Une DIC est une étape d'analyse médicale : le dossier reste dans la file
    // du médecin conseil (EN_ANALYSE) et n'est PAS considéré comme validé.
    if (dossier.statut !== 'EN_ANALYSE') {
      return NextResponse.json(
        { erreur: `Une DIC ne peut être créée que sur un dossier en analyse (statut actuel : ${dossier.statut}).` },
        { status: 409 }
      );
    }

    // GESTIONNAIRE_PORTEFEUILLE = membre TECHNIQUE précis : l'utilisateur
    // destinataire doit exister, être actif et appartenir au service TECHNIQUE.
    let destinataire: { id: string; email: string; nom: string } | null = null;
    if (destinataireUserId) {
      const utilisateur = await db.utilisateur.findUnique({
        where: { id: destinataireUserId },
        select: { id: true, email: true, nom: true, role: true, actif: true },
      });
      if (!utilisateur || !utilisateur.actif) {
        return NextResponse.json({ erreur: 'Utilisateur destinataire introuvable ou désactivé.' }, { status: 400 });
      }
      if (destinataireService === 'GESTIONNAIRE_PORTEFEUILLE' && utilisateur.role !== 'TECHNIQUE') {
        return NextResponse.json(
          { erreur: 'Un gestionnaire de portefeuille doit être un utilisateur du service TECHNIQUE.' },
          { status: 400 }
        );
      }
      destinataire = { id: utilisateur.id, email: utilisateur.email, nom: utilisateur.nom };
    }

    const configDestinataire = DESTINATAIRES_DIC.find((d) => d.valeur === destinataireService);
    const numeroSuivant = (await db.dicDemande.count({ where: { dossierId: id } })) + 1;

    const dic = await db.$transaction(async (tx) => {
      const demande = await tx.dicDemande.create({
        data: {
          dossierId: id,
          numero: numeroSuivant,
          destinataireService,
          destinataireUserId: destinataireUserId || null,
          motif,
          informationsAttendues,
          piecesDemandees: piecesDemandees || null,
          statut: DIC_STATUTS.EN_ATTENTE,
          creeeParId: userId || 'systeme',
        },
      });

      // Échange initial (append-only — la demande elle-même est tracée).
      await tx.dicEchange.create({
        data: {
          dicId: demande.id,
          type: 'DEMANDE',
          auteurId: userId || null,
          contenu: `Demande adressée à ${configDestinataire?.label ?? destinataireService} — motif : ${motif}. Informations attendues : ${informationsAttendues}${piecesDemandees ? `. Pièces demandées : ${piecesDemandees}` : ''}`,
        },
      });

      // Historique dossier (schéma canonique — entrée validée strict).
      const courant = parserHistorique(dossier.historique);
      const entree = validerEntreeHistorique({
        date: new Date().toISOString(),
        statut: dossier.statut,
        commentaire: `DIC #${numeroSuivant} adressée à ${configDestinataire?.label ?? destinataireService}${destinataire ? ` (${destinataire.nom})` : ''} — en attente de réponse`,
        ...(userId ? { userId } : {}),
      });
      await tx.dossier.update({
        where: { id },
        data: { historique: serialiserHistorique([...courant, entree]) },
      });

      // ─── Workflow REÇU 2026-12 : notification in-app du destinataire ────────
      // Nommé → lui seul ; file de service → tous les comptes actifs du
      // service destinataire. Dans la transaction (jamais de notification
      // fantôme) ; échec non bloquant.
      const destinatairesInApp = destinataireUserId
        ? [destinataireUserId]
        : (await utilisateursActifsParRole(
            tx,
            destinataireService === 'GESTIONNAIRE_PORTEFEUILLE' ? 'TECHNIQUE' : 'SANTE',
          ));
      const auteur = auteurDepuisHeaders(request.headers);
      await creerNotifications(tx, {
        destinataireIds: destinatairesInApp,
        type: NOTIFICATION_TYPES.DIC_DEMANDE,
        titre: `DIC #${numeroSuivant} — informations complémentaires demandées`,
        message: `Dossier ${dossier.numeroDossier} — ${dossier.beneficiaire} : une demande d'informations complémentaires vous est adressée (${configDestinataire?.label ?? destinataireService}).`,
        commentaire: motif,
        expediteurId: auteur.id,
        expediteurNom: auteur.nom,
        expediteurRole: auteur.role,
      });

      return demande;
    });

    // Notification e-mail best-effort au destinataire nommé — un échec SMTP
    // est journalisé mais n'annule JAMAIS la DIC (elle vit dans le dossier).
    if (destinataire) {
      try {
        const { envoyerCourriel } = await import('@/lib/mail');
        await envoyerCourriel({
          destinataires: [destinataire.email],
          sujet: `DIC #${numeroSuivant} — dossier ${dossier.numeroDossier} (${dossier.beneficiaire})`,
          texte:
            `Une demande d'informations complémentaires vous est adressée.\n\n` +
            `Dossier : ${dossier.numeroDossier} — ${dossier.beneficiaire}\n` +
            `Motif : ${motif}\n` +
            `Informations attendues : ${informationsAttendues}\n` +
            (piecesDemandees ? `Pièces demandées : ${piecesDemandees}\n` : '') +
            `\nRépondez directement dans le dossier (onglet DIC).`,
        });
      } catch (e) {
        console.warn('DIC : notification e-mail non envoyée (SMTP indisponible ?)', e);
      }
    }

    return NextResponse.json({ dicDemande: dic, numero: numeroSuivant }, { status: 201 });
  } catch (error) {
    console.error('Erreur création DIC :', error);
    return NextResponse.json({ erreur: 'Erreur lors de la création de la DIC' }, { status: 500 });
  }
}
