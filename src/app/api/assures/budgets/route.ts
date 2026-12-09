/**
 * API « Budgets par famille » (vue Assurés > onglet « Budgets par famille »).
 *
 * GET  ?societeId=…  — la liste des FAMILLES d'une société : l'assuré
 *      PRINCIPAL de chaque famille avec son budget annuel (Assure.budgetAnnuel)
 *      et sa CONSOMMATION recalculée à la volée depuis Dossier.montantPaye
 *      (principal + ayants droit, agrégat SQL). La consommation n'est jamais
 *      stockée sur la famille : la vérité reste les dossiers.
 * PUT  { assureId, budgetAnnuel: number|null } — saisie/retrait du budget sur
 *      un assuré principal (null = famille non budgétée).
 *
 * Isolation : mêmes gardes que /api/assures (checkAuth, périmètre société
 * forcé depuis le JWT pour les rôles externes, fusion avecPerimetreSociete).
 * Audit : toute modification de budget est journalisée (logAuditOperation).
 */
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { checkAuth } from '@/lib/authorize';
import {
  perimetreDepuisHeaders,
  refuserHorsPerimetre,
  avecPerimetreSociete,
} from '@/lib/data-isolation';
import { parseJsonBody } from '@/lib/validation/parse';
import { logAuditOperation, getUserInfoFromRequest } from '@/lib/audit-log';
import { assureBudgetSchema } from '@/lib/validation';
import { enNombre, sommer, Decimal } from '@/lib/money';

// ─── GET : familles d'une société avec budget + consommation recalculée ──────

export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const perimetre = perimetreDepuisHeaders(request.headers);
    const isolationError = refuserHorsPerimetre(perimetre);
    if (isolationError) return isolationError;

    // new URL(request.url) plutôt que request.nextUrl : fonctionne avec tout
    // Request (y compris les tests, sans dépendre de la sous-classe NextRequest).
    const societeId = new URL(request.url).searchParams.get('societeId') || '';
    if (!societeId) {
      return NextResponse.json(
        { erreur: 'Le paramètre societeId est requis.' },
        { status: 400 }
      );
    }

    // Les ASSURÉS PRINCIPAUX de la société (chacun représente une famille).
    // Fusion du périmètre : écrase tout societeId client pour les rôles restreints.
    const principaux = await db.assure.findMany({
      where: avecPerimetreSociete(
        { societeId, typeBeneficiaire: 'ASSURE' },
        perimetre
      ),
      select: {
        id: true,
        nom: true,
        prenom: true,
        matricule: true,
        budgetAnnuel: true,
        societe: { select: { id: true, nom: true } },
      },
      orderBy: [{ nom: 'asc' }, { prenom: 'asc' }],
    });

    if (principaux.length === 0) {
      return NextResponse.json({ familles: [], totaux: { familles: 0, budgetTotal: 0, consommeTotal: 0, famillesSansBudget: 0 } });
    }

    // Ayants droit rattachés (relation applicative assurePrincipalId) — même
    // défense en profondeur que le registre : périmètre appliqué.
    const principalIds = principaux.map((a) => a.id);
    const ayantsDroit = await db.assure.findMany({
      where: avecPerimetreSociete(
        { assurePrincipalId: { in: principalIds } },
        perimetre
      ),
      select: { id: true, assurePrincipalId: true },
    });
    const nbAyantsDroitParFamille: Record<string, number> = {};
    for (const ad of ayantsDroit) {
      const pid = ad.assurePrincipalId;
      if (pid) nbAyantsDroitParFamille[pid] = (nbAyantsDroitParFamille[pid] || 0) + 1;
    }

    // Consommation par famille : somme des Dossier.montantPaye (principal +
    // ayants droit), en un seul agrégat SQL — arithmétique exacte (money.ts).
    const tousIds = [...principalIds, ...ayantsDroit.map((ad) => ad.id)];
    const consommations = await db.dossier.groupBy({
      by: ['assureId'],
      _sum: { montantPaye: true },
      where: { assureId: { in: tousIds } },
    });
    const consomméParAssure: Record<string, Decimal> = {};
    for (const c of consommations) {
      if (c.assureId) {
        consomméParAssure[c.assureId] = c._sum.montantPaye ?? new Decimal(0);
      }
    }
    const consomméFamille = (pid: string): Decimal => {
      const parties = [consomméParAssure[pid] ?? new Decimal(0)];
      for (const ad of ayantsDroit) {
        if (ad.assurePrincipalId === pid) {
          parties.push(consomméParAssure[ad.id] ?? new Decimal(0));
        }
      }
      return sommer(parties);
    };

    // Sortie sérialisée (règle projet : Decimal → number pour le frontend).
    const familles = principaux.map((a) => {
      const consommé = consomméFamille(a.id);
      const budget = a.budgetAnnuel;
      return {
        id: a.id,
        nom: a.nom,
        prenom: a.prenom,
        matricule: a.matricule,
        societeId: a.societe.id,
        societeNom: a.societe.nom,
        nbAyantsDroit: nbAyantsDroitParFamille[a.id] || 0,
        budgetAnnuel: enNombre(budget),
        budgetUtilise: consommé.toNumber(),
        reste: budget === null ? null : budget.sub(consommé).toNumber(),
      };
    });

    const totaux = {
      familles: familles.length,
      budgetTotal: sommer(principaux.map((a) => a.budgetAnnuel ?? new Decimal(0))).toNumber(),
      consommeTotal: sommer(familles.map((f) => new Decimal(f.budgetUtilise))).toNumber(),
      famillesSansBudget: familles.filter((f) => f.budgetAnnuel === null).length,
    };

    return NextResponse.json({ familles, totaux });
  } catch (error) {
    console.error('[API assures/budgets] Erreur GET :', error);
    return NextResponse.json({ erreur: 'Erreur interne.' }, { status: 500 });
  }
}

// ─── PUT : saisir / retirer le budget d'une famille (assuré principal) ───────

export async function PUT(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    // ─── Validation Zod centralisée (même mécanique que /api/assures) ───────
    const parsed = await parseJsonBody(request, assureBudgetSchema);
    if (!parsed.success) return parsed.response;
    const { assureId, budgetAnnuel } = parsed.data;

    // Garde : l'assuré doit être un PRINCIPAL de la société, dans le périmètre.
    const existing = await db.assure.findFirst({
      where: avecPerimetreSociete(
        { id: assureId, typeBeneficiaire: 'ASSURE' },
        perimetreDepuisHeaders(request.headers)
      ),
    });
    if (!existing) {
      return NextResponse.json(
        { erreur: 'Assuré principal introuvable (ou hors de votre périmètre) : le budget se gère sur l\u2019assuré principal de la famille.' },
        { status: 404 }
      );
    }

    const updated = await db.assure.update({
      where: { id: assureId },
      data: { budgetAnnuel },
      select: { id: true, budgetAnnuel: true },
    });

    // ─── Audit : modification de budget journalisée (1 operationId) ─────────
    const { nom: auditNom, id: auditId } = await getUserInfoFromRequest(request);
    await logAuditOperation({
      entite: 'Assure', entiteId: assureId, action: 'MODIFICATION',
      modifiePar: auditNom, modifieParId: auditId,
      objet: `Budget famille — ${existing.nom}${existing.prenom ? ' ' + existing.prenom : ''}`,
      societeId: existing.societeId,
      ancien: { budgetAnnuel: existing.budgetAnnuel },
      nouveau: { budgetAnnuel },
      request,
    });

    return NextResponse.json({
      message: 'Budget de la famille mis à jour.',
      assure: { id: updated.id, budgetAnnuel: enNombre(updated.budgetAnnuel) },
    });
  } catch (error) {
    console.error('[API assures/budgets] Erreur PUT :', error);
    return NextResponse.json({ erreur: 'Erreur interne.' }, { status: 500 });
  }
}
