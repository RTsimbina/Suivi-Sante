import { NextRequest, NextResponse } from "next/server";
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { readExcelRows } from "@/lib/excel";
import { MOYEN_PAIEMENT_VALEURS, normaliserMoyenPaiement } from '@/lib/referentiels';
import { enNombre, superieurA } from "@/lib/money";

import { verifierPlafondAnnuel } from "@/lib/plafond-check";
import { parseFormData } from "@/lib/validation/parse";
import { importFichierSeulSchema } from "@/lib/validation";

/**
 * Import SAGE Comptabilité
 *
 * Importe les données de paiement depuis un export SAGE.
 * Le fichier SAGE contient généralement les règlements effectués :
 * numéro de dossier, montant payé, date de paiement, référence de pièce, mode de règlement.
 *
 * Colonnes attendues (noms SAGE typiques) :
 *   NumeroDossier / N° Dossier / NoPiece        (obligatoire)
 *   MontantPaye / Montant / NetAPayer          (nombre)
 *   DatePaiement / Date / DateEcheance          (date)
 *   ReferencePaiement / RefPiece / RefReglement (texte)
 *   ReferenceCompta / RefCompta / PieceCompta   (référence comptable du rapprochement)
 *   MoyenPaiement / ModeReglement / TypeReglement
 *   CompteGeneral / Journal                     (pour traçabilité)
 *   StatutPaiement                             (optionnel, INFORMATIF — ignoré avec avertissement)
 *
 * Circuit cible §1/§7 — Garanties d'intégrité :
 *   1. AUCUN statut ne provient de l'import : l'ancien auto-statut
 *      (montant+date → PAYE, sinon EN_PAIEMENT) est supprimé. Une colonne
 *      Statut du fichier est ignorée avec avertissement précis. La seule
 *      transition posée est VALIDE → EN_COMPTABILITE (prise en charge
 *      comptable de la donnée) ; EN_PAIEMENT dépend du rapprochement ISA ×
 *      Comptabilité CONFIRMÉ, PAYE d'une confirmation comptable avec preuve ;
 *   2. RAPPROCHEMENT : le fichier alimente montantCompta + referenceCompta —
 *      la matière première du rapprochement ISA × Comptabilité (lib/
 *      rapprochement.ts) ;
 *   3. PLAFONDS : toute ligne qui pose montantPaye passe verifierPlafondAnnuel
 *      (ASSURE_INACTIF / PLAFOND_ACTE_ATTEINT / PLAFOND_GLOBAL_ATTEINT /
 *      MONTANT_DEPASSE_RELIQUAT → ligne REFUSÉE avec motif exact) ;
 *   4. TRANSACTION : toutes les écritures (dossiers + ImportHistorique +
 *      ImportDossier) s'exécutent dans UNE transaction — un échec matériel
 *      annule TOUT (aucun fichier à moitié importé) ; les refus métier sont
 *      décidés AVANT écriture et restent explicites dans le rapport ;
 *   5. AUCUNE modification silencieuse : chaque ligne est reportée
 *      (SUCCES / ERREUR / IGNOREE) avec son motif exact.
 */

const VALID_STATUTS = ["RECU", "EN_ANALYSE", "VALIDE", "EN_COMPTABILITE", "EN_PAIEMENT", "PAYE", "REJETE"];
const VALID_MOYENS = MOYEN_PAIEMENT_VALEURS;

/** Motifs de plafond BLOQUANTS (alignés sur /api/import — BIZ-7). */
const MOTIFS_PLAFOND_BLOQUANTS = ['ASSURE_INACTIF', 'PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'MONTANT_DEPASSE_RELIQUAT'];

interface Anomalie {
  ligne: number;
  type: "erreur" | "avertissement";
  champ: string;
  message: string;
}

interface LigneResultat {
  numeroLigne: number;
  numeroDossier: string;
  statut: "SUCCES" | "ERREUR" | "IGNOREE";
  erreur: string | null;
  details: string;
}

/** Une écriture validée prête pour la transaction. */
interface EcritureValide {
  numeroDossier: string;
  updateData: Record<string, unknown>;
  historique: string;
}

/**
 * Normalise les noms de colonnes SAGE vers nos clés internes.
 * SAGE utilise souvent des noms spécifiques selon la version et la config.
 */
function extraireChamp(row: Record<string, unknown>, ...candidates: string[]): unknown {
  for (const c of candidates) {
    if (row[c] !== undefined && row[c] !== null && String(row[c]).trim() !== "") return row[c];
  }
  return undefined;
}

export async function POST(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    // ─── Validation Zod du formulaire (fichier Excel requis, taille, ext.) ──
    const parsed = await parseFormData(request, importFichierSeulSchema);
    if (!parsed.success) return parsed.response;
    const file = parsed.data.file;

    const ALLOWED_MIME = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
    ];
    if (!ALLOWED_MIME.includes(file.type)) {
      return NextResponse.json({ erreur: "Format invalide. Utilisez .xlsx ou .xls" },
        { status: 400 }
      );
    }

    // Lecture du fichier
    const buffer = Buffer.from(await file.arrayBuffer());
    const { rows } = await readExcelRows(buffer);

    if (rows.length === 0) {
      return NextResponse.json({ erreur: "Le fichier est vide (aucune ligne de données)" }, { status: 400 });
    }

    const anomalies: Anomalie[] = [];
    const resultats: LigneResultat[] = [];
    let nbIgnorees = 0;
    let totalMontant = 0;

    // ─── PHASE 1 — Validation complète SANS écriture ─────────────────────────
    // Chaque ligne est soit VALIDÉE (écriture préparée), soit REFUSÉE avec un
    // motif exact (rapport). Aucune écriture partielle n'est possible.
    const ecritures: EcritureValide[] = [];
    let nbSucces = 0;
    let nbErreurs = 0;

    // Charger tous les numéros de dossier existants pour le matching rapide
    const existingDossiers = await db.dossier.findMany({
      select: {
        id: true, numeroDossier: true, statut: true, montantPaye: true, montantReclame: true,
        montantValide: true, montantCompta: true, historique: true, assureId: true, societeId: true,
        typeDossier: true, dateSoins: true, dateReception: true,
      },
    });
    const dossierMap = new Map(existingDossiers.map((d) => [d.numeroDossier, d]));

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const ligneNum = i + 2;

      // Extraction du numéro de dossier — plusieurs noms possibles venant de SAGE
      const numeroDossier = String(
        extraireChamp(
          row,
          "NumeroDossier",
          "numeroDossier",
          "N° Dossier",
          "NoDossier",
          "No Dossier",
          "NoPiece",
          "N° Pièce",
          "RefDossier",
          "ReferenceDossier",
          "Réf Dossier"
        ) || ""
      ).trim();

      if (!numeroDossier) {
        anomalies.push({
          ligne: ligneNum,
          type: "erreur",
          champ: "NumeroDossier",
          message: "Numéro de dossier manquant",
        });
        nbErreurs++;
        resultats.push({
          numeroLigne: ligneNum,
          numeroDossier: "(vide)",
          statut: "ERREUR",
          erreur: "Numéro de dossier manquant",
          details: JSON.stringify(row),
        });
        continue;
      }

      // Vérification existence du dossier
      const existing = dossierMap.get(numeroDossier);
      if (!existing) {
        anomalies.push({
          ligne: ligneNum,
          type: "avertissement",
          champ: "NumeroDossier",
          message: `Dossier ${numeroDossier} non trouvé en base — ignoré`,
        });
        nbIgnorees++;
        resultats.push({
          numeroLigne: ligneNum,
          numeroDossier,
          statut: "IGNOREE",
          erreur: null,
          details: "Dossier absent de la base de données",
        });
        continue;
      }

      // Extraction des champs SAGE
      const montantPayeRaw = extraireChamp(row, "MontantPaye", "montantPaye", "Montant Payé", "Montant", "NetAPayer", "Net à Payer", "MontantReglement");
      const datePaiementRaw = extraireChamp(row, "DatePaiement", "datePaiement", "Date Paiement", "Date", "DateEcheance", "DateEcriture", "Date Écriture");
      const refPaiementRaw = extraireChamp(row, "ReferencePaiement", "referencePaiement", "Référence", "Reference", "RefPiece", "Ref Pièce", "RefReglement", "N° Pièce", "NoPiece");
      const moyenPaiementRaw = extraireChamp(row, "MoyenPaiement", "moyenPaiement", "Moyen", "ModeReglement", "Mode Règlement", "TypeReglement", "Type Règlement", "LibelleReglement");
      const statutPaiementRaw = extraireChamp(row, "StatutPaiement", "statutPaiement", "Statut", "Etat");
      const refComptaRaw = extraireChamp(row, "ReferenceCompta", "referenceCompta", "RéférenceCompta", "RefCompta", "PieceCompta");
      const compteGeneral = String(extraireChamp(row, "CompteGeneral", "compteGeneral", "Compte", "Journal") || "").trim();

      // Parsing montant
      let montantPaye: number | undefined;
      if (montantPayeRaw !== undefined) {
        const parsed = parseFloat(String(montantPayeRaw).replace(/\s/g, "").replace(",", "."));
        if (!isNaN(parsed) && parsed >= 0) {
          montantPaye = parsed;
          if (parsed > 1_000_000_000) {
            anomalies.push({
              ligne: ligneNum,
              type: "avertissement",
              champ: "MontantPaye",
              message: `Montant très élevé : ${parsed.toLocaleString("fr-FR")} Ar`,
            });
          }
        } else {
          anomalies.push({
            ligne: ligneNum,
            type: "avertissement",
            champ: "MontantPaye",
            message: `Montant non parsable "${montantPayeRaw}"`,
          });
        }
      }

      // Parsing date
      let datePaiement: Date | undefined;
      if (datePaiementRaw !== undefined) {
        if (datePaiementRaw instanceof Date) {
          datePaiement = datePaiementRaw;
        } else {
          const str = String(datePaiementRaw);
          // Essayer le format SAGE DD/MM/YYYY
          const match = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
          if (match) {
            const day = parseInt(match[1], 10);
            const month = parseInt(match[2], 10) - 1;
            const year = parseInt(match[3], 10);
            const fullYear = year < 100 ? 2000 + year : year;
            const d = new Date(fullYear, month, day);
            if (!isNaN(d.getTime())) datePaiement = d;
          }
          if (!datePaiement) {
            const d = new Date(str);
            if (!isNaN(d.getTime())) datePaiement = d;
          }
          if (!datePaiement) {
            anomalies.push({
              ligne: ligneNum,
              type: "avertissement",
              champ: "DatePaiement",
              message: `Date non reconnue "${str}"`,
            });
          }
        }
      }

      const refPaiement = refPaiementRaw !== undefined ? String(refPaiementRaw).trim() : undefined;

      // Normalisation moyen de paiement
      let moyenPaiement: string | undefined;
      if (moyenPaiementRaw !== undefined) {
        const normalized = String(moyenPaiementRaw).trim().toUpperCase().replace(/[\s-]/g, "_");
        // Normalisation centralisée — alias SAGE inclus (ESPECE, CHQ, VB, CARTTE…)
        const canonique = normaliserMoyenPaiement(normalized);
        moyenPaiement = VALID_MOYENS.includes(canonique) ? canonique : undefined;
        if (!moyenPaiement && String(moyenPaiementRaw).trim()) {
          anomalies.push({
            ligne: ligneNum,
            type: "avertissement",
            champ: "MoyenPaiement",
            message: `Moyen de paiement "${moyenPaiementRaw}" non reconnu`,
          });
        }
      }

      // Validation du statut explicite du fichier (INFORMATIF uniquement)
      let statutFichier: string | undefined;
      if (statutPaiementRaw !== undefined) {
        const s = String(statutPaiementRaw).trim().toUpperCase();
        if (VALID_STATUTS.includes(s)) {
          statutFichier = s;
        } else if (s) {
          anomalies.push({
            ligne: ligneNum,
            type: "avertissement",
            champ: "StatutPaiement",
            message: `Statut "${s}" non reconnu`,
          });
        }
      }

      // ─── Circuit cible §7 : AUCUN statut ne provient d'un import ───────────
      // « Aucun statut ne doit être attribué uniquement parce qu'un fichier a
      // été importé » : l'ancien auto-statut (montant+date → PAYE, sinon
      // EN_PAIEMENT) est SUPPRIMÉ. Le passage EN_PAIEMENT dépend du
      // rapprochement ISA × Comptabilité CONFIRMÉ (verrou serveur dans le
      // PATCH) ; PAYE d'une confirmation comptable explicite avec preuve.
      if (statutFichier && statutFichier !== existing.statut) {
        anomalies.push({
          ligne: ligneNum,
          type: "avertissement",
          champ: "StatutPaiement",
          message: `[STATUT] Colonne statut ignorée (aucun statut n'est posé par un import — circuit cible). Statut du dossier conservé : ${existing.statut}.`,
        });
      }

      // Construction de la mise à jour
      const updateData: Record<string, unknown> = {};
      const changements: string[] = [];

      if (montantPaye !== undefined) {
        updateData.montantPaye = montantPaye;
        totalMontant += montantPaye;
        changements.push(`MontantPayé: ${existing.montantPaye || 0} → ${montantPaye}`);
        // ─── Circuit cible §1 : donnée COMPTABILITÉ du rapprochement ──────────
        updateData.montantCompta = montantPaye;
        changements.push(`MontantCompta: ${existing.montantCompta || 0} → ${montantPaye}`);
      }

      const refCompta = refComptaRaw !== undefined ? String(refComptaRaw).trim() : '';
      if (refCompta) {
        updateData.referenceCompta = refCompta;
        changements.push(`RéfCompta: ${refCompta}`);
      }

      if (datePaiement) {
        updateData.datePaiement = datePaiement;
        changements.push(`DatePaiement: ${datePaiement.toLocaleDateString("fr-FR")}`);
      }

      if (refPaiement) {
        updateData.referencePaiement = refPaiement;
        changements.push(`RéfPaiement: ${refPaiement}`);
      }

      if (moyenPaiement) {
        updateData.moyenPaiement = moyenPaiement;
        changements.push(`Moyen: ${moyenPaiement}`);
      }

      if (compteGeneral) {
        changements.push(`Compte SAGE: ${compteGeneral}`);
      }

      // ─── Circuit cible : prise en charge comptable ──────────────────────────
      // Un dossier VALIDÉ (affecté au service TECHNIQUE, traité) dont les
      // données comptables arrivent passe EN_COMPTABILITE : c'est la preuve
      // qu'il est « pris en charge dans le processus comptable » (circuit
      // §1.2). Transition VALIDE → EN_COMPTABILITE de la matrice, exécutée
      // avec le rôle de l'opérateur de l'import (COMPTABILITE / ADMINISTRATEUR).
      // Le passage EN_PAIEMENT suivant reste CONDITIONNÉ au rapprochement.
      if (existing.statut === "VALIDE") {
        updateData.statut = "EN_COMPTABILITE";
        changements.push("Statut: VALIDE → EN_COMPTABILITE (prise en charge comptable)");
      }

      if (changements.length === 0) {
        nbIgnorees++;
        resultats.push({
          numeroLigne: ligneNum,
          numeroDossier,
          statut: "IGNOREE",
          erreur: null,
          details: "Aucune donnée exploitable",
        });
        continue;
      }

      // ─── BUG-003 : contrôle de PLAFOND sur la ligne (BIZ-7) ──────────────
      // Ancien comportement : montantPaye écrit sans aucun contrôle.
      if (montantPaye !== undefined && existing.assureId && existing.societeId) {
        const plafond = await verifierPlafondAnnuel({
          assureId: existing.assureId,
          societeId: existing.societeId,
          typeActe: existing.typeDossier,
          montantDemande: montantPaye,
          excludeDossierId: existing.id,
          datePrestation: existing.dateSoins ?? existing.dateReception,
          dateReception: existing.dateReception,
        });
        if (!plafond.autorise && MOTIFS_PLAFOND_BLOQUANTS.includes(plafond.raison)) {
          nbErreurs++;
          anomalies.push({
            ligne: ligneNum,
            type: "erreur",
            champ: "PLAFOND",
            message: `[PLAFOND] Ligne refusée : ${plafond.message} (raison: ${plafond.raison})`,
          });
          resultats.push({
            numeroLigne: ligneNum,
            numeroDossier,
            statut: "ERREUR",
            erreur: `Plafond dépassé (${plafond.raison})`,
            details: JSON.stringify(row),
          });
          continue;
        }
      }

      // Validation: montant payé ne doit pas dépasser le montant validé
      if (montantPaye !== undefined && existing.montantValide !== null && existing.montantValide !== undefined) {
        if (superieurA(montantPaye, existing.montantValide.mul(1.05))) { // Tolérance 5% (comparaison exacte — plan P3)
          anomalies.push({
            ligne: ligneNum,
            type: "avertissement",
            champ: "MontantPaye",
            message: `Montant payé (${montantPaye.toLocaleString("fr-FR")} Ar) dépasse le montant validé (${enNombre(existing.montantValide)?.toLocaleString("fr-FR")} Ar) de plus de 5%`,
          });
          // On n'empêche pas l'import mais on alerte (tracé dans le rapport)
        }
      }

      // Mise à jour de l'historique du dossier (champ JSON string)
      // P3 : forme canonique {date, statut, commentaire, auteur} — l'ancien
      // bloc {action, utilisateur, details} violait la structure typée ;
      // le statut du dossier au moment de l'entrée est conservé.
      const historiqueEntry = {
        date: new Date().toISOString(),
        statut: existing.statut || 'IMPORT_SAGE',
        commentaire: `[IMPORT_SAGE] ${changements.join("; ")}`,
        auteur: 'Import SAGE Comptabilité',
      };
      const historiqueArr: unknown[] = parserHistorique(existing.historique);
      historiqueArr.push(validerEntreeHistorique(historiqueEntry));

      ecritures.push({
        numeroDossier,
        updateData: { ...updateData, source: "SAGE" },
        historique: serialiserHistorique(historiqueArr),
      });
      resultats.push({
        numeroLigne: ligneNum,
        numeroDossier,
        statut: "SUCCES",
        erreur: null,
        details: changements.join("; "),
      });
      nbSucces++;
    }

    // ─── PHASE 2 — Écriture ATOMIQUE (une seule transaction) ─────────────────
    // Dossiers + ImportHistorique + ImportDossier committent ENSEMBLE : un
    // échec matériel (contrainte, perte de connexion) annule TOUT — aucun
    // fichier à moitié importé, aucun rapport incohérent avec les données.
    const lignesImport = resultats.map((r) => ({
      numeroLigne: r.numeroLigne,
      statutImport: r.statut,
      erreur: r.erreur,
      donnees: JSON.stringify({ numeroDossier: r.numeroDossier, details: r.details }),
    }));

    const historique = await db.$transaction(
      async (tx) => {
        const importHist = await tx.importHistorique.create({
          data: {
            source: "SAGE",
            nomFichier: file.name,
            nbLignes: rows.length,
            nbSucces,
            nbErreurs,
            rapport: JSON.stringify(anomalies),
          },
        });

        for (const e of ecritures) {
          await tx.dossier.update({
            where: { numeroDossier: e.numeroDossier },
            data: { ...e.updateData, historique: e.historique },
          });
        }

        if (lignesImport.length > 0) {
          await tx.importDossier.createMany({
            data: lignesImport.map((l) => ({ ...l, importId: importHist.id })),
          });
        }

        return importHist;
      },
      // Fichiers de règlements mensuels : délai étendu pour l'ensemble des
      // écritures (défaut Prisma 5 s trop court pour un gros fichier).
      { timeout: 60_000, maxWait: 10_000 }
    );

    return NextResponse.json({
      importId: historique.id,
      source: "SAGE",
      nomFichier: file.name,
      nbLignes: rows.length,
      nbSucces,
      nbErreurs,
      nbIgnorees,
      totalMontantImporte: totalMontant,
      tauxSucces: rows.length > 0 ? Math.round((nbSucces / rows.length) * 100) : 0,
      anomalies: anomalies.slice(0, 50),
    });
  } catch (error) {
    console.error("[Import SAGE] Erreur:", error);
    return NextResponse.json({ erreur: "Erreur lors de l'importation SAGE" }, { status: 500 });
  }
}
