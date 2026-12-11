import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";

/**
 * GET /api/annuaire?role=TECHNIQUE|SANTE — annuaire minimal des comptes
 * ACTIFS d'un rôle du circuit, pour les sélecteurs de personnes du workflow
 * (assignation d'un collaborateur TECHNIQUE par le responsable, retour au
 * gestionnaire de portefeuille ou au directeur médical).
 *
 * Accès : ADMINISTRATEUR / TECHNIQUE / RESPONSABLE_SERVICE (api-permissions).
 * Champs exposés : id, nom, email, role — strictement nécessaires aux
 * sélecteurs ; aucune donnée sensible (aucun compte verrouillé ni inactif).
 */
export async function GET(request: NextRequest) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  const role = new URL(request.url).searchParams.get('role') || '';
  if (role !== 'TECHNIQUE' && role !== 'SANTE') {
    return NextResponse.json(
      { erreur: "Paramètre 'role' requis : TECHNIQUE ou SANTE." },
      { status: 400 }
    );
  }

  const utilisateurs = await db.utilisateur.findMany({
    where: { role, actif: true },
    select: { id: true, nom: true, email: true, role: true },
    orderBy: { nom: 'asc' },
  });

  return NextResponse.json({ utilisateurs });
}
