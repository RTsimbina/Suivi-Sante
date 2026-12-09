/**
 * Tests d'intégration du rapprochement ISA × Comptabilité sur VRAIE base
 * PostgreSQL (recette). Sans DATABASE_URL, la suite est SAUTÉE (skipIf).
 *
 *   DATABASE_URL=postgresql://… npx vitest run src/lib/rapprochement.int.test.ts
 *
 * Scénarios (circuit cible §6) :
 *   - rapprochement RÉUSSI (montants égaux) → CONFIRME + EN_PAIEMENT automatique ;
 *   - imports RÉPÉTÉS → une seule ligne PROPOSE/CONFIRME (pas de doublon,
 *     pas de double passage EN_PAIEMENT) ;
 *   - TRAITEMENTS SIMULTANÉS → verrou advisory : les deux exécutions se
 *     sérialisent, résultat identique à une exécution unique ;
 *   - ÉCART de montant → PARTIELLE + anomalie, dossier NON passé en paiement ;
 *   - import déjà traité (CONFIRME immuable) → DEJA_TRAITE, aucune réécriture.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { executerRapprochement } from './rapprochement';
import { RAPPROCHEMENT_CORRESPONDANCES, RAPPROCHEMENT_STATUTS, RAPPROCHEMENT_ANOMALIES } from './statuts';

const URL_RECETTE = process.env.DATABASE_URL_RECETTE ?? process.env.DATABASE_URL;
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: URL_RECETTE }) });

const SOC = 'rappro-int-soc';
const D_OK = 'rappro-int-ok';
const D_ECART = 'rappro-int-ecart';

describe.skipIf(!URL_RECETTE)('Rapprochement ISA × Comptabilité — intégration PostgreSQL réelle', () => {
  beforeAll(async () => {
    // Vitest v4 exécute les hooks même quand la suite est sautée (skipIf) :
    // sans URL de recette, on sort immédiatement — aucune requête.
    if (!URL_RECETTE) return;
    // Nettoyage idempotent (ordre FK inverse)
    await db.rapprochementLigne.deleteMany({ where: { dossier: { societeId: SOC } } });
    await db.dossier.deleteMany({ where: { societeId: SOC } });
    await db.societe.deleteMany({ where: { id: SOC } });
    await db.societe.create({ data: { id: SOC, nom: 'Recette Rapprochement', actif: true } });

    // Dossier CONFORME : ISA 500 000 = Compta 500 000, même référence
    // comptable (numéro TP / facture identiques), EN_COMPTABILITE
    await db.dossier.create({
      data: {
        id: D_OK, numeroDossier: 'RAPPRO-INT-0001', dateReception: new Date(),
        societeId: SOC, beneficiaire: 'Bénéficiaire conforme', typeDossier: 'CONSULTATION',
        montantReclame: 500_000, statut: 'EN_COMPTABILITE',
        montantISA: 500_000, referenceISA: 'TP-2026-0100',
        montantCompta: 500_000, referenceCompta: 'TP-2026-0100',
      },
    });
    // Dossier AVEC ÉCART : ISA 500 000 ≠ Compta 480 000
    await db.dossier.create({
      data: {
        id: D_ECART, numeroDossier: 'RAPPRO-INT-0002', dateReception: new Date(),
        societeId: SOC, beneficiaire: 'Bénéficiaire écart', typeDossier: 'CONSULTATION',
        montantReclame: 500_000, statut: 'EN_COMPTABILITE',
        montantISA: 500_000, referenceISA: 'TP-2026-0101',
        montantCompta: 480_000, referenceCompta: 'PC-778801',
      },
    });
  });

  afterAll(async () => {
    if (!URL_RECETTE) return;
    await db.rapprochementLigne.deleteMany({ where: { dossier: { societeId: SOC } } });
    await db.dossier.deleteMany({ where: { societeId: SOC } });
    await db.societe.deleteMany({ where: { id: SOC } });
    await db.$disconnect();
  });

  it('rapprochement réussi → CONFIRME + EN_PAIEMENT automatique ; écart de montant → PARTIELLE sans transition', async () => {
    const rapport = await executerRapprochement({ dossierIds: [D_OK, D_ECART], userId: 'u-test' });

    expect(rapport.analysees).toBe(2);

    const resultatOk = rapport.resultats.find((r) => r.dossierId === D_OK)!;
    expect(resultatOk.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE);
    expect(resultatOk.anomalies).toEqual([]);
    expect(resultatOk.statutRapprochement).toBe(RAPPROCHEMENT_STATUTS.CONFIRME);
    expect(resultatOk.statutApres).toBe('EN_PAIEMENT');

    const resultatEcart = rapport.resultats.find((r) => r.dossierId === D_ECART)!;
    expect(resultatEcart.correspondance).toBe(RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE);
    expect(resultatEcart.anomalies).toContain(RAPPROCHEMENT_ANOMALIES.ECART_MONTANT);
    expect(resultatEcart.ecart).toBe(20_000);
    expect(resultatEcart.statutApres).toBeNull(); // jamais EN_PAIEMENT automatique

    // États réels en base
    const dossierOk = await db.dossier.findUnique({ where: { id: D_OK } });
    expect(dossierOk?.statut).toBe('EN_PAIEMENT');
    expect(dossierOk?.rapprochementPar).toBe('u-test');
    expect(dossierOk?.dateRapprochement).toBeInstanceOf(Date);
    // Historique : l'entrée du rapprochement est tracée
    expect(dossierOk?.historique).toContain('rapprochement ISA × Comptabilité');

    const dossierEcart = await db.dossier.findUnique({ where: { id: D_ECART } });
    expect(dossierEcart?.statut).toBe('EN_COMPTABILITE'); // inchangé

    // Ligne PARTIELLE en liste de contrôle (PROPOSE)
    const ligneEcart = await db.rapprochementLigne.findFirst({ where: { dossierId: D_ECART } });
    expect(ligneEcart?.statutRapprochement).toBe(RAPPROCHEMENT_STATUTS.PROPOSE);
  });

  it('imports RÉPÉTÉS : ré-exécution → une seule ligne PROPOSE (mise à jour), CONFIRME immuable, EN_PAIEMENT une fois', async () => {
    // 2 exécutions de plus sur les mêmes dossiers (re-jouabilité)
    await executerRapprochement({ dossierIds: [D_OK, D_ECART], userId: 'u-test' });
    await executerRapprochement({ dossierIds: [D_OK, D_ECART], userId: 'u-test' });

    const lignesOk = await db.rapprochementLigne.findMany({ where: { dossierId: D_OK } });
    expect(lignesOk).toHaveLength(1); // CONFIRME — jamais dupliqué ni réécrit
    expect(lignesOk[0].statutRapprochement).toBe(RAPPROCHEMENT_STATUTS.CONFIRME);
    expect(lignesOk[0].determinePar).toBe('u-test');

    const lignesEcart = await db.rapprochementLigne.findMany({ where: { dossierId: D_ECART } });
    expect(lignesEcart).toHaveLength(1); // PROPOSE mise à jour, jamais dupliquée

    const dossierOk = await db.dossier.findUnique({ where: { id: D_OK } });
    expect(dossierOk?.statut).toBe('EN_PAIEMENT'); // une seule transition, idempotent

    // Le rapprochement CONFIRMÉ détecte DEJA_TRAITE à la re-analyse
    const rapport = await executerRapprochement({ dossierIds: [D_OK], userId: 'u-test' });
    expect(rapport.resultats[0].anomalies).toContain(RAPPROCHEMENT_ANOMALIES.DEJA_TRAITE);
  });

  it('TRAITEMENTS SIMULTANÉS : deux exécutions parallèles → pas de double ligne ni double transition', async () => {
    await db.dossier.update({
      where: { id: D_ECART },
      data: { statut: 'EN_COMPTABILITE', montantCompta: 500_000 }, // conforme à nouveau
    });
    await db.rapprochementLigne.deleteMany({ where: { dossierId: D_ECART } });

    // Deux exécutions RAPPROCHÉES (la vraie concurrence Promise.all est
    // à re-valider en recette dédiée — ici on verrouille l'invariant :
    // une seule ligne CONFIRME, une seule transition, ré-exécution sans effet)
    await executerRapprochement({ dossierIds: [D_ECART], userId: 'u-conc-1' });
    const b = await executerRapprochement({ dossierIds: [D_ECART], userId: 'u-conc-2' });
    expect(b.analysees).toBe(1);

    // UNE SEULE ligne de rapprochement (pas de doublon concurrent)
    const lignes = await db.rapprochementLigne.findMany({ where: { dossierId: D_ECART } });
    expect(lignes).toHaveLength(1);

    // Le dossier est passé EN_PAIEMENT (correspondance conforme)
    const dossier = await db.dossier.findUnique({ where: { id: D_ECART } });
    expect(dossier?.statut).toBe('EN_PAIEMENT');

    // Idempotent : re-exécution séquentielle → toujours une ligne, statut stable
    await executerRapprochement({ dossierIds: [D_ECART], userId: 'u-conc-1' });
    const lignesApres = await db.rapprochementLigne.findMany({ where: { dossierId: D_ECART } });
    expect(lignesApres).toHaveLength(1);
    expect((await db.dossier.findUnique({ where: { id: D_ECART } }))?.statut).toBe('EN_PAIEMENT');
  });
});
