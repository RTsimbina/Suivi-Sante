// ─── Rapprochement ISA × Comptabilité — moteur du circuit cible ─────────────
//
// Après l'affectation au service TECHNIQUE, un dossier n'est PAS en paiement :
// il faut rapprocher deux sources de données — l'import fichier ISA
// (montantISA / referenceISA) et l'import Comptabilité (montantCompta /
// referenceCompta) — avant que la comptabilité ne passe le dossier EN_PAIEMENT.
//
// Règles (circuit cible §1) :
//   • la correspondance fiable est l'IDENTIFIANT DU DOSSIER (numeroDossier) ;
//     un montant ou un nom de prestataire seul ne constitue JAMAIS une
//     correspondance certaine ;
//   • trois issues : CORRESPONDANCE (les deux sources, montants égaux),
//     PARTIELLE (une seule source, ou montants/références qui diffèrent),
//     AUCUNE (aucune information retrouvée) ;
//   • les anomalies alimentent une LISTE DE CONTRÔLE visible par TECHNIQUE et
//     COMPTABILITÉ ; les lignes CONFIRME sont immuables (historique conservé) ;
//   • le passage EN_PAIEMENT n'est JAMAIS automatique sur un rapprochement
//     incomplet ou ambigu (garde serveur dans PATCH /api/dossiers/[id]) ;
//   • un verrou advisory PostgreSQL par dossier rend l'opération
//     re-jouable sans double rapprochement (imports répétés ou simultanés).
//
// Aucune URI de base ni secret n'est journalisé ici.
import { db } from '@/lib/db';
import { enNombre, egaux, sommer, type ValeurMontant } from '@/lib/money';
import {
  RAPPROCHEMENT_CORRESPONDANCES,
  RAPPROCHEMENT_STATUTS,
  RAPPROCHEMENT_ANOMALIES,
} from '@/lib/statuts';
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';

export type Correspondance =
  (typeof RAPPROCHEMENT_CORRESPONDANCES)[keyof typeof RAPPROCHEMENT_CORRESPONDANCES];

export interface ClassificationRapprochement {
  correspondance: Correspondance;
  anomalies: string[];
  ecart: number | null;
}

export interface DonneesRapprochement {
  montantISA?: ValeurMontant;
  referenceISA?: string | null;
  montantCompta?: ValeurMontant;
  referenceCompta?: string | null;
  /** Un rapprochement CONFIRMÉ existe déjà pour le dossier (immuable). */
  dejaConfirme?: boolean;
}

/**
 * Classifie le rapprochement d'un dossier à partir des données des DEUX
 * imports. Fonction PURE (testée sans base).
 *
 * Anomalies possibles :
 *   ISA_SANS_COMPTA     — dossier présent dans ISA mais absent de la Comptabilité
 *   COMPTA_SANS_ISA     — dossier présent en Comptabilité mais absent de l'ISA
 *   ECART_MONTANT       — montant ISA différent du montant comptable
 *   REFERENCE_DIFFERENTE— référence ISA ≠ référence comptable (les deux connues)
 *   DEJA_TRAITE         — import/rapprochement déjà traité (ligne CONFIRME)
 */
export function classifierRapprochement(d: DonneesRapprochement): ClassificationRapprochement {
  const isa = enNombre(d.montantISA ?? null);
  const compta = enNombre(d.montantCompta ?? null);
  const refISA = (d.referenceISA ?? '').trim() || null;
  const refCompta = (d.referenceCompta ?? '').trim() || null;
  const anomalies: string[] = [];
  if (d.dejaConfirme) anomalies.push(RAPPROCHEMENT_ANOMALIES.DEJA_TRAITE);

  let correspondance: Correspondance;
  let ecart: number | null = null;

  if (isa !== null && compta !== null) {
    ecart = isa - compta;
    if (egaux(isa, compta)) {
      correspondance = RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE;
    } else {
      correspondance = RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE;
      anomalies.push(RAPPROCHEMENT_ANOMALIES.ECART_MONTANT);
    }
    // Références différentes = écart de traçabilité, PAS une correspondance
    // certaine : la ligne passe en liste de contrôle même si les montants égalent.
    if (refISA && refCompta && refISA !== refCompta) {
      anomalies.push(RAPPROCHEMENT_ANOMALIES.REFERENCE_DIFFERENTE);
      if (correspondance === RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE) {
        correspondance = RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE;
      }
    }
  } else if (isa !== null && compta === null) {
    correspondance = RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE;
    anomalies.push(RAPPROCHEMENT_ANOMALIES.ISA_SANS_COMPTA);
  } else if (isa === null && compta !== null) {
    correspondance = RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE;
    anomalies.push(RAPPROCHEMENT_ANOMALIES.COMPTA_SANS_ISA);
  } else {
    correspondance = RAPPROCHEMENT_CORRESPONDANCES.AUCUNE;
  }

  return { correspondance, anomalies, ecart };
}

export interface ResultatRapprochementDossier {
  dossierId: string;
  numeroDossier: string;
  statutAvant: string;
  correspondance: Correspondance;
  anomalies: string[];
  ecart: number | null;
  montantISA: number | null;
  montantCompta: number | null;
  statutRapprochement: string;
  statutApres: string | null;
  message: string;
}

export interface RapportRapprochement {
  analysees: number;
  correspondances: number;
  partielles: number;
  aucune: number;
  passageEnPaiement: number;
  dejaConfirmees: number;
  resultats: ResultatRapprochementDossier[];
}

/**
 * Exécute le rapprochement ISA × Comptabilité pour les dossiers demandés
 * (ou, à défaut, pour tous les dossiers ayant au moins une source de données
 * et non déjà rapprochés/confirnés). Chaque dossier est traité sous verrou
 * advisory de transaction (pg_advisory_xact_lock) : deux exécutions
 * simultanées — ou deux imports rejoués — se sérialisent, la seconde relit
 * l'état à jour et met à jour la ligne PROPOSE existante au lieu d'en créer
 * une seconde (aucun double rapprochement, aucune double consommation).
 *
 * Le passage EN_PAIEMENT automatique n'intervient QUE si :
 *   dossier EN_COMPTABILITE + correspondance CORRESPONDANCE + zéro anomalie.
 * Toute autre issue reste PROPOSE dans la liste de contrôle.
 */
export async function executerRapprochement(opts: {
  dossierIds?: string[];
  userId?: string | null;
}): Promise<RapportRapprochement> {
  // Périmètre : dossiers explicitement demandés, sinon tous les dossiers qui
  // portent au moins une des deux sources (ISA ou Comptabilité) et qui ne
  // sont pas terminés.
  const dossiers = await db.dossier.findMany({
    where: opts.dossierIds?.length
      ? { id: { in: opts.dossierIds } }
      : {
          OR: [{ montantISA: { not: null } }, { montantCompta: { not: null } }],
          statut: { in: ['VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'] },
        },
    select: {
      id: true,
      numeroDossier: true,
      statut: true,
      societeId: true,
      prestataireId: true,
      montantISA: true,
      referenceISA: true,
      montantCompta: true,
      referenceCompta: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  const rapport: RapportRapprochement = {
    analysees: 0,
    correspondances: 0,
    partielles: 0,
    aucune: 0,
    passageEnPaiement: 0,
    dejaConfirmees: 0,
    resultats: [],
  };

  for (const dossier of dossiers) {
    const resultat = await db.$transaction(async (tx) => {
      // Verrou advisory de transaction par dossier : les exécutions
      // simultanées se sérialisent sur ce dossier précis.
      await tx.$queryRaw`SELECT 1 AS verrou FROM pg_advisory_xact_lock(hashtext(${dossier.id})) AS t`;

      // Relecture SOUS VERROU : l'état peut avoir changé depuis la sélection.
      const frais = await tx.dossier.findUnique({
        where: { id: dossier.id },
        select: {
          id: true,
          numeroDossier: true,
          statut: true,
          societeId: true,
          prestataireId: true,
          montantISA: true,
          referenceISA: true,
          montantCompta: true,
          referenceCompta: true,
          historique: true,
        },
      });
      if (!frais) return null;

      const confirme = await tx.rapprochementLigne.findFirst({
        where: { dossierId: frais.id, statutRapprochement: RAPPROCHEMENT_STATUTS.CONFIRME },
        orderBy: { date: 'desc' },
      });

      const { correspondance, anomalies, ecart } = classifierRapprochement({
        montantISA: frais.montantISA,
        referenceISA: frais.referenceISA,
        montantCompta: frais.montantCompta,
        referenceCompta: frais.referenceCompta,
        dejaConfirme: !!confirme,
      });

      const statutRapprochement =
        correspondance === RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE && anomalies.length === 0
          ? RAPPROCHEMENT_STATUTS.CONFIRME
          : RAPPROCHEMENT_STATUTS.PROPOSE;

      const criteres = JSON.stringify({
        numeroDossier: frais.numeroDossier,
        societeId: frais.societeId,
        prestataireId: frais.prestataireId,
        referenceISA: frais.referenceISA,
        referenceCompta: frais.referenceCompta,
      });

      // Upsert de la ligne PROPOSE (une seule par dossier — ré-exécution =
      // mise à jour, jamais de doublon) ; les lignes CONFIRME ne sont jamais
      // réécrites (historique des rapprochements préservé). L'atomicité est
      // garantie par le verrou advisory ci-dessus.
      // Dernière ligne TOUTE STATUTS confondus : si un rapprochement CONFIRMÉ
      // existe déjà (immuable), on n'en crée PAS de nouvelle — l'anomalie
      // DEJA_TRAITE est portée par la classification et le doublon concurrent
      // (exécution simultanée, verrou sérialisé) ne crée jamais de 2e ligne.
      const ligneExistante = await tx.rapprochementLigne.findFirst({
        where: { dossierId: frais.id },
        orderBy: { date: 'desc' },
      });

      const donneesLigne = {
        correspondance,
        criteres,
        montantISA: frais.montantISA,
        montantCompta: frais.montantCompta,
        ecart: ecart === null ? null : Math.round(ecart * 100) / 100,
        referenceISA: frais.referenceISA,
        referenceCompta: frais.referenceCompta,
        anomalies: JSON.stringify(anomalies),
        statutRapprochement,
        determinePar: opts.userId || 'AUTO',
        date: new Date(),
      };

      const ligneFinale = ligneExistante?.statutRapprochement === RAPPROCHEMENT_STATUTS.CONFIRME
        ? ligneExistante // immuable — réutilisée pour la trace, jamais réécrite
        : ligneExistante
          ? await tx.rapprochementLigne.update({ where: { id: ligneExistante.id }, data: donneesLigne })
          : await tx.rapprochementLigne.create({
              data: { ...donneesLigne, dossierId: frais.id },
            });

      // ─── Transition EN_PAIEMENT — uniquement si conforme ──────────────────
      let statutApres: string | null = null;
      if (
        frais.statut === 'EN_COMPTABILITE' &&
        correspondance === RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE &&
        anomalies.length === 0
      ) {
        await tx.dossier.update({
          where: { id: frais.id },
          data: {
            statut: 'EN_PAIEMENT',
            dateRapprochement: new Date(),
            rapprochementPar: opts.userId || 'AUTO',
            ecartRapprochement: ecart === null ? null : Math.round(ecart * 100) / 100,
            historique: serialiserHistoriqueRapprochement({
              historique: frais.historique,
              statutPrecedent: frais.statut,
              statut: 'EN_PAIEMENT',
              ligneId: ligneFinale.id,
              userId: opts.userId || 'AUTO',
            }),
          },
        });
        await tx.rapprochementLigne.update({
          where: { id: ligneFinale.id },
          data: { statutDossierApres: 'EN_PAIEMENT' },
        });
        statutApres = 'EN_PAIEMENT';
      } else if (
        frais.statut === 'EN_COMPTABILITE' ||
        anomalies.length > 0 ||
        correspondance !== RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE
      ) {
        // Rapprochement non concluant : le dossier reste EN_COMPTABILITE,
        // la ligne reste PROPOSE (liste de contrôle) — aucune transition.
        statutApres = null;
      }

      return {
        dossierId: frais.id,
        numeroDossier: frais.numeroDossier,
        statutAvant: frais.statut,
        correspondance,
        anomalies,
        ecart,
        montantISA: enNombre(frais.montantISA),
        montantCompta: enNombre(frais.montantCompta),
        statutRapprochement,
        statutApres,
        message: messageRapprochement(correspondance, anomalies, statutApres),
      };
    }).catch((e) => {
      console.error(`Rapprochement : échec du dossier ${dossier.id}`, e);
      return null;
    });

    if (!resultat) continue;
    rapport.analysees++;
    if (resultat.correspondance === RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE) rapport.correspondances++;
    else if (resultat.correspondance === RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE) rapport.partielles++;
    else rapport.aucune++;
    if (resultat.statutRapprochement === RAPPROCHEMENT_STATUTS.CONFIRME && resultat.anomalies.includes(RAPPROCHEMENT_ANOMALIES.DEJA_TRAITE)) {
      rapport.dejaConfirmees++;
    }
    if (resultat.statutApres === 'EN_PAIEMENT') rapport.passageEnPaiement++;
    rapport.resultats.push(resultat);
  }

  return rapport;
}

/** Message lisible par ligne de rapport (aucune donnée sensible). */
function messageRapprochement(
  correspondance: Correspondance,
  anomalies: string[],
  statutApres: string | null,
): string {
  if (correspondance === RAPPROCHEMENT_CORRESPONDANCES.CORRESPONDANCE && anomalies.length === 0) {
    return statutApres === 'EN_PAIEMENT'
      ? 'Correspondance ISA × Comptabilité confirmée — dossier passé EN_PAIEMENT.'
      : 'Correspondance confirmée — dossier déjà en paiement.';
  }
  if (correspondance === RAPPROCHEMENT_CORRESPONDANCES.PARTIELLE) {
    return `Correspondance partielle (${anomalies.join(', ') || 'écart'}) — vérification manuelle requise avant EN_PAIEMENT.`;
  }
  return 'Aucune correspondance ISA × Comptabilité — liste de contrôle.';
}

/**
 * Construit l'entrée d'historique dossier pour un passage EN_PAIEMENT par
 * rapprochement, en réutilisant le schéma canonique (validerEntreeHistorique).
 */
function serialiserHistoriqueRapprochement(p: {
  historique: string;
  statutPrecedent: string;
  statut: string;
  ligneId: string;
  userId: string;
}): string {
  const courant = parserHistorique(p.historique);
  const entree = validerEntreeHistorique({
    date: new Date().toISOString(),
    statut: p.statut,
    statutPrecedent: p.statutPrecedent,
    commentaire: `EN_PAIEMENT — rapprochement ISA × Comptabilité confirmé (ligne ${p.ligneId})`,
    ...(p.userId !== 'AUTO' ? { userId: p.userId } : {}),
  });
  return serialiserHistorique([...courant, entree]);
}

/**
 * Confirme manuellement un rapprochement PROPOSE (vérification humaine).
 * Une justification est OBLIGATOIRE ; la ligne devient CONFIRME (immuable) ;
 * l'opération est journalisée (audit réalisé par la route appelante).
 */
export async function confirmerRapprochement(opts: {
  ligneId: string;
  userId: string;
  justification: string;
}): Promise<{ ok: true; dossierId: string; statutDossier: string | null } | { ok: false; erreur: string; status: number }> {
  const ligne = await db.rapprochementLigne.findUnique({
    where: { id: opts.ligneId },
    include: { dossier: { select: { id: true, statut: true, numeroDossier: true } } },
  });
  if (!ligne) return { ok: false, erreur: 'Ligne de rapprochement introuvable.', status: 404 };
  if (ligne.statutRapprochement !== RAPPROCHEMENT_STATUTS.PROPOSE) {
    return { ok: false, erreur: 'Seule une ligne PROPOSE peut être confirmée (les lignes CONFIRME sont immuables).', status: 409 };
  }
  if (!opts.justification || !opts.justification.trim()) {
    return { ok: false, erreur: 'Une justification écrite est obligatoire pour confirmer un rapprochement partiel.', status: 400 };
  }

  try {
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS verrou FROM pg_advisory_xact_lock(hashtext(${ligne.dossierId})) AS t`;
      // Re-lecture sous verrou : la ligne peut avoir changé (exécution concurrente).
      const actuelle = await tx.rapprochementLigne.findUnique({ where: { id: opts.ligneId } });
      if (!actuelle || actuelle.statutRapprochement !== RAPPROCHEMENT_STATUTS.PROPOSE) {
        throw new Error('RAPPROCHEMENT_NON_PROPOSE');
      }
      await tx.rapprochementLigne.update({
        where: { id: opts.ligneId },
        data: {
          statutRapprochement: RAPPROCHEMENT_STATUTS.CONFIRME,
          confirmationParId: opts.userId,
          confirmationLe: new Date(),
          justificationConfirmation: opts.justification.trim(),
        },
      });
      // Mise à jour de la trace de rapprochement sur le dossier (pas de
      // transition de statut ici : le passage EN_PAIEMENT reste un acte
      // explicite de la comptabilité via PATCH, garde serveur).
      await tx.dossier.update({
        where: { id: ligne.dossierId },
        data: {
          dateRapprochement: new Date(),
          rapprochementPar: opts.userId,
          ecartRapprochement: ligne.ecart === null ? null : enNombre(ligne.ecart),
        },
      });
    });
  } catch (e) {
    if (e instanceof Error && e.message === 'RAPPROCHEMENT_NON_PROPOSE') {
      return {
        ok: false,
        erreur: 'La ligne a déjà été traitée par une opération simultanée — rechargez la liste de contrôle.',
        status: 409,
      };
    }
    throw e;
  }

  const statutDossier = (await db.dossier.findUnique({
    where: { id: ligne.dossierId },
    select: { statut: true },
  }))?.statut ?? null;
  return { ok: true, dossierId: ligne.dossierId, statutDossier };
}

/** Somme de contrôle du rapport (testée). */
export function totalMontantsRapproches(r: RapportRapprochement): number {
  return sommer(r.resultats.map((x) => x.montantCompta ?? 0)).toNumber();
}
