import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";

/**
 * POST /api/notifications/[id]/lire — marque UNE notification comme lue.
 * Garde stricte : seule la notification du compte connecté peut être marquée
 * (le filtre destinataireId = JWT est appliqué dans le updateWhere — une
 * notification d'un autre compte répond 404, jamais une écriture).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  const userId = request.headers.get('x-user-id');
  if (!userId) {
    return NextResponse.json({ erreur: 'Compte introuvable.' }, { status: 401 });
  }

  const { id } = await params;
  const notification = await db.notification.updateMany({
    where: { id, destinataireId: userId, lue: false },
    data: { lue: true, lueLe: new Date() },
  });

  if (notification.count === 0) {
    return NextResponse.json(
      { erreur: 'Notification introuvable (ou déjà lue).' },
      { status: 404 }
    );
  }

  const nonLues = await db.notification.count({
    where: { destinataireId: userId, lue: false },
  });
  return NextResponse.json({ ok: true, nonLues });
}
