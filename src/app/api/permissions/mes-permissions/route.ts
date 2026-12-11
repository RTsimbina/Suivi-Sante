/**
 * /api/permissions/mes-permissions — Niveaux EFFECTIFS de l'utilisateur
 * connecté (défauts de rôle + surcharges de la matrice). Consommé par la
 * coque (src/app/page.tsx) pour filtrer les menus et garder les routes :
 * un module « Aucun accès » est masqué et inaccessible par URL.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAuth } from '@/lib/authorize';
import { getUserInfoFromRequest } from '@/lib/audit-log';
import { niveauxEffectifs, roleSoumisMatrice } from '@/lib/permissions-utilisateur';

export async function GET(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const info = await getUserInfoFromRequest(request);
  const role = info.role ?? '';
  if (!role || !roleSoumisMatrice(role)) {
    // Rôles externes / sans rôle : aucune vue interne de toute façon.
    return NextResponse.json({ niveaux: {} });
  }

  const niveaux = await niveauxEffectifs(role, info.id);
  return NextResponse.json({ niveaux });
}
