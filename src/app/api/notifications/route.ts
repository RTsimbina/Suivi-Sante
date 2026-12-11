import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";

/**
 * Notifications in-app du workflow des dossiers REÇU.
 *
 * GET : liste des notifications du compte connecté (les plus récentes
 * d'abord), avec le COMPTE DE NON LUES. Paramètres :
 *   - ?limit=N   (défaut 30, max 100)
 *   - ?nonLuesSeules=1 (liste restreinte aux non lues)
 *
 * Chaque notification porte : type d'action, numéro du dossier, auteur figé
 * (nom + rôle), date/heure, commentaire éventuel et lien direct vers le
 * dossier. Les notifications sont strictement personnelles : le filtre
 * destinataireId = compte du JWT est IMPOSÉ (aucun paramètre client ne peut
 * lire celles d'un autre compte).
 */

export async function GET(request: NextRequest) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  const userId = request.headers.get('x-user-id');
  if (!userId) {
    return NextResponse.json({ erreur: 'Compte introuvable.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '30', 10)));
  const nonLuesSeules = searchParams.get('nonLuesSeules') === '1';

  const where = {
    destinataireId: userId,
    ...(nonLuesSeules ? { lue: false } : {}),
  };

  const [notifications, nonLues] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    }),
    db.notification.count({ where: { destinataireId: userId, lue: false } }),
  ]);

  return NextResponse.json({ notifications, nonLues });
}
