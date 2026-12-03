import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { parseJsonBody } from "@/lib/validation/parse";
import { z } from "zod";
import { executerRapprochement } from '@/lib/rapprochement';

/**
 * Circuit cible §1 — Rapprochement ISA × Comptabilité.
 *
 * POST : lance le rapprochement des dossiers demandés (ou de tous les dossiers
 * portant des données ISA / Comptabilité). Trois issues par dossier :
 * CORRESPONDANCE (conforme — passage EN_PAIEMENT automatique si le dossier est
 * EN_COMPTABILITE), PARTIELLE (anomalies → liste de contrôle), AUCUNE. Les
 * dossiers VALIDE (affectés TECHNIQUE) en attente de données sont simplement
 * rapportés comme AUCUNE — jamais passés en paiement.
 *
 * GET : liste de contrôle des lignes de rapprochement (PROPOSE pour
 * TECHNIQUE et COMPTABILITE ; CONFIRME historisé).
 */

const rapprochementSchema = z.object({
  // Dossiers ciblés — sinon : tous les dossiers portant des données des deux
  // sources (ou d'une seule : ils ressortent en PARTIELLE pour vérification).
  dossierIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
});

export async function POST(
  request: NextRequest,
) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const userRole = request.headers.get('x-user-role');
    const userId = request.headers.get('x-user-id');

    // Le rapprochement est un acte de COMPTABILITÉ (le passage EN_PAIEMENT
    // qui peut en découler aussi). TECHNIQUE consulte via GET.
    if (!userRole || !['ADMINISTRATEUR', 'COMPTABILITE'].includes(userRole)) {
      return NextResponse.json(
        { erreur: "Seuls les rôles 'COMPTABILITE' et 'ADMINISTRATEUR' peuvent lancer le rapprochement ISA × Comptabilité." },
        { status: 403 }
      );
    }

    const parsed = await parseJsonBody(request, rapprochementSchema);
    if (!parsed.success) return parsed.response;
    const { dossierIds } = parsed.data;

    const rapport = await executerRapprochement({ dossierIds, userId });

    return NextResponse.json(rapport);
  } catch (error) {
    console.error('Erreur rapprochement ISA × Comptabilité :', error);
    return NextResponse.json({ erreur: 'Erreur lors du rapprochement ISA × Comptabilité' }, { status: 500 });
  }
}

export async function GET(
  request: NextRequest,
) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const statutFiltre = searchParams.get('statut');

  const lignes = await db.rapprochementLigne.findMany({
    where: statutFiltre ? { statutRapprochement: statutFiltre } : undefined,
    orderBy: { date: 'desc' },
    take: 200,
    include: {
      dossier: {
        select: {
          id: true,
          numeroDossier: true,
          beneficiaire: true,
          statut: true,
          priorite: true,
          montantReclame: true,
          montantISA: true,
          montantCompta: true,
          societe: { select: { nom: true } },
        },
      },
    },
  });

  return NextResponse.json({ lignes });
}
