import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import {
  perimetreDepuisHeaders,
  refuserHorsPerimetre,
} from "@/lib/data-isolation";
import { masquerDossierPourRole } from "@/lib/services/serialisation-dossier";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { id } = await params;

    // ─── Isolation des données (RLS applicatif, voir data-isolation.ts) ────
    // Rôles externes : le dossier doit appartenir à LEUR société (JWT).
    // Hors périmètre → 404 (ne pas révéler l'existence du dossier).
    const perimetre = perimetreDepuisHeaders(request.headers);
    const isolationError = refuserHorsPerimetre(perimetre);
    if (isolationError) return isolationError;

    const dossier = await db.dossier.findUnique({
      where:
        perimetre.restricted && perimetre.societeId
          ? { id, societeId: perimetre.societeId }
          : { id },
      include: {
        societe: true,
        assure: true,
        prestataire: true,
        gestionnaireAccueil: true,
        gestionnaireTechnique: true,
        gestionnaireCompta: true,
        createur: { select: { id: true, nom: true, email: true, role: true } },
        commentaires: {
          orderBy: { createdAt: "desc" },
          include: { auteur: { select: { id: true, nom: true, role: true } } },
        },
        // P3 — les justificatifs ne renvoient QUE leurs métadonnées : le
        // champ chemin (data URI complet en mode DB, jusqu'à ~13 Mo par
        // fichier) n'a pas à transiter dans la réponse de détail. Le contenu
        // binaire est toujours demandé à part via /api/upload?id=, qui
        // applique le périmètre société — sinon chaque consultation d'un
        // dossier chargait tous les justificatifs en mémoire.
        justificatifs: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            type: true,
            nomFichier: true,
            tailleKo: true,
            uploadedBy: true,
            createdAt: true,
          },
        },
        // Cartographie (cas particulier DIC) : compteur de DIC en attente —
        // le dossier ne peut pas être considéré comme prêt au paiement tant
        // qu'une demande d'informations complémentaires reste ouverte. Seul
        // le NOMBRE est renvoyé (dicDemandes retiré de la sortie) : le
        // contenu complet reste réservé à l'onglet DIC via /api/dic.
        dicDemandes: {
          where: { statut: 'EN_ATTENTE' },
          select: { id: true },
        },
        // Cartographie réception TP : factures individuelles regroupées sous
        // le numéro TP — validation et règlement suivis facture par facture.
        factures: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!dossier) {
      return NextResponse.json({ erreur: "Dossier introuvable" }, { status: 404 });
    }

    // Parser l'historique JSON
    let historiqueParsed: { date: string; statut: string; commentaire: string }[] = [];
    try {
      historiqueParsed = JSON.parse(dossier.historique);
    } catch {
      historiqueParsed = [];
    }

    // Cartographie (DIC) : nombre de demandes en attente. Gardé robuste face
    // à une réponse Prisma sans la relation (mocks de tests, réponses legacy).
    const dicEnAttente = Array.isArray(dossier.dicDemandes) ? dossier.dicDemandes.length : 0;

    // ─── SEC-1 : confidentialité alignée sur la route de liste (P2-03) ──────
    // Les rôles externes reçoivent le NSS du dossier et de l'assuré masqués
    // et SANS les commentaires privés ; sérialisation centralisée dans
    // src/lib/services/serialisation-dossier.ts (source unique avec la liste).
    const dossierSortie = masquerDossierPourRole(
      {
        ...dossier,
        historiqueParsed,
        dicEnAttente,
        // Le tableau brut (motifs, destinataires…) ne quitte pas le serveur :
        // seul le compteur dicEnAttente est exposé, pour tous les rôles.
        dicDemandes: undefined,
      },
      perimetre.restricted,
    );

    return NextResponse.json(dossierSortie);
  } catch (error) {
    console.error('[DOSSIER_DETAIL] Erreur:', error);
    return NextResponse.json({ erreur: "Erreur lors du chargement du dossier." }, { status: 500 });
  }
}