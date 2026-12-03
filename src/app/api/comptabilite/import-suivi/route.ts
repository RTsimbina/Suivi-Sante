import { NextRequest, NextResponse } from "next/server";
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { readExcelRows } from "@/lib/excel";
import { MOYEN_PAIEMENT_VALEURS, normaliserMoyenPaiement } from '@/lib/referentiels';

import { verifierPlafondAnnuel } from "@/lib/plafond-check";
import { parseFormData } from "@/lib/validation/parse";
import { importFichierSeulSchema } from "@/lib/validation";

/**
 * Import Suivi Comptabilité (Excel)
 *
 * Met à jour les dossiers existants avec les données de suivi comptabilité :
 * statut, montant payé, date de paiement, référence de paiement, moyen de paiement.
 *
 * Colonnes attendues :
 *   NumeroDossier (obligatoire)
 *   Statut              — RECU, EN_ANALYSE, VALIDE, EN_COMPTABILITE, EN_PAIEMENT, PAYE, REJETE
 *   MontantPaye         — montant payé (nombre)
 *   DatePaiement        — date de paiement (DD/MM/YYYY ou format Excel)
 *   ReferencePaiement   — référence / numéro de pièce comptable
 *   MoyenPaiement       — VIREMENT, CHEQUE, ESPECES, PRELEVEMENT (alias normalisés)
 *   ReferenceCompta     — référence comptable du rapprochement ISA × Comptabilité
 *   Observations        — notes libres
 *
 * Circuit cible §1/§7 — Garanties d'intégrité :
 *   1. AUCUN statut ne provient de l'import : la colonne Statut du fichier est
 *      ignorée avec avertissement précis (l'ancien comportement appliquait le
 *      statut via la matrice — désormais aucun statut n'est posé par un
 *      import). La seule transition posée est VALIDE → EN_COMPTABILITE (prise
 *      en charge comptable) ; EN_PAIEMENT dépend du rapprochement ISA ×
 *      Comptabilité CONFIRMÉ, PAYE d'une confirmation comptable avec preuve ;
 *   2. RAPPROCHEMENT : le fichier alimente montantCompta + referenceCompta ;
 *   3. PLAFONDS : toute ligne qui pose montantPaye passe verifierPlafondAnnuel
 *      — motif bloquant → ligne REFUSÉE avec le motif exact (ancien
 *      comportement : écriture sans aucun contrôle) ;
 *   4. TRANSACTION : dossiers + ImportHistorique + ImportDossier dans UNE
 *      transaction (échec matériel → annulation TOTALE, jamais de fichier à
 *      moitié importé) ; les refus métier sont décidés AVANT toute écriture ;
 *   5. AUCUNE modification silencieuse : chaque ligne reportée avec son motif.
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
      return NextResponse.json({ erreur: "Format de fichier invalide. Utilisez .xlsx ou .xls" }, { status: 400 });
    }

    // Lecture du fichier Excel
    const buffer = Buffer.from(await file.arrayBuffer());
    const { rows } = await readExcelRows(buffer);

    if (rows.length === 0) {
      return NextResponse.json({ erreur: "Le fichier est vide (aucune ligne de données)" }, { status: 400 });
    }

    const anomalies: Anomalie[] = [];
    const resultats: LigneResultat[] = [];
    let nbIgnorees = 0;
    let nbSucces = 0;
    let nbErreurs = 0;

    // ─── PHASE 1 — Validation complète SANS écriture ─────────────────────────
    // Chargement en une requête (remplace le findUnique N+1 de l'ancien code)
    // des champs nécessaires au matching, à l'historique et au contrôle de
    // plafond.
    const existingDossiers = await db.dossier.findMany({
      select: {
        id: true, numeroDossier: true, statut: true, montantPaye: true,
        montantCompta: true,
        datePaiement: true, referencePaiement: true, moyenPaiement: true,
        historique: true, assureId: true, societeId: true,
        typeDossier: true, dateSoins: true, dateReception: true,
      },
    });
    const dossierMap = new Map(existingDossiers.map((d) => [d.numeroDossier, d]));

    const ecritures: EcritureValide[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const ligneNum = i + 2; // Numéro de ligne Excel (1-indexé + en-tête)

      // Extraction du numéro de dossier (champ obligatoire)
      const numeroDossier = String(
        row["NumeroDossier"] || row["numeroDossier"] || row["N° Dossier"] || row["N°Dossier"] || row["No Dossier"] || ""
      ).trim();

      if (!numeroDossier) {
        anomalies.push({
          ligne: ligneNum,
          type: "erreur",
          champ: "NumeroDossier",
          message: "Numéro de dossier manquant — cette ligne est refusée",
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

      // Recherche du dossier existant
      const existing = dossierMap.get(numeroDossier);

      if (!existing) {
        anomalies.push({
          ligne: ligneNum,
          type: "avertissement",
          champ: "NumeroDossier",
          message: `Dossier ${numeroDossier} introuvable — ignoré`,
        });
        nbIgnorees++;
        resultats.push({
          numeroLigne: ligneNum,
          numeroDossier,
          statut: "IGNOREE",
          erreur: null,
          details: `Dossier non trouvé dans la base`,
        });
        continue;
      }

      // Extraction des champs de suivi
      const statutRaw = String(row["Statut"] || row["statut"] || row["StatutDossier"] || "").trim().toUpperCase();
      const montantPayeRaw = row["MontantPaye"] || row["montantPaye"] || row["Montant Payé"] || row["Montant"] || "0";
      const datePaiementRaw = row["DatePaiement"] || row["datePaiement"] || row["Date Paiement"] || row["Date"];
      const refPaiement = String(
        row["ReferencePaiement"] || row["referencePaiement"] || row["Référence"] || row["Reference"] || row["RefPaiement"] || ""
      ).trim();
      // Référence comptable du rapprochement ISA × Comptabilité (optionnelle)
      const refCompta = String(
        row["ReferenceCompta"] || row["referenceCompta"] || row["RéférenceCompta"] || row["RefCompta"] || row["PieceCompta"] || ""
      ).trim();
      const moyenPaiementRaw = String(
        row["MoyenPaiement"] || row["moyenPaiement"] || row["Moyen"] || row["ModePaiement"] || ""
      ).trim().toUpperCase().replace(/[\s-]/g, "_");
      const observations = String(row["Observations"] || row["observations"] || row["Notes"] || row["notes"] || "").trim();

      // Validation du statut
      let statut: string | undefined;
      if (statutRaw && VALID_STATUTS.includes(statutRaw)) {
        statut = statutRaw;
      } else if (statutRaw) {
        anomalies.push({
          ligne: ligneNum,
          type: "avertissement",
          champ: "Statut",
          message: `Statut invalide "${statutRaw}" — statut non modifié`,
        });
      }

      // Validation du montant
      let montantPaye: number | undefined;
      if (montantPayeRaw !== null && montantPayeRaw !== undefined && montantPayeRaw !== "") {
        const parsed = parseFloat(String(montantPayeRaw));
        if (!isNaN(parsed) && parsed >= 0) {
          montantPaye = parsed;
          if (parsed > 500_000_000) {
            anomalies.push({
              ligne: ligneNum,
              type: "avertissement",
              champ: "MontantPaye",
              message: `Montant suspect : ${parsed.toLocaleString("fr-FR")} Ar`,
            });
          }
        } else {
          anomalies.push({
            ligne: ligneNum,
            type: "avertissement",
            champ: "MontantPaye",
            message: `Montant invalide "${montantPayeRaw}" — ignoré`,
          });
        }
      }

      // Validation de la date
      let datePaiement: Date | undefined;
      if (datePaiementRaw) {
        if (datePaiementRaw instanceof Date) {
          datePaiement = datePaiementRaw;
        } else {
          const d = new Date(String(datePaiementRaw));
          if (!isNaN(d.getTime())) {
            datePaiement = d;
          } else {
            anomalies.push({
              ligne: ligneNum,
              type: "avertissement",
              champ: "DatePaiement",
              message: `Date invalide "${datePaiementRaw}" — date non mise à jour`,
            });
          }
        }
      }

      // Validation du moyen de paiement
      let moyenPaiement: string | undefined;
      if (moyenPaiementRaw) {
        // Normalisation centralisée (ESPECE→ESPECES, VIREMENT_BANCAIRE→VIREMENT…)
        const canonique = normaliserMoyenPaiement(String(moyenPaiementRaw));
        if (VALID_MOYENS.includes(canonique)) {
          moyenPaiement = canonique;
        } else {
          anomalies.push({
            ligne: ligneNum,
            type: "avertissement",
            champ: "MoyenPaiement",
            message: `Moyen de paiement "${moyenPaiementRaw}" non reconnu — non mis à jour`,
          });
        }
      }

      // Construction des données de mise à jour
      const updateData: Record<string, unknown> = {};
      const changements: string[] = [];

      // ─── Circuit cible §7 : AUCUN statut ne provient de l'import ───────────
      // La colonne Statut du fichier est ignorée avec avertissement : le
      // passage EN_PAIEMENT dépend du rapprochement ISA × Comptabilité
      // CONFIRMÉ (verrou serveur dans le PATCH) ; PAYE d'une confirmation
      // comptable explicite avec preuve (montant + date + référence).
      if (statut && statut !== existing.statut) {
        anomalies.push({
          ligne: ligneNum,
          type: "avertissement",
          champ: "Statut",
          message: `[STATUT] Colonne statut ignorée (aucun statut n'est posé par un import — circuit cible). Statut du dossier conservé : ${existing.statut}.`,
        });
      }
      if (montantPaye !== undefined) {
        updateData.montantPaye = montantPaye;
        changements.push(`MontantPayé: ${existing.montantPaye || 0} → ${montantPaye}`);
        // ─── Circuit cible §1 : donnée COMPTABILITÉ du rapprochement ──────────
        updateData.montantCompta = montantPaye;
        changements.push(`MontantCompta: ${existing.montantCompta || 0} → ${montantPaye}`);
      }
      if (refCompta) {
        updateData.referenceCompta = refCompta;
        changements.push(`RéfCompta: ${refCompta}`);
      }

      // ─── Circuit cible : prise en charge comptable ──────────────────────────
      // Un dossier VALIDÉ dont les données comptables arrivent passe
      // EN_COMPTABILITE (matrice VALIDE → EN_COMPTABILITE) ; le passage
      // EN_PAIEMENT suivant reste conditionné au rapprochement.
      if (existing.statut === "VALIDE") {
        updateData.statut = "EN_COMPTABILITE";
        changements.push("Statut: VALIDE → EN_COMPTABILITE (prise en charge comptable)");
      }
      if (datePaiement) {
        updateData.datePaiement = datePaiement;
        changements.push(`DatePaiement: ${existing.datePaiement?.toLocaleDateString("fr-FR") || "-"} → ${datePaiement.toLocaleDateString("fr-FR")}`);
      }
      if (refPaiement) {
        updateData.referencePaiement = refPaiement;
        changements.push(`RéfPaiement: ${refPaiement}`);
      }
      if (moyenPaiement) {
        updateData.moyenPaiement = moyenPaiement;
        changements.push(`MoyenPaiement: ${moyenPaiement}`);
      }
      if (observations) {
        updateData.observations = observations;
        changements.push(`Observations ajoutées`);
      }

      // Si aucune donnée à mettre à jour, on ignore
      if (changements.length === 0) {
        nbIgnorees++;
        resultats.push({
          numeroLigne: ligneNum,
          numeroDossier,
          statut: "IGNOREE",
          erreur: null,
          details: "Aucune donnée à mettre à jour",
        });
        continue;
      }

      // ─── BUG-003 : contrôle de PLAFOND sur la ligne (BIZ-7) ──────────────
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

      // Mise à jour de l'historique du dossier (champ JSON string)
      // P3 : forme canonique {date, statut, commentaire, auteur} — l'ancien
      // bloc {action, utilisateur, details} violait la structure typée ;
      // le statut du dossier au moment de l'entrée est conservé.
      const historiqueEntry = {
        date: new Date().toISOString(),
        statut: existing.statut || 'IMPORT_SUIVI_COMPTA',
        commentaire: `[IMPORT_SUIVI_COMPTA] ${changements.join("; ")}`,
        auteur: 'Import Suivi Comptabilité',
      };
      const historiqueArr: unknown[] = parserHistorique(existing.historique);
      historiqueArr.push(validerEntreeHistorique(historiqueEntry));

      ecritures.push({
        numeroDossier,
        updateData,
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
            source: "SUIVI_COMPTA",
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
      // Fichiers de suivi mensuels : délai étendu (défaut Prisma 5 s).
      { timeout: 60_000, maxWait: 10_000 }
    );

    return NextResponse.json({
      importId: historique.id,
      source: "SUIVI_COMPTA",
      nomFichier: file.name,
      nbLignes: rows.length,
      nbSucces,
      nbErreurs,
      nbIgnorees,
      tauxSucces: rows.length > 0 ? Math.round((nbSucces / rows.length) * 100) : 0,
      anomalies: anomalies.slice(0, 50),
    });
  } catch (error) {
    console.error("[Import Suivi Compta] Erreur:", error);
    return NextResponse.json({ erreur: "Erreur lors de l'importation du suivi" }, { status: 500 });
  }
}
