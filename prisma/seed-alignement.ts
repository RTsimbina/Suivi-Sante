import 'dotenv/config';
/**
 * seed-alignement.ts — ALIGNEMENT des données de test de la plateforme.
 * ────────────────────────────────────────────────────────────────────────────
 * Idempotent (ré-exécutable sans doublon) et NON destructif hors données de
 * démonstration (seules les étapes source='MIGRATION' sont purgées puis
 * re-semées — jamais les étapes du circuit réel).
 *
 * Chantiers (demande « aligner, mettre à jour et corriger les données de
 * test ; compléter les assurés et les ayants droit ; corriger le KPI ») :
 *
 *   0. Comptes de démonstration — TOUS ACTIFS : réactivation (actif +
 *      sessionVersion++ : révocation des sessions périmées) et déverrouillage
 *      du catalogue COMPTES_DEMO (les comptes absents restent à créer par le
 *      seed de démonstration — workflow « Comptes de démonstration ») ;
 *   5. Appels de fonds — paramétrage du MODE DE CALCUL par société (5 cas
 *      canoniques : dépenses réelles mensuelles/trimestrielles, fonds de
 *      roulement, budget annuel, formule spécifique) — création UNIQUEMENT
 *      si la société n'est pas déjà paramétrée (choix UI conservé) ;
 *   1. KPI — CORRECTION de la cartographie : les étapes MIGRATION créées par
 *      l'ancien semoir attribuaient la phase EN_ANALYSE au service TECHNIQUE
 *      (ancienne cartographie). Purge + re-seed via semerEtapesKpi
 *      (prisma/lib-seed-demo.ts) aligné sur SERVICE_PAR_STATUT :
 *      EN_ANALYSE → CONTROLE_MEDICAL, VALIDE → TECHNIQUE, REJETE sans
 *      étape technique. Les KPI par service redeviennent exacts.
 *   2. Assurés — complétion des matricules manquants (MAT-XXXXX).
 *   3. Ayants droit — création de conjoint + enfants rattachés
 *      (typeBeneficiaire, assurePrincipalId, codeFamille) pour les assurés
 *      principaux sans famille.
 *   4. Cartographie réception TP/RD — catégorie posée sur les dossiers
 *      sans catégorie (40 % TP / 60 % RD), numéro TP uniques, FACTURES
 *      INDIVIDUELLES (FactureDossier : 1..3 par numéro TP, somme =
 *      montantReclame), nombre de pièces déclarées (RD) pour la concordance.
 *
 * Garde : refuse une base de production (scripts/garde-base.mjs) et exige
 * l'acquittement explicite : ALIGNEMENT_DATA=OUI npx tsx prisma/seed-alignement.ts
 * (réserver aux environnements de développement / test).
 */
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { verifierCibleNonProduction } from '../scripts/garde-base.mjs';
import {
  semerEtapesKpi, statutFacture, repartir, hashGraine,
  type Rotation, type GestionnaireDemo,
} from './lib-seed-demo';
import { COMPTES_DEMO, emailDemoNormalise, type ServiceDemo } from '../src/lib/comptes-demo';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

// ─── Noms de démonstration (ayants droit) ────────────────────────────────────
const NOMS = ['RAKOTO', 'RANDRIA', 'RASOLO', 'RABEMA', 'RAHARI'];
const PRENOMS_F = ['Soa', 'Miora', 'Fanja', 'Hanta', 'Lalao', 'Niry'];
const PRENOMS_H = ['Tojo', 'Rija', 'Mamy', 'Fidy', 'Tovo', 'Naina'];
const CONJOINTS = ['Mireille', 'Sylvie', 'Hantanirina', 'Vola', 'Nathalie'];

const pourcentage = (graine: string, seuil: number) => (hashGraine(graine) >>> 0) % 100 < seuil;

// ─── 1. KPI : purge + re-seed des étapes MIGRATION (cartographie corrigée) ───

// ─── 0. Comptes de démonstration : TOUS ACTIFS ────────────────────────────────

/**
 * Active tous les comptes du catalogue src/lib/comptes-demo.ts :
 *   - actif false → true, avec sessionVersion INCRÉMENTÉE (convention du
 *     schéma P1 : révocation immédiate des sessions émises avant réactivation) ;
 *   - déverrouillage des tentatives échouées (failedAttempts/lockoutUntil) —
 *     un compte actif mais verrouillé resterait inexploitable pour la démo.
 * Idempotent : une seconde exécution ne réactive rien. Les comptes du
 * catalogue ABSENTS de la base ne sont PAS créés ici (c'est le rôle du seed
 * de démonstration — workflow « Comptes de démonstration »).
 */
async function activerComptesDemo(): Promise<{ actives: number; deverrouilles: number; absents: number; total: number }> {
  const emailsCatalogue = new Set(COMPTES_DEMO.map((c) => emailDemoNormalise(c.email)));
  const comptes = await db.utilisateur.findMany({
    where: { email: { in: COMPTES_DEMO.map((c) => c.email) } },
    select: { id: true, email: true, actif: true, failedAttempts: true, lockoutUntil: true },
  });
  const presents = new Set(comptes.map((u) => emailDemoNormalise(u.email)));

  let actives = 0;
  for (const u of comptes) {
    if (!u.actif) {
      await db.utilisateur.update({
        where: { id: u.id },
        data: { actif: true, sessionVersion: { increment: 1 } },
      });
      actives++;
    }
    if (u.lockoutUntil || u.failedAttempts > 0) {
      await db.utilisateur.update({
        where: { id: u.id },
        data: { failedAttempts: 0, lockoutUntil: null },
      });
    }
  }
  const absents = [...emailsCatalogue].filter((e) => !presents.has(e)).length;
  return { actives, deverrouilles: comptes.length - actives, absents, total: emailsCatalogue.size };
}

async function realignerEtapesKpi(): Promise<{ purges: number; creees: number }> {
  // Uniquement les données de DÉMONSTRATION (source MIGRATION) : les étapes
  // du circuit applicatif (source CIRCUIT) ne sont jamais touchées.
  const purgesSuspensions = await db.etapeSuspension.deleteMany({
    where: { etape: { source: 'MIGRATION' } },
  });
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
  const { creees } = await semerEtapesKpi(db, rotation, gestionnaires);
  return { purges: purges.count + purgesSuspensions.count, creees };
}

// ─── 2. Assurés : matricules manquants ───────────────────────────────────────

async function completerMatricules(): Promise<number> {
  const sansMatricule = await db.assure.findMany({
    where: { matricule: null, typeBeneficiaire: 'ASSURE' },
    select: { id: true, nSS: true },
    orderBy: { createdAt: 'asc' },
  });
  let compteur = await db.assure.count({ where: { matricule: { not: null } } });
  let completes = 0;
  for (const a of sansMatricule) {
    // Matricule unique : séquence globale + contrôle d'unicité en boucle.
    let matricule = '';
    do {
      compteur += 1;
      matricule = `MAT-${String(compteur).padStart(5, '0')}`;
    } while (await db.assure.findFirst({ where: { matricule }, select: { id: true } }));
    await db.assure.update({ where: { id: a.id }, data: { matricule } });
    completes++;
  }
  return completes;
}

// ─── 3. Ayants droit : conjoint + enfants rattachés ──────────────────────────

async function creerAyantsDroit(): Promise<number> {
  // Familles cibles : ~60 % des assurés principaux (déterministe par id),
  // uniquement ceux qui n'ont AUCUN ayant droit (idempotence).
  const principaux = await db.assure.findMany({
    where: { typeBeneficiaire: 'ASSURE', actif: true },
    select: {
      id: true, nom: true, prenom: true, nSS: true, matricule: true,
      societeId: true, dateNaissance: true, sexe: true,
    },
  });
  const avecFamille = new Set(
    (await db.assure.findMany({
      where: { assurePrincipalId: { not: null } },
      select: { assurePrincipalId: true },
    })).map((a) => a.assurePrincipalId as string)
  );

  let crees = 0;
  for (const p of principaux) {
    if (avecFamille.has(p.id)) continue;
    if (!pourcentage(p.id, 60)) continue;

    const codeFamille = `FAM-${(p.nSS ?? p.id).slice(-8)}`;
    await db.assure.update({ where: { id: p.id }, data: { codeFamille } });

    const matriculeBase = p.matricule ?? 'MAT-00000';
    const nom = p.nom;
    const anneeNaissance = p.dateNaissance?.getFullYear() ?? 1980;
    const nbEnfants = 1 + (hashGraine(p.id + '-enf') >>> 0) % 2; // 1 à 2 enfants

    // Conjoint
    await db.assure.create({
      data: {
        societeId: p.societeId,
        nom,
        prenom: CONJOINTS[(hashGraine(p.id + '-c') >>> 0) % CONJOINTS.length],
        matricule: `${matriculeBase}-C1`,
        typeBeneficiaire: 'CONJOINT',
        assurePrincipalId: p.id,
        codeFamille,
        dateNaissance: new Date(`${anneeNaissance + 2}-06-15`),
        sexe: p.sexe === 'M' ? 'F' : 'M',
        telephone: `033 ${String(10 + (hashGraine(p.id + '-tel') % 89))} ${String(100 + (hashGraine(p.id + '-tel2') % 899))} ${String(10 + (hashGraine(p.id + '-tel3') % 89))}`,
        adresse: 'Antananarivo, Madagascar',
        actif: true,
      },
    });
    crees++;

    // Enfants : nés quand le principal avait ~25 ans + rang.
    for (let e = 1; e <= nbEnfants; e++) {
      const estFille = (hashGraine(`${p.id}-e${e}`) >>> 0) % 2 === 0;
      const prenom = estFille
        ? PRENOMS_F[(hashGraine(`${p.id}-e${e}-p`) >>> 0) % PRENOMS_F.length]
        : PRENOMS_H[(hashGraine(`${p.id}-e${e}-p`) >>> 0) % PRENOMS_H.length];
      await db.assure.create({
        data: {
          societeId: p.societeId,
          nom,
          prenom,
          matricule: `${matriculeBase}-E${e}`,
          typeBeneficiaire: 'ENFANT',
          assurePrincipalId: p.id,
          codeFamille,
          dateNaissance: new Date(`${anneeNaissance + 25 + e}-03-20`),
          sexe: estFille ? 'F' : 'M',
          adresse: 'Antananarivo, Madagascar',
          actif: true,
        },
      });
      crees++;
    }
  }
  return crees;
}

// ─── 4. Cartographie réception TP/RD ─────────────────────────────────────────
// statutFacture (statut de traitement d'une facture selon l'avancement du
// dossier) et repartir (répartition EXACTE du montant en 1..N factures) sont
// partagés avec prisma/seed.ts via prisma/lib-seed-demo.ts (testés).

async function alignerCategories(): Promise<{ tp: number; rd: number }> {
  const sansCategorie = await db.dossier.findMany({
    where: { categorieDossier: null },
    select: { id: true, numeroDossier: true },
  });
  let tp = 0;
  let rd = 0;
  for (const d of sansCategorie) {
    const categorie = pourcentage(d.numeroDossier, 40) ? 'REGLEMENT_PRESTATAIRE' : 'REMBOURSEMENT_ASSURE';
    await db.dossier.update({ where: { id: d.id }, data: { categorieDossier: categorie } });
    if (categorie === 'REGLEMENT_PRESTATAIRE') tp++; else rd++;
  }
  return { tp, rd };
}

async function alignerTp(): Promise<{ dossiers: number; factures: number }> {
  const dossiersTp = await db.dossier.findMany({
    where: { categorieDossier: 'REGLEMENT_PRESTATAIRE', factures: { none: {} } },
    select: {
      id: true, numeroDossier: true, dateReception: true, statut: true,
      montantReclame: true, prestataireId: true, numeroTP: true,
      numeroFacture: true, nombreFactures: true,
    },
  });
  const prestataireDefaut = await db.prestataire.findFirst({
    where: { actif: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });

  let facturesCreees = 0;
  const dossiersTouches = new Set<string>();
  for (const d of dossiersTp) {
    const data: Record<string, unknown> = {};

    // Prestataire : le règlement TP est adressé à un prestataire du référentiel.
    if (!d.prestataireId && prestataireDefaut) data.prestataireId = prestataireDefaut.id;

    // Numéro TP : référence du dossier de tiers payant — UNIQUE.
    if (!d.numeroTP) {
      const annee = d.dateReception.getFullYear();
      let seq = (await db.dossier.count({
        where: { numeroTP: { startsWith: `TP-${annee}-` } },
      })) + 1;
      let candidat = '';
      do {
        candidat = `TP-${annee}-${String(seq).padStart(3, '0')}`;
        seq += 1;
      } while (await db.dossier.findFirst({ where: { numeroTP: candidat }, select: { id: true } }));
      data.numeroTP = candidat;
    }

    // Factures individuelles : 1..N regroupées sous le numéro TP, dont la
    // SOMME = montantReclame (règle de gestion du dossier TP).
    const montant = Number(d.montantReclame);
    const nLegacy = d.nombreFactures && d.nombreFactures >= 1 ? d.nombreFactures : 1 + ((hashGraine(d.id) >>> 0) % 3);
    const n = Math.max(1, Math.min(nLegacy, 3));
    const suffixe = (d.numeroDossier.match(/(\d+)$/)?.[1] ?? d.id.slice(-4)).padStart(4, '0');
    const statut = statutFacture(d.statut);
    const parts = repartir(montant, n);
    const numeros = Array.from({ length: n }, (_, i) => `FAC-${suffixe}-${i + 1}`);
    await db.factureDossier.createMany({
      data: parts.map((part, i) => ({
        dossierId: d.id,
        numeroFacture: numeros[i],
        montant: part,
        statut,
        // Le commentaire porte l'origine du semis (données de démonstration).
        commentaire: 'Généré par l\u2019alignement des données de test',
      })),
    });
    facturesCreees += n;
    // Champs dénormalisés dérivés (compatibilité affichages/imports).
    if (!d.numeroFacture) data.numeroFacture = numeros[0];
    if (!d.nombreFactures) data.nombreFactures = n;

    if (Object.keys(data).length > 0) {
      await db.dossier.update({ where: { id: d.id }, data });
      dossiersTouches.add(d.id);
    }
  }
  return { dossiers: dossiersTouches.size, factures: facturesCreees };
}

async function alignerRd(): Promise<number> {
  const dossiersRd = await db.dossier.findMany({
    where: { categorieDossier: 'REMBOURSEMENT_ASSURE', nombrePiecesDeclare: null },
    select: { id: true, _count: { select: { justificatifs: true } } },
  });
  let completes = 0;
  for (const d of dossiersRd) {
    const nbReels = d._count.justificatifs;
    // 70 % concordants avec les pièces réellement enregistrées, 30 % avec un
    // ÉCART volontaire (démonstration du contrôle de concordance du détail).
    const concordant = pourcentage(d.id + '-pieces', 70);
    const declare = nbReels > 0
      ? (concordant ? nbReels : nbReels + 1)
      : 1 + ((hashGraine(d.id + '-p') >>> 0) % 4);
    await db.dossier.update({ where: { id: d.id }, data: { nombrePiecesDeclare: declare } });
    completes++;
  }
  return completes;
}

// ─── Vérifications intégrées ──────────────────────────────────────────────────

const checks: [string, boolean][] = [];
function chk(libelle: string, ok: boolean): void {
  checks.push([libelle, ok]);
  console.log(`  ${ok ? '✅' : '❌'} ${libelle}`);
}

async function verifier(): Promise<void> {
  // Chaque dossier TP avec factures : la somme = montantReclame.
  const tp = await db.dossier.findMany({
    where: { categorieDossier: 'REGLEMENT_PRESTATAIRE', factures: { some: {} } },
    select: { numeroDossier: true, montantReclame: true, factures: { select: { montant: true } } },
    take: 500,
  });
  const ecart = tp.filter((d) =>
    Math.abs(d.factures.reduce((s, f) => s + Number(f.montant), 0) - Number(d.montantReclame)) > 0.009
  );
  chk(`somme des factures = montant réclamé sur ${tp.length} dossiers TP (${ecart.length} écart(s))`, ecart.length === 0);

  const tpSansPrestataire = await db.dossier.count({
    where: { categorieDossier: 'REGLEMENT_PRESTATAIRE', prestataireId: null },
  });
  chk(`tout dossier TP est rattaché à un prestataire (${tpSansPrestataire} restant)`, tpSansPrestataire === 0);

  const tpSansNumero = await db.dossier.count({
    where: { categorieDossier: 'REGLEMENT_PRESTATAIRE', numeroTP: null },
  });
  chk(`tout dossier TP porte un numéro TP (${tpSansNumero} restant)`, tpSansNumero === 0);

  const rdSansPieces = await db.dossier.count({
    where: { categorieDossier: 'REMBOURSEMENT_ASSURE', nombrePiecesDeclare: null },
  });
  chk(`tout dossier RD porte le nombre de pièces déclaré (${rdSansPieces} restant)`, rdSansPieces === 0);

  const sansMatricule = await db.assure.count({
    where: { typeBeneficiaire: 'ASSURE', matricule: null },
  });
  chk(`matricule complété pour tous les assurés principaux (${sansMatricule} restant)`, sansMatricule === 0);

  const ayantSansRattachement = await db.assure.count({
    where: { typeBeneficiaire: { in: ['CONJOINT', 'ENFANT'] }, OR: [{ assurePrincipalId: null }, { codeFamille: null }] },
  });
  chk(`ayants droit rattachés à leur assuré principal + code famille (${ayantSansRattachement} hors cadre)`, ayantSansRattachement === 0);

  // Cartographie KPI : un dossier EN_ANALYSE tracé MIGRATION a une période
  // CONTROLE_MEDICAL ouverte (plus de TECHNIQUE pendant l'analyse).
  const mauvaisePhase = await db.etapeTraitement.count({
    where: { source: 'MIGRATION', service: 'TECHNIQUE', dateFin: null, dossier: { statut: 'EN_ANALYSE' } },
  });
  const cmOuverte = await db.etapeTraitement.count({
    where: { source: 'MIGRATION', service: 'CONTROLE_MEDICAL', dateFin: null, dossier: { statut: 'EN_ANALYSE' } },
  });
  chk(`EN_ANALYSE = période CONTROLE_MEDICAL ouverte (${cmOuverte}) et plus de TECHNIQUE (${mauvaisePhase})`, mauvaisePhase === 0 && cmOuverte > 0);

  const rejetAvecTechnique = await db.etapeTraitement.count({
    where: { source: 'MIGRATION', service: 'TECHNIQUE', dossier: { statut: 'REJETE' } },
  });
  chk(`dossiers REJETE sans étape TECHNIQUE (circuit cible)`, rejetAvecTechnique === 0);

  // Comptes de démonstration : actifs et déverrouillés (réactifs à la connexion)
  const emailsCatalogue = COMPTES_DEMO.map((c) => c.email);
  const catalogues = await db.utilisateur.findMany({
    where: { email: { in: emailsCatalogue } },
    select: { email: true, actif: true, lockoutUntil: true },
  });
  const bloques = catalogues.filter((u) => !u.actif || u.lockoutUntil);
  chk(`comptes du catalogue actifs et déverrouillés (${catalogues.length}/${emailsCatalogue.length} présents, ${bloques.length} bloqué(s))`,
      bloques.length === 0);

  // Paramétrage des appels de fonds : chaque société du jeu présente a un mode de calcul
  const societesDemo = await db.societe.findMany({
    where: { nom: { in: CAS_APPELS_FONDS.map((c) => c.nom) } },
    select: { nom: true, modeCalculAppelFonds: { select: { mode: true } } },
  });
  const sansParametrage = societesDemo.filter((s) => !s.modeCalculAppelFonds);
  chk(`sociétés du jeu paramétrées pour les appels de fonds (${societesDemo.length}/${CAS_APPELS_FONDS.length} présentes, ${sansParametrage.length} sans paramétrage)`,
      sansParametrage.length === 0);
}

// ─── Programme principal ──────────────────────────────────────────────────────

// ─── 5. Appels de fonds : paramétrage du mode de calcul par société ───────────

/**
 * Les 5 couples canoniques de la table de paramétrage « Appels de fonds » :
 *   1. DEPENSE_MENSUELLE  + MENSUELLE     → dépenses réelles du mois (12 appels variables)
 *   2. FONDS_ROULEMENT    + TRIMESTRIELLE → 15 000 000 Ar/trimestre (60 000 000 Ar/an)
 *   3. BUDGET_ANNUEL      + SEMESTRIELLE  → budget annuel ÷ 2 (janv. + juil.)
 *   4. DEPENSE_MENSUELLE  + TRIMESTRIELLE → cumul des dépenses du trimestre (4 appels variables)
 *   5. FORMULE_SPECIFIQUE + MENSUELLE     → 2 % × masse salariale trimestrielle ÷ 3 (12 appels)
 */
const CAS_APPELS_FONDS: Array<{
  nom: string; mode: string; periodicite: string; parametres: Record<string, unknown>;
}> = [
  { nom: 'SANLAM MADAGASCAR ASSURANCE', mode: 'DEPENSE_MENSUELLE', periodicite: 'MENSUELLE', parametres: {} },
  { nom: 'TELMA MADAGASCAR', mode: 'FONDS_ROULEMENT', periodicite: 'TRIMESTRIELLE', parametres: { fondsRoulement: 15_000_000 } },
  { nom: 'JIRAMA', mode: 'BUDGET_ANNUEL', periodicite: 'SEMESTRIELLE', parametres: {} },
  { nom: 'AIRTEL MADAGASCAR', mode: 'DEPENSE_MENSUELLE', periodicite: 'TRIMESTRIELLE', parametres: {} },
  { nom: 'BNI MADAGASCAR', mode: 'FORMULE_SPECIFIQUE', periodicite: 'MENSUELLE',
    parametres: { formule: '2% masse salariale trimestrielle', tauxPourcent: 2, masseSalarialeTrimestrielle: 90_000_000 } },
];

/**
 * Pose le paramétrage des sociétés du jeu de démonstration présentes en
 * base — UNIQUEMENT si elles n'en ont pas encore : NON DESTRUCTIF, le choix
 * effectué depuis l'UI « Paramétrage des appels » est toujours conservé.
 */
async function parametrerAppelsFondsDemo(): Promise<{ crees: number; dejaParametres: number; absents: number; total: number }> {
  let crees = 0;
  let dejaParametres = 0;
  let absents = 0;
  for (const cas of CAS_APPELS_FONDS) {
    const societe = await db.societe.findFirst({ where: { nom: cas.nom }, select: { id: true } });
    if (!societe) {
      absents++;
      continue;
    }
    const existant = await db.modeCalculAppelFonds.findUnique({ where: { societeId: societe.id } });
    if (existant) {
      dejaParametres++;
      continue;
    }
    await db.modeCalculAppelFonds.create({
      data: {
        societeId: societe.id,
        mode: cas.mode,
        periodicite: cas.periodicite,
        parametres: JSON.stringify(cas.parametres),
        dateDebut: new Date('2026-01-01T00:00:00.000Z'),
        actif: true,
      },
    });
    crees++;
  }
  return { crees, dejaParametres, absents, total: CAS_APPELS_FONDS.length };
}

async function main(): Promise<void> {
  verifierCibleNonProduction({
    uri: process.env.DATABASE_URL,
    uriProduction: process.env.DATABASE_URL_PRODUCTION,
  });
  if (process.env.ALIGNEMENT_DATA !== 'OUI') {
    console.error('❌ Sécurité : ce script MODIFIE les données de la base courante.');
    console.error('   Confirmez avec : ALIGNEMENT_DATA=OUI npx tsx prisma/seed-alignement.ts');
    console.error('   (à réserver aux environnements de développement / test)');
    process.exit(1);
  }
  console.log('🧭 ALIGNEMENT DES DONNÉES DE TEST — Suivi Santé\n');

  console.log('🔑 0. Comptes de démonstration — activation intégrale du catalogue');
  const comptes = await activerComptesDemo();
  console.log(`  ✅ ${comptes.actives} compte(s) réactivé(s), ${comptes.deverrouilles} déverrouillé(s) — ${comptes.total - comptes.absents}/${comptes.total} du catalogue présents${comptes.absents ? ` (${comptes.absents} à créer via le seed de démonstration)` : ''}`);

  console.log('⏱️  1. KPI — réalignement des étapes de traitement (cartographie circuit cible)');
  const etapes = await realignerEtapesKpi();
  console.log(`  ✅ ${etapes.purges} étape(s)/suspension(s) MIGRATION purgée(s), ${etapes.creees} re-semée(s)`);

  console.log('\n👤 2. Assurés — matricules manquants');
  const matricules = await completerMatricules();
  console.log(`  ✅ ${matricules} matricule(s) complété(s)`);

  console.log('\n👨‍👩‍👧 3. Ayants droit — familles rattachées');
  const ayants = await creerAyantsDroit();
  console.log(`  ✅ ${ayants} ayant(s) droit créé(s) (conjoint + enfants, codeFamille)`);

  console.log('\n🗂️  4. Réception TP/RD — catégorie, numéro TP, factures, pièces');
  const cat = await alignerCategories();
  console.log(`  ✅ ${cat.tp + cat.rd} dossier(s) catégorisé(s) (${cat.tp} TP / ${cat.rd} RD)`);
  const tp = await alignerTp();
  console.log(`  ✅ ${tp.factures} facture(s) individuelle(s) créée(s) sur ${tp.dossiers} dossier(s) TP`);
  const rd = await alignerRd();
  console.log(`  ✅ ${rd} dossier(s) RD complété(s) (nombre de pièces déclaré)`);

  console.log('\n💵 5. Appels de fonds — paramétrage du mode de calcul par société (5 cas canoniques)');
  const appels = await parametrerAppelsFondsDemo();
  console.log(`  ✅ ${appels.crees} paramétrage(s) créé(s), ${appels.dejaParametres} déjà en place (choix conservé) — ${appels.total - appels.absents}/${appels.total} sociétés du jeu présentes${appels.absents ? ` (${appels.absents} société(s) absente(s) : créer le jeu via le seed de recette)` : ''}`);

  console.log('\n🔍 VÉRIFICATIONS INTÉGRÉES');
  await verifier();

  const echecs = checks.filter(([, ok]) => !ok);
  if (echecs.length) {
    throw new Error(`${echecs.length} vérification(s) en échec : ${echecs.map(([l]) => l).join(' | ')}`);
  }
  console.log('\n🎉 DONNÉES DE TEST ALIGNÉES (script idempotent — ré-exécutable sans effet de bord)');
}

main()
  .catch((e) => {
    console.error('\n❌ ÉCHEC :', e);
    process.exitCode = 1;
  })
  .finally(async () => { await db.$disconnect(); });
