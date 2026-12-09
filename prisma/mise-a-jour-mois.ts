import 'dotenv/config';
/**
 * mise-a-jour-mois.ts — Mise à jour mensuelle des données de la plateforme.
 * ────────────────────────────────────────────────────────────────────────────
 * Demande : « alignement à la base de données Neon + mise à jour des données
 * au mois de décembre 2026 ».
 *
 * Crée (IDEMPOTENT — ré-exécutable sans doublon) les dossiers d'EXEMPLE de la
 * spécification des formulaires de réception TP/RD, datés du mois cible
 * (MOIS_CIBLE=YYYY-MM, défaut : mois courant) :
 *
 *   TP-2026-001 — Clinique A — FAC-001 150 000 / FAC-002 250 000 /
 *                 FAC-003 100 000 → somme 500 000 Ar (1 TP → 3 factures)
 *   TP-2026-002 — Pharmacie B — FAC-004 80 000 Ar (1 TP → 1 facture)
 *   RD-2026-001 — Jean R. (MAT-001) — 3 pièces — 250 000 Ar
 *   RD-2026-002 — Marie R. (MAT-002) — 2 pièces — 120 000 Ar
 *
 * Les référentiels (société cliente, prestataires, assurés) sont réutilisés
 * s'ils existent, sinon créés — même comportement que les autres semoirs.
 *
 * Vérifications intégrées : somme des factures = montant réclamé (TP), pièces
 * enregistrées = nombre déclaré (RD), numéros TP/demande uniques, dates dans
 * le mois cible. Tout échec met le script (et le run) en échec visiblement.
 *
 * Garde : refuse une base de production (scripts/garde-base.mjs) et exige
 * l'acquittement explicite : MOIS_DEC=OUI npx tsx prisma/mise-a-jour-mois.ts
 */
import { PrismaClient, Prisma } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { verifierCibleNonProduction } from '../scripts/garde-base.mjs';
import { statutFacture } from './lib-seed-demo';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const MOIS_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Mois cible : MOIS_CIBLE=YYYY-MM, défaut = mois courant. */
function moisCible(): { libelle: string; annee: number; mois: number; debut: Date; fin: Date } {
  const brut = (process.env.MOIS_CIBLE ?? '').trim();
  const libelle = MOIS_RE.test(brut) ? brut : new Date().toISOString().slice(0, 7);
  const [annee, mois] = libelle.split('-').map(Number);
  const debut = new Date(Date.UTC(annee, mois - 1, 1));
  const fin = new Date(Date.UTC(annee, mois, 1)); // 1er jour du mois suivant (exclusif)
  return { libelle, annee, mois, debut, fin };
}

const cible = moisCible();
/** Date à midi UTC dans le mois cible (jour borné au mois). */
function dansMois(jour: number): Date {
  const j = Math.min(Math.max(1, jour), 28);
  return new Date(Date.UTC(cible.annee, cible.mois - 1, j, 12, 0, 0));
}

// ─── Les 4 dossiers d'exemple de la spécification TP/RD ──────────────────────
type DossierMois = {
  cle: string;
  numeroDossier: string;
  categorie: 'REGLEMENT_PRESTATAIRE' | 'REMBOURSEMENT_ASSURE';
  beneficiaire: string;
  typeDossier: string;
  jour: number;
  montant: number;
  numeroTP?: string;
  prestataireNormalise?: string;
  prestataireNom?: string;
  prestataireType?: string;
  factures?: { numeroFacture: string; montant: number }[];
  numeroDemande?: string;
  matriculeAssure?: string;
  nomAssure?: string;
  pieces?: number;
};

const DOSSIERS: DossierMois[] = [
  {
    cle: 'TP-2026-001', numeroDossier: 'DOS-2026-912001',
    categorie: 'REGLEMENT_PRESTATAIRE', numeroTP: 'TP-2026-001',
    beneficiaire: 'Clinique A', prestataireNormalise: 'clinique a',
    prestataireNom: 'Clinique A', prestataireType: 'CLINIQUE',
    typeDossier: 'CONSULTATION_SIMPLE', jour: 5, montant: 500000,
    factures: [
      { numeroFacture: 'FAC-001', montant: 150000 },
      { numeroFacture: 'FAC-002', montant: 250000 },
      { numeroFacture: 'FAC-003', montant: 100000 },
    ],
  },
  {
    cle: 'TP-2026-002', numeroDossier: 'DOS-2026-912002',
    categorie: 'REGLEMENT_PRESTATAIRE', numeroTP: 'TP-2026-002',
    beneficiaire: 'Pharmacie B', prestataireNormalise: 'pharmacie b',
    prestataireNom: 'Pharmacie B', prestataireType: 'PHARMACIE',
    typeDossier: 'CONSULTATION_SIMPLE', jour: 8, montant: 80000,
    factures: [{ numeroFacture: 'FAC-004', montant: 80000 }],
  },
  {
    cle: 'RD-2026-001', numeroDossier: 'DOS-2026-912003',
    categorie: 'REMBOURSEMENT_ASSURE', numeroDemande: 'RD-2026-001',
    matriculeAssure: 'MAT-001', nomAssure: 'Jean R.', beneficiaire: 'Jean R.',
    typeDossier: 'CONSULTATION_SIMPLE', jour: 4, montant: 250000, pieces: 3,
  },
  {
    cle: 'RD-2026-002', numeroDossier: 'DOS-2026-912004',
    categorie: 'REMBOURSEMENT_ASSURE', numeroDemande: 'RD-2026-002',
    matriculeAssure: 'MAT-002', nomAssure: 'Marie R.', beneficiaire: 'Marie R.',
    typeDossier: 'CONSULTATION_SIMPLE', jour: 7, montant: 120000, pieces: 2,
  },
];

// ─── Vérifications intégrées ──────────────────────────────────────────────────
const checks: [string, boolean][] = [];
function chk(libelle: string, ok: boolean): void {
  checks.push([libelle, ok]);
  console.log(`  ${ok ? '✅' : '❌'} ${libelle}`);
}

async function verifier(): Promise<void> {
  for (const d of DOSSIERS) {
    const dossier = await db.dossier.findFirst({
      where: { numeroDossier: d.numeroDossier },
      select: {
        numeroDossier: true, montantReclame: true, dateReception: true,
        numeroTP: true, numeroDemande: true, nombrePiecesDeclare: true,
        factures: { select: { numeroFacture: true, montant: true } },
        _count: { select: { justificatifs: true } },
      },
    });
    if (!dossier) {
      chk(`dossier ${d.cle} (${d.numeroDossier}) présent`, false);
      continue;
    }
    if (d.categorie === 'REGLEMENT_PRESTATAIRE') {
      const somme = dossier.factures.reduce((s, f) => s + Number(f.montant), 0);
      const numeros = dossier.factures.map(f => f.numeroFacture).sort().join(', ');
      chk(`${d.cle} : ${dossier.factures.length} facture(s) [${numeros}], somme ${somme} = réclamé ${Number(dossier.montantReclame)}`,
          somme === Number(dossier.montantReclame));
    } else {
      chk(`${d.cle} : ${dossier._count.justificatifs} pièce(s) enregistrée(s) = déclarées ${dossier.nombrePiecesDeclare}`,
          dossier._count.justificatifs === dossier.nombrePiecesDeclare);
    }
    const dans = dossier.dateReception >= cible.debut && dossier.dateReception < cible.fin;
    chk(`${d.cle} : réception ${dossier.dateReception.toISOString().slice(0, 10)} dans ${cible.libelle}`, dans);
  }

  // Numéros uniques : contrôle SQL direct (HAVING COUNT > 1), léger même sur
  // un gros volume — Un numéro TP ou de demande ne peut être porté que par un
  // seul dossier.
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
  if (process.env.MOIS_DEC !== 'OUI') {
    console.error('❌ Sécurité : ce script MODIFIE les données de la base courante.');
    console.error('   Confirmez avec : MOIS_DEC=OUI npx tsx prisma/mise-a-jour-mois.ts');
    process.exit(1);
  }
  console.log(`🗓️  MISE À JOUR MENSUELLE DES DONNÉES — mois cible : ${cible.libelle}\n`);

  const avant = await db.dossier.count({
    where: { dateReception: { gte: cible.debut, lt: cible.fin } },
  });
  console.log(`📊 Dossiers déjà datés de ${cible.libelle} : ${avant}`);

  // ─── Référentiels : réutilisés s'ils existent, créés sinon ─────────────────
  const societe = await db.societe.findFirst({
    where: { actif: true }, orderBy: { createdAt: 'asc' },
    select: { id: true, nom: true },
  }) ?? await db.societe.create({ data: { nom: 'SANLAM Assurances', nomNormalise: 'sanlam assurances' }, select: { id: true, nom: true } });
  console.log(`🏢 Société cliente : ${societe.nom}`);

  async function prestataire(nomNormalise: string, nom: string, type: string) {
    return (await db.prestataire.findFirst({ where: { nomNormalise }, select: { id: true, nom: true } }))
      ?? (await db.prestataire.create({
        data: { nom, nomNormalise, type, actif: true, statut: 'CONVENTIONNE' },
        select: { id: true, nom: true },
      }));
  }
  async function assure(matricule: string, nom: string) {
    return (await db.assure.findFirst({ where: { matricule }, select: { id: true, nom: true, matricule: true } }))
      ?? (await db.assure.create({
        data: { societeId: societe.id, nom, matricule, typeBeneficiaire: 'ASSURE', actif: true },
        select: { id: true, nom: true, matricule: true },
      }));
  }

  // ─── Création des dossiers du mois ─────────────────────────────────────────
  let crees = 0;
  let dejaLa = 0;
  for (const d of DOSSIERS) {
    const existant = await db.dossier.findFirst({
      where: {
        OR: [
          { numeroDossier: d.numeroDossier },
          ...(d.numeroTP ? [{ numeroTP: d.numeroTP }] : []),
          ...(d.numeroDemande ? [{ numeroDemande: d.numeroDemande }] : []),
        ],
      },
      select: { id: true, numeroDossier: true },
    });
    if (existant) {
      dejaLa++;
      console.log(`  ⏭️  ${d.cle} — déjà présent (${existant.numeroDossier}), idempotence : rien à faire`);
      continue;
    }

    if (d.categorie === 'REGLEMENT_PRESTATAIRE' && d.prestataireNormalise && d.factures) {
      const prestataireRef = await prestataire(d.prestataireNormalise, d.prestataireNom!, d.prestataireType!);
      const dossier = await db.dossier.create({
        data: {
          numeroDossier: d.numeroDossier,
          dateReception: dansMois(d.jour),
          societeId: societe.id,
          beneficiaire: d.beneficiaire, // TP : bénéficiaire du règlement = prestataire
          typeDossier: d.typeDossier,
          categorieDossier: d.categorie,
          prestataireId: prestataireRef.id,
          numeroTP: d.numeroTP,
          numeroFacture: d.factures[0].numeroFacture,
          nombreFactures: d.factures.length,
          dateSoins: dansMois(d.jour - 1),
          montantReclame: d.montant,
          statut: 'RECU',
          source: 'MANUEL',
          observations: 'Exemple de la spécification — mise à jour mensuelle',
        },
      });
      await db.factureDossier.createMany({
        data: d.factures.map(f => ({
          dossierId: dossier.id,
          numeroFacture: f.numeroFacture,
          montant: f.montant,
          statut: statutFacture('RECU'),
          commentaire: 'Mise à jour mensuelle — exemple de la spécification',
        })),
      });
      crees++;
      console.log(`  ✅ ${d.cle} créé (${dossier.numeroDossier}) — ${d.factures.length} facture(s), montant ${d.montant} Ar`);
    } else if (d.categorie === 'REMBOURSEMENT_ASSURE' && d.matriculeAssure && d.pieces) {
      const assureRef = await assure(d.matriculeAssure, d.nomAssure!);
      const dossier = await db.dossier.create({
        data: {
          numeroDossier: d.numeroDossier,
          dateReception: dansMois(d.jour),
          societeId: societe.id,
          beneficiaire: d.beneficiaire,
          typeDossier: d.typeDossier,
          categorieDossier: d.categorie,
          assureId: assureRef.id,
          numeroDemande: d.numeroDemande,
          nombrePiecesDeclare: d.pieces,
          dateSoins: dansMois(d.jour - 1),
          montantReclame: d.montant,
          statut: 'RECU',
          source: 'MANUEL',
          observations: 'Exemple de la spécification — mise à jour mensuelle',
        },
      });
      await db.justificatif.createMany({
        data: Array.from({ length: d.pieces }, (_, i) => ({
          dossierId: dossier.id,
          type: 'FACTURE',
          nomFichier: `facture-acquittee-${i + 1}.pdf`,
          chemin: `mise-a-jour-mois/${d.numeroDemande}/facture-acquittee-${i + 1}.pdf`,
          tailleKo: 150 + i * 40,
        })),
      });
      crees++;
      console.log(`  ✅ ${d.cle} créé (${dossier.numeroDossier}) — ${d.pieces} pièce(s), montant ${d.montant} Ar (assuré ${assureRef.nom} / ${assureRef.matricule})`);
    }
  }

  console.log(`\n📈 Bilan : ${crees} dossier(s) créé(s), ${dejaLa} déjà présent(s) (idempotence)`);

  // ─── Vue du mois après mise à jour ─────────────────────────────────────────
  const parCategorie = await db.dossier.groupBy({
    by: ['categorieDossier'],
    where: { dateReception: { gte: cible.debut, lt: cible.fin } },
    _count: { _all: true },
  });
  console.log('\n🗂️  Dossiers du mois par catégorie :');
  for (const g of parCategorie) {
    console.log(`  ${g.categorieDossier ?? '(sans catégorie)'} : ${g._count._all}`);
  }

  console.log('\n🔍 VÉRIFICATIONS INTÉGRÉES');
  await verifier();

  const echecs = checks.filter(([, ok]) => !ok);
  if (echecs.length) {
    throw new Error(`${echecs.length} vérification(s) en échec : ${echecs.map(([l]) => l).join(' | ')}`);
  }
  console.log(`\n🎉 DONNÉES ${cible.libelle} EN PLACE (script idempotent — ré-exécutable sans effet de bord)`);
}

main()
  .catch((e) => {
    console.error('\n❌ ÉCHEC :', e);
    process.exitCode = 1;
  })
  .finally(async () => { await db.$disconnect(); });
