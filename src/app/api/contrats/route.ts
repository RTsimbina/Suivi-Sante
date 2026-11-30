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
import { contratCreateSchema } from '@/lib/validation';
import { plageDepuisParams, filtreDateChamp } from '@/lib/periodes';
import { calculerBudgetContrat } from '@/lib/budget-contrats';
import { enNombre } from '@/lib/money';

// ─── GET : Liste des contrats ──────────────────────────────────────────────

export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    // ─── Isolation des données (RLS applicatif, voir data-isolation.ts) ────
    // Rôles externes : uniquement les contrats de LEUR société (JWT).
    const perimetre = perimetreDepuisHeaders(request.headers);
    const isolationError = refuserHorsPerimetre(perimetre);
    if (isolationError) return isolationError;

    // Filtre de période réutilisable (date de référence : Contrat.dateDebut — mise en place)
    const plage = plageDepuisParams(request.nextUrl.searchParams);

    const contrats = await db.contrat.findMany({
      where: avecPerimetreSociete(filtreDateChamp('dateDebut', plage), perimetre),
      include: {
        societe: { select: { id: true, nom: true } },
        appelsDeFonds: { select: { montant: true, statut: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const enriched = contrats.map((c) => {
      // P2 « source de vérité unique » : le même calcul partagé que les
      // écritures et le courriel mensuel (budget-contrats.ts) — appels non
      // annulés seulement, solde négatif visible en cas de dépassement.
      const calc = calculerBudgetContrat(c.budgetAnnuel, c.appelsDeFonds);
      return {
        id: c.id,
        societeId: c.societeId,
        societe: c.societe,
        reference: c.reference,
        // Sérialisation en nombres conservée (la bascule en chaîne est prévue
        // avec la refonte de la couche de données client, chapitre 12.2).
        budgetAnnuel: enNombre(calc.budget) ?? 0,
        budgetUtilise: enNombre(calc.utilise) ?? 0,
        soldeDisponible: enNombre(calc.solde) ?? 0,
        tauxUtilisation: calc.taux,
        dateDebut: c.dateDebut.toISOString(),
        dateFin: c.dateFin.toISOString(),
        statut: c.statut,
        _count: { appelsDeFonds: c.appelsDeFonds.length },
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    });

    return NextResponse.json(enriched);
  } catch {
    return NextResponse.json({ error: 'Erreur' }, { status: 500 });
  }
}

// ─── POST : Créer un contrat ──────────────────────────────────────────────

export async function POST(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    // ─── Validation Zod centralisée (montant positif, dates, enum statut) ──
    const parsed = await parseJsonBody(request, contratCreateSchema);
    if (!parsed.success) return parsed.response;
    const { societeId, reference, budgetAnnuel, dateDebut, dateFin, statut } = parsed.data;

    // Vérifier la société
    const societe = await db.societe.findUnique({ where: { id: societeId } });
    if (!societe) {
      return NextResponse.json({ erreur: 'Société introuvable.' }, { status: 404 });
    }

    const contrat = await db.contrat.create({
      data: {
        societeId,
        reference,
        budgetAnnuel,
        dateDebut,
        dateFin,
        statut,
      },
      include: {
        societe: { select: { id: true, nom: true } },
        _count: { select: { appelsDeFonds: true } },
      },
    });

    // ─── Audit : création de contrat (operationId) ─────────────────────────
    const { nom: auditNom, id: auditId } = await getUserInfoFromRequest(request);
    await logAuditOperation({
      entite: 'Contrat', entiteId: contrat.id, action: 'CREATION',
      modifiePar: auditNom, modifieParId: auditId,
      objet: contrat.reference, societeId,
      resume: `Budget annuel : ${contrat.budgetAnnuel} Ar`,
      request,
    });

    return NextResponse.json(contrat, { status: 201 });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return NextResponse.json({ erreur: 'Un contrat avec cette référence existe déjà.' }, { status: 409 });
    }
    return NextResponse.json({ erreur: 'Erreur lors de la création du contrat.' }, { status: 500 });
  }
}