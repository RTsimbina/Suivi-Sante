import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { parseJsonBody } from "@/lib/validation/parse";
import { z } from "zod";
import { confirmerRapprochement } from '@/lib/rapprochement';
import { logAuditOperation, getUserInfoFromRequest } from '@/lib/audit-log';

/**
 * Circuit cible §1.3/1.4 — Confirmation MANUELLE d'un rapprochement PROPOSE.
 *
 * Un rapprochement partiel (une source absente, écart de montant, référence
 * différente) ne passe JAMAIS automatiquement en paiement : après vérification
 * humaine, la COMPTABILITÉ peut le confirmer avec une JUSTIFICATION ÉCRITE
 * (obligatoire). La ligne devient CONFIRME (immuable — l'historique des
 * rapprochements est conservé) et le passage EN_PAIEMENT du dossier redevient
 * possible via PATCH (garde serveur). L'opération est journalisée dans l'audit.
 */

const confirmationSchema = z.object({
  justification: z
    .string()
    .trim()
    .min(5, "Une justification écrite (≥ 5 caractères) est obligatoire pour confirmer un rapprochement partiel")
    .max(2000),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const userRole = request.headers.get('x-user-role');
    const userId = request.headers.get('x-user-id');

    if (!userRole || !['ADMINISTRATEUR', 'COMPTABILITE'].includes(userRole)) {
      return NextResponse.json(
        { erreur: "Seuls les rôles 'COMPTABILITE' et 'ADMINISTRATEUR' peuvent confirmer un rapprochement." },
        { status: 403 }
      );
    }

    const { id } = await params;
    const parsed = await parseJsonBody(request, confirmationSchema);
    if (!parsed.success) return parsed.response;

    const resultat = await confirmerRapprochement({
      ligneId: id,
      userId: userId || 'systeme',
      justification: parsed.data.justification,
    });

    if (!resultat.ok) {
      return NextResponse.json({ erreur: resultat.erreur }, { status: resultat.status });
    }

    // Audit : confirmation d'un rapprochement = action financière sensible.
    const { nom: auditNom, id: auditId } = await getUserInfoFromRequest(request);
    const ligne = await db.rapprochementLigne.findUnique({ where: { id } });
    await logAuditOperation({
      entite: 'RapprochementLigne',
      entiteId: id,
      action: 'MODIFICATION',
      modifiePar: auditNom,
      modifieParId: auditId,
      objet: `Rapprochement ${resultat.dossierId} confirmé manuellement (${ligne?.correspondance ?? '—'})`,
      ancien: { statutRapprochement: 'PROPOSE' },
      nouveau: { statutRapprochement: 'CONFIRME', justification: parsed.data.justification },
      request,
    });

    return NextResponse.json({
      confirme: true,
      dossierId: resultat.dossierId,
      statutDossier: resultat.statutDossier,
      message:
        'Rapprochement confirmé avec justification. Le passage EN_PAIEMENT du dossier est désormais ' +
        'autorisé via la transition contrôlée (PATCH statut EN_PAIEMENT).',
    });
  } catch (error) {
    console.error('Erreur confirmation rapprochement :', error);
    return NextResponse.json({ erreur: 'Erreur lors de la confirmation du rapprochement' }, { status: 500 });
  }
}
