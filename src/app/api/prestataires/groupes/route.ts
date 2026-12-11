/**
 * /api/prestataires/groupes — Groupes de prestataires (GET liste, POST création).
 * ────────────────────────────────────────────────────────────────────────────
 * REPAIR d'une fonctionnalité dégradée : la vue Prestataires appelle ces deux
 * endpoints depuis le refactoring P2 (use-prestataires-data.ts), mais la route
 * n'existait pas — les listes restaient vides en silence et la création de
 * groupe échouait. Le modèle GroupePrestataire existait déjà (schéma Prisma)
 * : la table est en production depuis la baseline db push.
 *
 * Baseline Edge (déjà configurée dans api-permissions) :
 *   GET   → rôles internes du circuit + DG en readOnly (consultation) ;
 *   POST  → ADMINISTRATEUR + TECHNIQUE uniquement (fonction technique).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkAuth } from '@/lib/authorize';
import { db } from '@/lib/db';
import { getUserInfoFromRequest, logAuditOperation } from '@/lib/audit-log';
import { parseJsonBody } from '@/lib/validation/parse';

const groupeSchema = z.object({
  nom: z
    .string()
    .trim()
    .min(2, 'Le nom du groupe doit compter au moins 2 caractères.')
    .max(80, 'Le nom du groupe ne peut pas dépasser 80 caractères.'),
  description: z.string().trim().max(300, 'La description ne peut pas dépasser 300 caractères.').nullish(),
});

export async function GET(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const groupes = await db.groupePrestataire.findMany({
    select: {
      id: true,
      nom: true,
      description: true,
      _count: { select: { prestataires: true } },
    },
    orderBy: { nom: 'asc' },
  });

  return NextResponse.json({
    groupes: groupes.map(g => ({
      id: g.id,
      nom: g.nom,
      description: g.description,
      nbPrestataires: g._count.prestataires,
    })),
  });
}

export async function POST(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const parsed = await parseJsonBody(request, groupeSchema);
  if (!parsed.success) return parsed.response;
  const nom = parsed.data.nom;
  const description = parsed.data.description || null;

  const existant = await db.groupePrestataire.findUnique({ where: { nom }, select: { id: true } });
  if (existant) {
    return NextResponse.json({ erreur: `Un groupe nommé « ${nom} » existe déjà.` }, { status: 409 });
  }

  const info = await getUserInfoFromRequest(request);
  const groupe = await db.groupePrestataire.create({
    data: { nom, description },
    select: { id: true, nom: true, description: true },
  });

  // Traçabilité (Journal de Bord) — la création d'un référentiel est journalisée.
  await logAuditOperation({
    entite: 'GroupePrestataire',
    entiteId: groupe.id,
    action: 'CREATION',
    resume: `Groupe de prestataires « ${nom} » créé`,
    modifiePar: info.nom,
    modifieParId: info.id,
    roleUtilisateur: info.role,
    module: 'Prestataires',
    objet: nom,
    request,
  });

  return NextResponse.json({ ok: true, groupe }, { status: 201 });
}
