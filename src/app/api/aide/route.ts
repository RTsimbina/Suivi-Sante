/**
 * /api/aide — Guides d'utilisation de la partie GÉRÉE de l'Aide (CRUD).
 * ────────────────────────────────────────────────────────────────────────────
 * Cahier des charges §1 et §2 : « Aide & Prise en main — Consulter, créer,
 * modifier et mettre à jour les guides d'utilisation » pour l'Administrateur
 * système ET la Direction Générale.
 *
 * SECURITÉ (deux étages) :
 *   - Pare-feu Edge : lecture pour tous les rôles internes ; les écritures
 *     sont posées en baseline POUR TOUS (extension par surcharge, même
 *     modèle que /api/utilisateurs) afin qu'une surcharge de la matrice
 *     puisse accorder le module « aide » à un rôle de service sans toucher
 *     au code.
 *   - Matrice côté Node (src/lib/authorize.ts → niveauRequis) : les
 *     écritures exigent MODIFICATION sur le module « aide » — défaut :
 *     ADMIN + DG écrivent (§1/§2), les rôles de service sont en
 *     CONSULTATION (refus) sauf surcharge explicite de l'administrateur.
 *
 * Endpoints :
 *   GET    → guides actifs (ordre puis date de création) ;
 *   POST   → création (titre, catégorie, contenu, ordre) ;
 *   PUT    → modification ciblée (?id= ou body.id) ;
 *   DELETE → désactivation (soft delete, traçabilité conservée).
 * Chaque écriture est journalisée (logAuditOperation → Journal de Bord).
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkAuth } from '@/lib/authorize';
import { db } from '@/lib/db';
import { getUserInfoFromRequest, logAuditOperation } from '@/lib/audit-log';
import { parseJsonBody } from '@/lib/validation/parse';

const guideSchema = z.object({
  titre: z
    .string()
    .trim()
    .min(3, 'Le titre doit compter au moins 3 caractères.')
    .max(120, 'Le titre ne peut pas dépasser 120 caractères.'),
  categorie: z
    .string()
    .trim()
    .min(2, 'La catégorie doit compter au moins 2 caractères.')
    .max(60, 'La catégorie ne peut pas dépasser 60 caractères.'),
  contenu: z
    .string()
    .trim()
    .min(10, 'Le contenu doit compter au moins 10 caractères.')
    .max(20000, 'Le contenu ne peut pas dépasser 20 000 caractères.'),
  ordre: z.number().int().min(0).max(999).optional().default(0),
});

const guideUpdateSchema = z.object({
  id: z.string().min(1),
  // Schéma SANS défauts : un champ absent n'est pas modifié (ordre ne doit
  // pas être réécrit à 0 quand il n'est pas fourni).
  titre: guideSchema.shape.titre.optional(),
  categorie: guideSchema.shape.categorie.optional(),
  contenu: guideSchema.shape.contenu.optional(),
  ordre: z.number().int().min(0).max(999).optional(),
});

/** GET : liste des guides actifs — tous les rôles internes (consultation). */
export async function GET(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const guides = await db.guideAide.findMany({
    where: { actif: true },
    select: { id: true, titre: true, categorie: true, contenu: true, ordre: true, updatedAt: true },
    orderBy: [{ ordre: 'asc' }, { createdAt: 'asc' }],
  });
  return NextResponse.json({ guides });
}

/** POST : création d'un guide (MODIFICATION exigée par la matrice). */
export async function POST(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const parsed = await parseJsonBody(request, guideSchema);
  if (!parsed.success) return parsed.response;

  const info = await getUserInfoFromRequest(request);
  const guide = await db.guideAide.create({
    data: {
      titre: parsed.data.titre,
      categorie: parsed.data.categorie,
      contenu: parsed.data.contenu,
      ordre: parsed.data.ordre ?? 0,
      auteurId: info.id,
    },
    select: { id: true, titre: true, categorie: true, contenu: true, ordre: true, updatedAt: true },
  });

  await logAuditOperation({
    entite: 'GuideAide',
    entiteId: guide.id,
    action: 'CREATION',
    resume: `Guide « ${guide.titre} » créé (catégorie : ${guide.categorie})`,
    modifiePar: info.nom,
    modifieParId: info.id,
    roleUtilisateur: info.role,
    module: 'Aide & Prise en main',
    objet: guide.titre,
    request,
  });

  return NextResponse.json({ ok: true, guide }, { status: 201 });
}

/** PUT : modification d'un guide (diff journalisé champ par champ). */
export async function PUT(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const parsed = await parseJsonBody(request, guideUpdateSchema);
  if (!parsed.success) return parsed.response;
  const { id, ...champs } = parsed.data;

  const existant = await db.guideAide.findUnique({ where: { id } });
  if (!existant || !existant.actif) {
    return NextResponse.json({ erreur: 'Guide introuvable.' }, { status: 404 });
  }

  const info = await getUserInfoFromRequest(request);
  const guide = await db.guideAide.update({
    where: { id },
    data: {
      ...(champs.titre !== undefined ? { titre: champs.titre } : {}),
      ...(champs.categorie !== undefined ? { categorie: champs.categorie } : {}),
      ...(champs.contenu !== undefined ? { contenu: champs.contenu } : {}),
      ...(champs.ordre !== undefined ? { ordre: champs.ordre } : {}),
    },
    select: { id: true, titre: true, categorie: true, contenu: true, ordre: true, updatedAt: true },
  });

  await logAuditOperation({
    entite: 'GuideAide',
    entiteId: id,
    action: 'MODIFICATION',
    ancien: { titre: existant.titre, categorie: existant.categorie, contenu: existant.contenu, ordre: existant.ordre },
    nouveau: { titre: guide.titre, categorie: guide.categorie, contenu: guide.contenu, ordre: guide.ordre },
    modifiePar: info.nom,
    modifieParId: info.id,
    roleUtilisateur: info.role,
    module: 'Aide & Prise en main',
    objet: guide.titre,
    request,
  });

  return NextResponse.json({ ok: true, guide });
}

/** DELETE : désactivation (soft delete — le Journal conserve l'historique). */
export async function DELETE(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const id = new URL(request.url).searchParams.get('id');
  if (!id) {
    return NextResponse.json({ erreur: 'Paramètre id requis.' }, { status: 400 });
  }

  const existant = await db.guideAide.findUnique({ where: { id } });
  if (!existant) {
    return NextResponse.json({ erreur: 'Guide introuvable.' }, { status: 404 });
  }

  const info = await getUserInfoFromRequest(request);
  await db.guideAide.update({ where: { id }, data: { actif: false } });

  await logAuditOperation({
    entite: 'GuideAide',
    entiteId: id,
    action: 'SUPPRESSION',
    resume: `Guide « ${existant.titre} » retiré de la consultation`,
    modifiePar: info.nom,
    modifieParId: info.id,
    roleUtilisateur: info.role,
    module: 'Aide & Prise en main',
    objet: existant.titre,
    request,
  });

  return NextResponse.json({ ok: true });
}
