import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";

/**
 * POST /api/notifications/lire-tout — marque TOUTES les notifications du
 * compte connecté comme lues (strictement personnel : le filtre
 * destinataireId = JWT est imposé).
 */
export async function POST(request: NextRequest) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  const userId = request.headers.get('x-user-id');
  if (!userId) {
    return NextResponse.json({ erreur: 'Compte introuvable.' }, { status: 401 });
  }

  const resultat = await db.notification.updateMany({
    where: { destinataireId: userId, lue: false },
    data: { lue: true, lueLe: new Date() },
  });

  return NextResponse.json({ ok: true, marquees: resultat.count, nonLues: 0 });
}
