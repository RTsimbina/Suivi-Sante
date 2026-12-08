/**
 * lib-seed-demo.ts — SEMOIR DES DONNÉES DE DÉMONSTRATION (module partagé,
 * sans effet de bord au chargement) utilisé par prisma/seed-demo.ts (création)
 * et prisma/seed-alignement.ts (purge + re-seed des étapes MIGRATION).
 *
 * ⚠️ Cartographie KPI ALIGNÉE sur SERVICE_PAR_STATUT (src/lib/kpi-etapes.ts —
 * source de vérité du CIRCUIT CIBLE) :
 *   RECU → ACCUEIL ; EN_ANALYSE → CONTROLE_MEDICAL (médecin conseil) ;
 *   VALIDE → TECHNIQUE ; EN_COMPTABILITE / EN_PAIEMENT → COMPTABILITE ;
 *   PAYE / REJETE → terminal.
 *
 * FIX « KPI » : l'ancien semoir (seed-demo) attribuait la phase EN_ANALYSE au
 * service TECHNIQUE (ancienne cartographie) — les KPI par service étaient
 * décalés (temps d'analyse compté chez TECHNIQUE, contrôle médical quasi vide).
 * Désormais :
 *   - l'analyse (EN_ANALYSE) est une période CONTROLE_MEDICAL ;
 *   - la préparation du règlement (VALIDE) est une période TECHNIQUE ;
 *   - un dossier REJETE par le médecin conseil n'a PAS d'étape TECHNIQUE ;
 *   - les retours pour correction suivent le service de la période en cours
 *     (CONTROLE_MEDICAL pendant l'analyse, TECHNIQUE pendant la préparation).
 * Les dossiers RECU ne portent que la période ACCUEIL ouverte (hors circuit).
 *
 * Contient aussi les fonctions de la cartographie réception TP (statut de
 * traitement d'une facture, répartition exacte du montant en 1..N factures)
 * utilisées par les deux semoirs — testées par lib-seed-demo.test.ts.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ServiceDemo } from '../src/lib/comptes-demo';

// ─── Cartographie réception TP — factures individuelles ──────────────────────

/** Statut de traitement d'une facture selon l'avancement du dossier TP. */
export function statutFacture(statutDossier: string): string {
  if (statutDossier === 'PAYE') return 'REGLEE';
  if (['VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT'].includes(statutDossier)) return 'VALIDE';
  return 'EN_ATTENTE';
}

/** Répartit un montant global en n factures (somme EXACTE, 2 décimales). */
export function repartir(montant: number, n: number): number[] {
  const centimes = Math.round(montant * 100);
  const base = Math.floor(centimes / n);
  const parts: number[] = [];
  for (let i = 0; i < n; i++) parts.push((i === n - 1 ? centimes - base * (n - 1) : base) / 100);
  return parts;
}

// ─── Utilitaires déterministes ───────────────────────────────────────────────

/** RNG déterministe (mulberry32) — exécutions reproductibles. */
export function rng(seedStr: string): () => number {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Entier aléatoire dans [min, max] (process seed — variabilité volontaire). */
export const entre = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
/** Millisecondes pour « n » minutes. */
export const min = (m: number) => m * 60_000;
/** Date décalée de « ms » millisecondes. */
export const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);

export function hashGraine(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

const MOTIFS_RETOUR = [
  'Pièce justificative illisible — retour à l\u2019accueil',
  'Décompte incohérent avec le barème appliqué',
  'Montant réclamé non conforme à la facture',
];
const MOTIF_SUSPENSION = 'Attente de pièce justificative du prestataire';

export type Rotation = Record<ServiceDemo, string[]>;
export interface GestionnaireDemo { id: string; nom: string }

interface DossierKpi {
  id: string;
  numeroDossier: string;
  statut: string;
  dateReception: Date;
  dateTraitementTechnique: Date | null;
  dateReceptionDecompte: Date | null;
  gestionnaireAccueilId: string | null;
  gestionnaireTechniqueId: string | null;
  gestionnaireComptaId: string | null;
  gestionnaireControleMedicalId: string | null;
  categorieDossier: string | null;
  typeDossier: string;
}

type Db = Pick<PrismaClient, 'dossier' | 'etapeTraitement' | 'etapeSuspension'>;

/**
 * Sème une chaîne d'étapes COHÉRENTE avec le circuit cible pour chaque dossier
 * sans étape (idempotence — jamais les dossiers déjà tracés). Renvoie le
 * nombre d'étapes créées et le décompte par collaborateur (KPI individuels).
 */
export async function semerEtapesKpi(
  db: Db,
  rotation: Rotation,
  gestionnaires: Record<ServiceDemo, GestionnaireDemo>,
): Promise<{ creees: number; parUser: Map<string, number> }> {
  const dossiers = await db.dossier.findMany({
    where: { etapesKpi: { none: {} } },
    orderBy: { createdAt: 'desc' },
    take: Number(process.env.SEED_DEMO_MAX_DOSSIERS ?? 400),
    select: {
      id: true, numeroDossier: true, statut: true, dateReception: true,
      dateTraitementTechnique: true, dateReceptionDecompte: true,
      gestionnaireAccueilId: true, gestionnaireTechniqueId: true, gestionnaireComptaId: true,
      gestionnaireControleMedicalId: true, categorieDossier: true, typeDossier: true,
    },
  });

  const parUser = new Map<string, number>();
  const compter = (userId: string | null) => {
    if (!userId) return;
    parUser.set(userId, (parUser.get(userId) ?? 0) + 1);
  };
  const choisir = (liste: string[], graine: string) =>
    liste.length > 0 ? liste[(hashGraine(graine) >>> 0) % liste.length] : null;

  let creees = 0;
  for (const d of dossiers) {
    const r = rng(d.numeroDossier);
    const statut = d.statut;

    // ── ACCUEIL (RECU → EN_ANALYSE) ────────────────────────────────────────
    const userAcc = choisir(rotation.ACCUEIL, d.numeroDossier + '-acc');
    const gestAcc = d.gestionnaireAccueilId ?? gestionnaires.ACCUEIL.id;
    if (statut === 'RECU') {
      await db.etapeTraitement.create({
        data: {
          dossierId: d.id, service: 'ACCUEIL', userId: userAcc, gestionnaireId: gestAcc,
          type: 'TRAVAIL', source: 'MIGRATION', statutAvant: 'RECU',
          dateAffectation: d.dateReception, dateDebut: plus(d.dateReception, min(entre(3, 10))),
        },
      });
    } else {
      const finAcc = plus(d.dateReception, min(entre(8, 26)));
      await db.etapeTraitement.create({
        data: {
          dossierId: d.id, service: 'ACCUEIL', userId: userAcc, gestionnaireId: gestAcc,
          type: 'TRAVAIL', source: 'MIGRATION', statutAvant: 'RECU', statutApres: 'EN_ANALYSE',
          dateAffectation: d.dateReception, dateDebut: plus(d.dateReception, min(2)), dateFin: finAcc,
        },
      });
    }
    compter(userAcc);
    creees++;

    if (statut === 'RECU') continue; // hors circuit : rien d'autre à semer

    // ── CONTROLE MÉDICAL (phase EN_ANALYSE — médecin conseil) ──────────────
    const ancreAnalyse = d.dateTraitementTechnique ?? plus(d.dateReception, min(45));
    const userCm = choisir(rotation.CONTROLE_MEDICAL, d.numeroDossier + '-cm');
    const gestCm = d.gestionnaireControleMedicalId ?? gestionnaires.CONTROLE_MEDICAL.id;
    if (!d.gestionnaireControleMedicalId) {
      await db.dossier.update({
        where: { id: d.id },
        data: { gestionnaireControleMedicalId: gestCm },
      });
    }
    const ouvertCm = statut === 'EN_ANALYSE';
    const dureeCm = r() < 0.7 ? entre(60, 200) : entre(240, 420); // vs objectif 240
    const dataCm: Prisma.EtapeTraitementUncheckedCreateInput = {
      dossierId: d.id, service: 'CONTROLE_MEDICAL', userId: userCm, gestionnaireId: gestCm,
      type: 'TRAVAIL', source: 'MIGRATION', statutAvant: 'EN_ANALYSE',
      dateAffectation: ancreAnalyse, dateDebut: plus(ancreAnalyse, min(entre(5, 30))),
    };
    if (!ouvertCm) {
      dataCm.dateFin = plus(ancreAnalyse, min(dureeCm));
      dataCm.statutApres = statut === 'REJETE' ? 'REJETE' : 'VALIDE';
    }
    const etapeCm = await db.etapeTraitement.create({ data: dataCm });
    compter(userCm);
    creees++;

    // Retour pour correction pendant l'analyse (événement tracé, ~10 %)
    if (r() < 0.1 && userCm) {
      const base = etapeCm.dateFin ?? plus(ancreAnalyse, min(120));
      await db.etapeTraitement.create({
        data: {
          dossierId: d.id, service: 'CONTROLE_MEDICAL', userId: userCm, gestionnaireId: gestCm,
          type: 'RETOUR_CORRECTION', source: 'MIGRATION',
          statutAvant: 'EN_ANALYSE', statutApres: 'EN_ANALYSE',
          dateAffectation: base, dateDebut: base, dateFin: plus(base, min(entre(15, 60))),
          motifRetour: MOTIFS_RETOUR[entre(0, MOTIFS_RETOUR.length - 1)],
        },
      });
      creees++;
    }

    // ── TECHNIQUE (phase VALIDE — préparation du règlement) ────────────────
    // Un dossier REJETE par le médecin conseil ne passe JAMAIS par TECHNIQUE.
    let finAnalyse = plus(ancreAnalyse, min(dureeCm));
    if (statut === 'VALIDE' || ['EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'].includes(statut)) {
      const userTec = choisir(rotation.TECHNIQUE, d.numeroDossier + '-tec');
      const gestTec = d.gestionnaireTechniqueId ?? gestionnaires.TECHNIQUE.id;
      const ouvertTec = statut === 'VALIDE';
      const dureeTec = r() < 0.7 ? entre(60, 200) : entre(270, 420); // vs objectif 240
      const dataTec: Prisma.EtapeTraitementUncheckedCreateInput = {
        dossierId: d.id, service: 'TECHNIQUE', userId: userTec, gestionnaireId: gestTec,
        type: 'TRAVAIL', source: 'MIGRATION', statutAvant: 'VALIDE',
        dateAffectation: finAnalyse, dateDebut: plus(finAnalyse, min(entre(5, 25))),
      };
      if (!ouvertTec) {
        dataTec.dateFin = plus(finAnalyse, min(dureeTec));
        dataTec.statutApres = 'EN_COMPTABILITE';
      }
      const etapeTec = await db.etapeTraitement.create({ data: dataTec });
      compter(userTec);
      creees++;

      // Suspension sur la période technique fermée (~12 %) — durée exclue du
      // temps actif par le moteur KPI.
      if (!ouvertTec && r() < 0.12 && userTec && etapeTec.dateDebut && etapeTec.dateFin) {
        const suspenduA = plus(etapeTec.dateDebut, min(entre(20, 60)));
        if (suspenduA < etapeTec.dateFin) {
          await db.etapeSuspension.create({
            data: {
              etapeId: etapeTec.id, motif: MOTIF_SUSPENSION,
              suspenduA,
              reprisA: plus(suspenduA, min(entre(60, 240))),
              parId: userTec,
            },
          });
        }
      }
      finAnalyse = etapeTec.dateFin ?? finAnalyse;
    }

    // ── COMPTABILITÉ (dossiers transmis au décompte) ───────────────────────
    if (['EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'].includes(statut)) {
      const ancreCpt = d.dateReceptionDecompte ?? plus(finAnalyse, min(30));
      const userCpt = choisir(rotation.COMPTABILITE, d.numeroDossier + '-cpt');
      const gestCpt = d.gestionnaireComptaId ?? gestionnaires.COMPTABILITE.id;
      const ouvertCpt = statut !== 'PAYE';
      const dureeCpt = r() < 0.75 ? entre(35, 105) : entre(135, 210); // vs objectif 120
      const dataCpt: Prisma.EtapeTraitementUncheckedCreateInput = {
        dossierId: d.id, service: 'COMPTABILITE', userId: userCpt, gestionnaireId: gestCpt,
        type: 'TRAVAIL', source: 'MIGRATION', statutAvant: 'EN_COMPTABILITE',
        dateAffectation: ancreCpt, dateDebut: plus(ancreCpt, min(entre(4, 18))),
      };
      if (!ouvertCpt) {
        dataCpt.dateFin = plus(ancreCpt, min(dureeCpt));
        dataCpt.statutApres = 'PAYE';
      }
      await db.etapeTraitement.create({ data: dataCpt });
      compter(userCpt);
      creees++;
    }
  }
  return { creees, parUser };
}
