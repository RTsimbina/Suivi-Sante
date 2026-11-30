import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { parseJsonBody } from "@/lib/validation/parse";
import { APPEL_FONDS_STATUT_VALEURS, transitionAppelFondsAutorisee } from '@/lib/statuts';
import { logAuditOperation, getUserInfoFromRequest } from '@/lib/audit-log';
import { appelFondsUpdateSchema } from "@/lib/validation";
import { egaux, versDecimal, superieurA, formaterAr, Decimal } from "@/lib/money";
import { sommeAppelsConsommes, synchroniserBudgetContrat, appelConsommant } from "@/lib/budget-contrats";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Erreurs sentinelles (levées dans la transaction, converties en réponses)
  class AppelIntrouvable extends Error {}
  class TransitionInterdite extends Error {}
  class DepassementBudget extends Error {
    constructor(public details: Record<string, unknown>) { super('Dépassement du budget annuel'); }
  }

  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { id } = await params;

    // ─── Validation Zod centralisée (statut enum, montant ≥ 0, dates) ──────
    const parsed = await parseJsonBody(request, appelFondsUpdateSchema);
    if (!parsed.success) return parsed.response;
    const { statut, datePaiement, reference, montant } = parsed.data;

    // FIX audit P2 : lecture verrouillée + écritures dans UNE SEULE
    // transaction. Avant : (1) montant lu hors transaction → deux PATCH
    // simultanés calculaient le même diff et l'appliquaient deux fois
    // (double incrément du budgetUtilise) ; (2) contrat.update puis
    // appel.update séparés → un échec intermédiaire désynchronisait le
    // budget du contrat.
    // État avant modification + données appliquées, capturés pour l'audit
    let existingAvant: Record<string, unknown> = {};
    let updateDataApplique: Record<string, unknown> = {};

    const appel = await db.$transaction(async (tx) => {
      // Verrou de ligne : sérialise les PATCH concurrents sur LE MÊME appel
      await tx.$queryRaw`SELECT "id" FROM "AppelDeFonds" WHERE "id" = ${id} FOR UPDATE`;

      // Re-lecture APRÈS acquisition du verrou (snapshot frais, READ COMMITTED)
      const existing = await tx.appelDeFonds.findUnique({
        where: { id },
        include: { contrat: true },
      });
      if (!existing) throw new AppelIntrouvable();
      existingAvant = existing as unknown as Record<string, unknown>;

      const updateData: Record<string, unknown> = {};

      // Le schéma Zod garantit statut ∈ [EN_ATTENTE, REGLE, ANNULE]
      // + règles de changement de statut centralisées (statuts.ts).
      // La matrice n'est appliquée que si le statut actuel est connu (les
      // lignes historiques avec un statut absent/atypique restent modifiables).
      if (statut !== undefined && statut !== existing.statut) {
        const statutActuelConnu = APPEL_FONDS_STATUT_VALEURS.includes(existing.statut);
        if (statutActuelConnu && !transitionAppelFondsAutorisee(existing.statut, statut)) {
          throw new TransitionInterdite(`Transition non autorisée de "${existing.statut}" vers "${statut}"`);
        }
        updateData.statut = statut;
      }

      if (datePaiement !== undefined && datePaiement !== null) updateData.datePaiement = datePaiement;
      if (reference) updateData.reference = reference;

      // ─── BIZ-6 : cohérence budgétaire (source de vérité unique, P2) ──────
      // Plus aucun incrément/diff local : le plafond est contrôlé sur la
      // consommation future RECALCULÉE depuis AppelDeFonds (somme des appels
      // non annulés hors celui-ci + sa contribution finale), puis le champ
      // cache est réécrit depuis la vérité. Annulation, réactivation et
      // ajustement de montant passent tous par le même chemin — les anciennes
      // branches décrément/incrément/diff (sources de doubles applications
      // en concurrence) sont supprimées.
      const statutFinal = (updateData.statut ?? existing.statut) as string;
      const seraAnnule = statutFinal === 'ANNULE';
      const montantChange = montant !== undefined && !egaux(existing.montant, montant);
      // Contrôle requis dès que l'appel reste ou devient CONSOMMANT et que
      // sa consommation peut changer (transition de statut ou ajustement) :
      // réactivation ANNULE → consommant incluse.
      const statutChange = updateData.statut !== undefined;
      const plafondAControler = !seraAnnule && (statutChange || montantChange);

      if (plafondAControler) {
        // Verrou sur la ligne du contrat : sérialise les PATCH concurrents
        // sur les appels du MÊME contrat.
        await tx.$queryRaw`SELECT "id" FROM "Contrat" WHERE "id" = ${existing.contratId} FOR UPDATE`;
        const contrat = await tx.contrat.findUnique({ where: { id: existing.contratId } });
        const budgetAnnuel = versDecimal(contrat?.budgetAnnuel) ?? new Decimal(0);
        // Consommation des AUTRES appels consommants (hors celui-ci)
        const utiliseAutres = await sommeAppelsConsommes(tx, existing.contratId, id);
        const consommationAvant = utiliseAutres.plus(
          versDecimal(appelConsommant(existing.statut) ? existing.montant : 0) ?? new Decimal(0),
        );
        // Contribution finale de CET appel (0 si annulé)
        const contributionFinale = seraAnnule
          ? new Decimal(0)
          : (montantChange
              ? (versDecimal(montant as number) ?? new Decimal(0))
              : (versDecimal(existing.montant) ?? new Decimal(0)));
        const budgetApres = utiliseAutres.plus(contributionFinale);
        // Une annulation ne fait que libérer : contrôle uniquement si l'appel
        // reste ou devient consommant.
        if (!seraAnnule && superieurA(budgetApres, budgetAnnuel)) {
          throw new DepassementBudget({
            budgetAnnuel: formaterAr(budgetAnnuel),
            budgetUtilise: formaterAr(consommationAvant),
            montantDemande: formaterAr(contributionFinale),
          });
        }
      }

      // Champ montant : appliqué dès qu'il change (y compris sur un appel
      // annulé — le budget, lui, n'est touché que si l'appel est consommant).
      if (montantChange) {
        updateData.montant = montant;
      }

      updateDataApplique = updateData;

      const appelModifie = await tx.appelDeFonds.update({
        where: { id },
        data: updateData,
        include: { contrat: { include: { societe: true } } },
      });

      // P2 : le champ cache Contrat.budgetUtilise est réécrit DEPUIS LA
      // VÉRITÉ (agrégat incluant l'appel modifié) — même transaction : il ne
      // peut plus diverger, quel que soit l'enchaînement d'opérations.
      await synchroniserBudgetContrat(tx, existing.contratId);

      return appelModifie;
    });

    // ─── Audit champ par champ (1 operationId pour l'opération) ────────────
    const { nom: auditNom, id: auditId } = await getUserInfoFromRequest(request);
    await logAuditOperation({
      entite: 'AppelDeFonds', entiteId: id, action: 'MODIFICATION',
      modifiePar: auditNom, modifieParId: auditId,
      objet: `Appel de fonds — ${appel.contrat?.reference ?? ''}`,
      societeId: appel.contrat?.societeId ?? undefined,
      ancien: existingAvant,
      nouveau: updateDataApplique,
      request,
    });

    return NextResponse.json(appel);
  } catch (error) {
    if (error instanceof TransitionInterdite) {
      return NextResponse.json({ erreur: error.message }, { status: 400 });
    }
    if (error instanceof DepassementBudget) {
      return NextResponse.json(
        { erreur: "Budget annuel insuffisant : l'opération dépasserait le solde disponible du contrat.", ...error.details },
        { status: 422 }
      );
    }
    if (error instanceof AppelIntrouvable) {
      return NextResponse.json({ erreur: "Appel de fonds introuvable" }, { status: 404 });
    }
    console.error("Error updating appel de fonds:", error);
    return NextResponse.json({ erreur: "Erreur lors de la mise à jour" }, { status: 500 });
  }
}
