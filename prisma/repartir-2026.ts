import 'dotenv/config';
/**
 * repartir-2026.ts — Répartition annuelle des dossiers de démonstration.
 * ────────────────────────────────────────────────────────────────────────────
 * Demande : « la mise à jour des données doit aller de janvier 2026 à
 * décembre 2026 ». Le semoir initial (prisma/seed.ts) ne couvrait que le
 * 02/01/2026 → 24/06/2026 : le second semestre était vide.
 *
 * Ce script :
 *   1. répartit TOUS les dossiers sur les 12 mois de l'année cible
 *      (ANNEE=YYYY, défaut 2026) — répartition déterministe : tri par numéro,
 *      mois = index % 12, jour = 1..28 (hachage), midi UTC ;
 *   2. DÉCALE les dates dérivées du même delta que dateReception (shift
 *      uniforme = chaîne de cohérence préservée) : dateSoins,
 *      dateTraitementTechnique, dateReceptionDecompte, datePaiement,
 *      dateRapprochement et les dates de l'historique JSON ;
 *   3. décale de même les étapes du circuit applicatif (source CIRCUIT) et
 *      leurs suspensions — puis purge + re-sème les étapes de démonstration
 *      (source MIGRATION) via semerEtapesKpi, qui recalcule tout depuis les
 *      NOUVELLES dates de réception (KPI par service et par collaborateur
 *      exacts sur l'année) ;
 *   4. ÉPINGLE les dossiers d'exemple de la spécification
 *      (DOS-2026-912* : TP-2026-901/902, RD-2026-001/002) — jamais déplacés.
 *
 * IDEMPOTENT : la répartition étant déterministe, une seconde exécution
 * produit delta=0 partout (aucune modification) et re-sème les étapes à
 * l'identique.
 *
 * Garde : refuse une base de production (scripts/garde-base.mjs) et exige
 * l'acquittement explicite : REPARTIR=OUI npx tsx prisma/repartir-2026.ts
 */
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { verifierCibleNonProduction } from '../scripts/garde-base.mjs';
import {
  semerEtapesKpi, hashGraine,
  type Rotation, type GestionnaireDemo,
} from './lib-seed-demo';
import { type ServiceDemo } from '../src/lib/comptes-demo';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const ANNEE_RE = /^\d{4}$/;
const annee = ANNEE_RE.test((process.env.ANNEE ?? '').trim()) ? Number(process.env.ANNEE) : 2026;
const debutAnnee = new Date(Date.UTC(annee, 0, 1));
const finAnnee = new Date(Date.UTC(annee + 1, 0, 1));
const PREFIXE_EPINGLE = 'DOS-2026-912'; // exemples de la spécification TP/RD

/** Date déterministe dans le mois cible (1..28, midi UTC — évite les hiatus de fuseau). */
function dateDansMois(mois: number, graine: string): Date {
  const jour = 1 + ((hashGraine(graine) >>> 0) % 28);
  return new Date(Date.UTC(annee, mois - 1, jour, 12, 0, 0));
}

/** Décale les dates d'une entrée d'historique JSON du même delta (tolérant). */
function decalerHistorique(historique: string, deltaMs: number): string {
  if (deltaMs === 0) return historique;
  try {
    const entries: unknown = JSON.parse(historique);
    if (!Array.isArray(entries)) return historique;
    return JSON.stringify(entries.map((e) => {
      const date = (e as { date?: string }).date;
      if (!date) return e;
      const t = new Date(date).getTime();
      return Number.isNaN(t) ? e : { ...(e as object), date: new Date(t + deltaMs).toISOString() };
    }));
  } catch {
    return historique;
  }
}

// ─── Vérifications intégrées ──────────────────────────────────────────────────
const checks: [string, boolean][] = [];
function chk(libelle: string, ok: boolean): void {
  checks.push([libelle, ok]);
  console.log(`  ${ok ? '✅' : '❌'} ${libelle}`);
}

async function repartitionParMois(): Promise<Map<number, number>> {
  const dossiers = await db.dossier.findMany({ select: { dateReception: true } });
  const parMois = new Map<number, number>();
  for (const d of dossiers) {
    if (d.dateReception < debutAnnee || d.dateReception >= finAnnee) continue;
    const mois = d.dateReception.getUTCMonth() + 1;
    parMois.set(mois, (parMois.get(mois) ?? 0) + 1);
  }
  return parMois;
}

function afficherRepartition(titre: string, parMois: Map<number, number>): void {
  console.log(`\n${titre}`);
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  for (let m = 1; m <= 12; m++) {
    const n = parMois.get(m) ?? 0;
    const barre = '█'.repeat(Math.min(n, 30));
    console.log(`  ${MOIS[m - 1]} ${String(annee).slice(2)} : ${String(n).padStart(3)} ${barre}`);
  }
}

async function verifier(epinglesInitiales: Map<string, Date>): Promise<void> {
  const dossiers = await db.dossier.findMany({
    select: {
      numeroDossier: true, dateReception: true, dateSoins: true,
      dateTraitementTechnique: true, dateReceptionDecompte: true, datePaiement: true,
    },
  });

  // Couverture : chaque mois de l'année cible porte au moins un dossier.
  const parMois = new Map<number, number>();
  let horsAnnee = 0;
  for (const d of dossiers) {
    if (d.dateReception < debutAnnee || d.dateReception >= finAnnee) { horsAnnee++; continue; }
    const mois = d.dateReception.getUTCMonth() + 1;
    parMois.set(mois, (parMois.get(mois) ?? 0) + 1);
  }
  const moisVides = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => (parMois.get(m) ?? 0) === 0);
  chk(`couverture ${annee} : 12/12 mois peuplés (${moisVides.length} vide(s)${moisVides.length ? ' : ' + moisVides.join(', ') : ''})`, moisVides.length === 0);
  chk(`dossiers hors année ${annee} : ${horsAnnee}`, horsAnnee === 0);

  // Chaîne de cohérence des dates dérivées (shift uniforme — ordre préservé).
  const chaines = dossiers.filter((d) =>
    (d.dateSoins && d.dateSoins > d.dateReception)
    || (d.dateTraitementTechnique && d.dateTraitementTechnique < d.dateReception)
    || (d.dateTraitementTechnique && d.dateReceptionDecompte && d.dateReceptionDecompte < d.dateTraitementTechnique)
    || (d.dateReceptionDecompte && d.datePaiement && d.datePaiement < d.dateReceptionDecompte),
  );
  chk(`chaînes de dates cohérentes (soins ≤ réception ≤ technique ≤ décompte ≤ paiement) — ${chaines.length} anomalie(s)`, chaines.length === 0);

  // Épinglés : les exemples de la spécification gardent leur date d'origine.
  const epingles = dossiers.filter((d) => d.numeroDossier.startsWith(PREFIXE_EPINGLE));
  const bouges = epingles.filter((d) => epinglesInitiales.get(d.numeroDossier)?.getTime() !== d.dateReception.getTime());
  chk(`exemples de la spécification épinglés (${epingles.length} présent(s), ${bouges.length} déplacé(s))`, bouges.length === 0);

  // Numéros uniques : un numéro TP ou de demande ne peut être porté que par
  // un seul dossier (contrôle SQL direct, léger même sur un gros volume).
  for (const [colonne, modele] of [['numeroTP', 'TP'], ['numeroDemande', 'RD']] as const) {
    const doublons = await db.$queryRaw<{ n: bigint }[]>(
      // colonne provient de la constante ci-dessus (jamais d'entrée utilisateur).
      Prisma.sql`SELECT COUNT(*) AS n FROM (SELECT ${Prisma.raw(`"${colonne}"`)} FROM "Dossier" WHERE ${Prisma.raw(`"${colonne}"`)} IS NOT NULL GROUP BY ${Prisma.raw(`"${colonne}"`)} HAVING COUNT(*) > 1) t`
    );
    const nb = doublons[0]?.n ?? BigInt(0);
    chk(`numéros ${modele} uniques (${nb} doublon(s))`, nb === BigInt(0));
  }
}

// ─── Programme principal ──────────────────────────────────────────────────────

async function main(): Promise<void> {
  verifierCibleNonProduction({
    uri: process.env.DATABASE_URL,
    uriProduction: process.env.DATABASE_URL_PRODUCTION,
  });
  if (process.env.REPARTIR !== 'OUI') {
    console.error('❌ Sécurité : ce script MODIFIE les données de la base courante.');
    console.error('   Confirmez avec : REPARTIR=OUI npx tsx prisma/repartir-2026.ts');
    process.exit(1);
  }
  console.log(`📆 RÉPARTITION ANNUELLE DES DOSSIERS — année cible : ${annee}\n`);

  const avant = await repartitionParMois();
  afficherRepartition(`📊 Répartition AVANT (mois vides : ${Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !avant.get(m)).join(', ') || 'aucun'})`, avant);

  // ─── 1. Répartition des dossiers + shift des dates dérivées ────────────────
  const dossiers = await db.dossier.findMany({
    select: {
      id: true, numeroDossier: true, dateReception: true, dateSoins: true,
      dateTraitementTechnique: true, dateReceptionDecompte: true,
      datePaiement: true, dateRapprochement: true, historique: true,
    },
    orderBy: { numeroDossier: 'asc' },
  });
  const epinglesInitiales = new Map<string, Date>(
    dossiers.filter((d) => d.numeroDossier.startsWith(PREFIXE_EPINGLE)).map((d) => [d.numeroDossier, d.dateReception]),
  );

  const aRepartir = dossiers.filter((d) => !d.numeroDossier.startsWith(PREFIXE_EPINGLE));
  console.log(`\n🗂️  ${dossiers.length} dossier(s) : ${epinglesInitiales.size} épinglé(s) (${PREFIXE_EPINGLE}*), ${aRepartir.length} à répartir sur 12 mois`);

  const deltas = new Map<string, number>(); // dossierId → delta ms (dates dérivées + étapes)
  let modifies = 0;
  for (const [i, d] of aRepartir.entries()) {
    const mois = (i % 12) + 1; // répartition déterministe round-robin → couverture garantie
    const cible = dateDansMois(mois, d.numeroDossier + '-jour');
    const deltaMs = cible.getTime() - d.dateReception.getTime();
    if (deltaMs === 0) continue;

    const data: Record<string, unknown> = { dateReception: cible };
    const decaler = (v: Date | null): Date | null => (v ? new Date(v.getTime() + deltaMs) : null);
    if (d.dateSoins) data.dateSoins = decaler(d.dateSoins);
    if (d.dateTraitementTechnique) data.dateTraitementTechnique = decaler(d.dateTraitementTechnique);
    if (d.dateReceptionDecompte) data.dateReceptionDecompte = decaler(d.dateReceptionDecompte);
    if (d.datePaiement) data.datePaiement = decaler(d.datePaiement);
    if (d.dateRapprochement) data.dateRapprochement = decaler(d.dateRapprochement);
    data.historique = decalerHistorique(d.historique, deltaMs);

    await db.dossier.update({ where: { id: d.id }, data });
    deltas.set(d.id, deltaMs);
    modifies++;
  }
  console.log(`  ✅ ${modifies} dossier(s) re-daté(s) (décalage uniforme des dates dérivées + historique)`);

  // ─── 2. Étapes du circuit applicatif : décalées du même delta ──────────────
  if (deltas.size > 0) {
    const etapes = await db.etapeTraitement.findMany({
      where: { dossierId: { in: [...deltas.keys()] }, source: 'CIRCUIT' },
      select: { id: true, dossierId: true, dateAffectation: true, dateDebut: true, dateFin: true },
    });
    let etapesDecalees = 0;
    for (const e of etapes) {
      const delta = deltas.get(e.dossierId);
      if (!delta) continue;
      await db.etapeTraitement.update({
        where: { id: e.id },
        data: {
          dateAffectation: new Date(e.dateAffectation.getTime() + delta),
          dateDebut: e.dateDebut ? new Date(e.dateDebut.getTime() + delta) : null,
          dateFin: e.dateFin ? new Date(e.dateFin.getTime() + delta) : null,
        },
      });
      etapesDecalees++;
    }
    const suspensions = await db.etapeSuspension.findMany({
      where: { etape: { dossierId: { in: [...deltas.keys()] }, source: 'CIRCUIT' } },
      select: { id: true, etape: { select: { dossierId: true } }, suspenduA: true, reprisA: true },
    });
    let suspensionsDecalees = 0;
    for (const s of suspensions) {
      const delta = deltas.get(s.etape.dossierId);
      if (!delta) continue;
      await db.etapeSuspension.update({
        where: { id: s.id },
        data: {
          suspenduA: new Date(s.suspenduA.getTime() + delta),
          reprisA: s.reprisA ? new Date(s.reprisA.getTime() + delta) : null,
        },
      });
      suspensionsDecalees++;
    }
    console.log(`  ✅ étapes CIRCUIT décalées : ${etapesDecalees}/${etapes.length}, suspensions : ${suspensionsDecalees}/${suspensions.length}`);
  }

  // ─── 3. Étapes de démonstration : purge MIGRATION + re-seed (nouvelles dates) ─
  const purgesSuspensions = await db.etapeSuspension.deleteMany({ where: { etape: { source: 'MIGRATION' } } });
  const purges = await db.etapeTraitement.deleteMany({ where: { source: 'MIGRATION' } });

  // Rotation des collaborateurs démo : rôle du compte = service KPI
  // (CONTROLE_MEDICAL → rôle SANTE, cf. ROLE_PAR_SERVICE).
  const users = await db.utilisateur.findMany({
    where: { role: { in: ['ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'] } },
    select: { id: true, role: true },
  });
  const rotation: Rotation = {
    ACCUEIL: users.filter((u) => u.role === 'ACCUEIL').map((u) => u.id),
    TECHNIQUE: users.filter((u) => u.role === 'TECHNIQUE').map((u) => u.id),
    COMPTABILITE: users.filter((u) => u.role === 'COMPTABILITE').map((u) => u.id),
    CONTROLE_MEDICAL: users.filter((u) => u.role === 'SANTE').map((u) => u.id),
  };
  const gestionnaires = {} as Record<ServiceDemo, GestionnaireDemo>;
  for (const service of ['ACCUEIL', 'TECHNIQUE', 'CONTROLE_MEDICAL', 'COMPTABILITE'] as const) {
    const g = await db.gestionnaire.findFirst({
      where: { service },
      orderBy: { createdAt: 'asc' },
      select: { id: true, nom: true },
    });
    if (g) gestionnaires[service] = g;
  }
  const semis = await semerEtapesKpi(db, rotation, gestionnaires);
  console.log(`  ✅ étapes MIGRATION : ${purges.count + purgesSuspensions.count} purgée(s), ${semis.creees} re-semée(s) aux nouvelles dates`);

  // ─── 4. Rapport final ──────────────────────────────────────────────────────
  const apres = await repartitionParMois();
  afficherRepartition('📊 Répartition APRÈS', apres);

  console.log('\n🔍 VÉRIFICATIONS INTÉGRÉES');
  await verifier(epinglesInitiales);

  const echecs = checks.filter(([, ok]) => !ok);
  if (echecs.length) {
    throw new Error(`${echecs.length} vérification(s) en échec : ${echecs.map(([l]) => l).join(' | ')}`);
  }
  console.log(`\n🎉 DONNÉES RÉPARTIES DE JANVIER À DÉCEMBRE ${annee} (script idempotent — ré-exécutable sans effet de bord)`);
}

main()
  .catch((e) => {
    console.error('\n❌ ÉCHEC :', e);
    process.exitCode = 1;
  })
  .finally(async () => { await db.$disconnect(); });
