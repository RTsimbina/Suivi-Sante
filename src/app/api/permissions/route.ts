/**
 * /api/permissions — Espace unique d'administration des accès (ADMINISTRATEUR).
 * ────────────────────────────────────────────────────────────────────────────
 * GET  ?utilisateurId=… : détail d'un utilisateur interne — niveaux effectifs
 *                         (héritage du rôle + surcharges), surcharges brutes
 *                         et plafonds Edge (pour l'éditeur honnête).
 * GET  (sans paramètre) : liste des utilisateurs internes (hors portails).
 * PUT  { utilisateurId, permissions: { vue: niveau | null } } :
 *      pose / retire les surcharges ; `null` = retour à l'héritage du rôle.
 *      Chaque écriture est journalisée dans le Journal de Bord (règle 6) et
 *      invalide le cache de décision (révocation immédiate — règle 7).
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAuth } from '@/lib/authorize';
import { db } from '@/lib/db';
import { getUserInfoFromRequest } from '@/lib/audit-log';
import {
  MODULES_PERMISSIONNABLES,
  NIVEAUX_PERMISSION,
  ORDRE_NIVEAU,
  plafondRole,
  type NiveauPermission,
} from '@/lib/modules-permissionnables';
import { niveauxEffectifs, sauvegarderPermissions } from '@/lib/permissions-utilisateur';

const ROLES_EXTERNES = ['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'PRESTATAIRE'];

export async function GET(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  const utilisateurId = new URL(request.url).searchParams.get('utilisateurId');

  if (!utilisateurId) {
    const utilisateurs = await db.utilisateur.findMany({
      where: { role: { notIn: ROLES_EXTERNES } },
      select: { id: true, nom: true, email: true, role: true, actif: true, serviceResponsable: true },
      orderBy: [{ role: 'asc' }, { nom: 'asc' }],
    });
    return NextResponse.json({ utilisateurs });
  }

  const utilisateur = await db.utilisateur.findUnique({
    where: { id: utilisateurId },
    select: { id: true, nom: true, email: true, role: true, actif: true, serviceResponsable: true },
  });
  if (!utilisateur) {
    return NextResponse.json({ erreur: 'Utilisateur introuvable.' }, { status: 404 });
  }
  if (ROLES_EXTERNES.includes(utilisateur.role)) {
    return NextResponse.json(
      { erreur: 'Les comptes de portail (externes) sont hors matrice : leur périmètre est régi par l\u2019isolation serveur.' },
      { status: 400 },
    );
  }

  const [effectifs, surcharges] = await Promise.all([
    niveauxEffectifs(utilisateur.role, utilisateur.id),
    db.permissionUtilisateur.findMany({
      where: { utilisateurId },
      select: { vue: true, niveau: true, accordeParId: true, updatedAt: true },
      orderBy: { vue: 'asc' },
    }),
  ]);

  const plafonds: Record<string, NiveauPermission> = {};
  for (const m of MODULES_PERMISSIONNABLES) plafonds[m.key] = plafondRole(utilisateur.role, m.key);

  return NextResponse.json({ utilisateur, effectifs, surcharges, plafonds });
}

export async function PUT(request: NextRequest) {
  const denied = await checkAuth(request);
  if (denied) return denied;

  let corps: { utilisateurId?: string; permissions?: Record<string, string | null> };
  try {
    corps = await request.json();
  } catch {
    return NextResponse.json({ erreur: 'Corps de requête invalide.' }, { status: 400 });
  }

  const utilisateurId = corps.utilisateurId;
  const permissions = corps.permissions;
  if (!utilisateurId || typeof permissions !== 'object' || permissions === null) {
    return NextResponse.json(
      { erreur: 'Champs requis : utilisateurId, permissions ({ vue: niveau | null }).' },
      { status: 400 },
    );
  }

  const cible = await db.utilisateur.findUnique({
    where: { id: utilisateurId },
    select: { id: true, nom: true, email: true, role: true },
  });
  if (!cible) return NextResponse.json({ erreur: 'Utilisateur introuvable.' }, { status: 404 });
  if (ROLES_EXTERNES.includes(cible.role)) {
    return NextResponse.json({ erreur: 'Comptes de portail hors matrice.' }, { status: 400 });
  }

  // Garde anti-auto-verrouillage : l'administrateur ne modifie pas ses propres
  // accès depuis la matrice (il garderait sinon une session aux droits réduits).
  const administrateur = await getUserInfoFromRequest(request);
  if (administrateur.id === utilisateurId) {
    return NextResponse.json(
      { erreur: 'Un administrateur ne peut pas modifier ses propres accès depuis la matrice.' },
      { status: 400 },
    );
  }

  // Validation : clés de modules connues, niveaux du référentiel, plafond Edge.
  const propres: Record<string, NiveauPermission | null> = {};
  for (const [vue, niveau] of Object.entries(permissions)) {
    if (!MODULES_PERMISSIONNABLES.some(m => m.key === vue)) {
      return NextResponse.json({ erreur: `Module inconnu : ${vue}` }, { status: 400 });
    }
    if (niveau !== null && !NIVEAUX_PERMISSION.includes(niveau as NiveauPermission)) {
      return NextResponse.json({ erreur: `Niveau invalide pour ${vue} : ${niveau}` }, { status: 400 });
    }
    if (niveau !== null) {
      const plafond = plafondRole(cible.role, vue);
      if (ORDRE_NIVEAU[niveau as NiveauPermission] > ORDRE_NIVEAU[plafond]) {
        return NextResponse.json(
          {
            erreur: `Niveau « ${niveau} » refusé pour « ${vue} » : il dépasse le périmètre du rôle ${cible.role} appliqué par le pare-feu (plafond : ${plafond}).`,
          },
          { status: 400 },
        );
      }
    }
    propres[vue] = niveau as NiveauPermission | null;
  }

  const resultat = await sauvegarderPermissions(
    utilisateurId,
    cible.role,
    propres,
    {
      id: administrateur.id,
      nom: administrateur.nom,
      role: administrateur.role ?? 'ADMINISTRATEUR',
    },
    request,
  );

  return NextResponse.json({ ok: true, effectifs: resultat.effectifs });
}
