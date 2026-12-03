import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/authorize";
import { db } from "@/lib/db";
import { readExcelRows } from "@/lib/excel";
import { enNombre } from "@/lib/money";
import { parseFormData } from "@/lib/validation/parse";
import { importFichierSeulSchema } from "@/lib/validation";
import { parserHistorique, serialiserHistorique, validerEntreeHistorique } from '@/lib/historique-dossier';

/**
 * Circuit cible §1 — Import fichier ISA (données de RÉFÉRENCE).
 *
 * L'import ISA n'est plus un changement d'étape du circuit : il ALIMENTE le
 * rapprochement ISA × Comptabilité. Il écrit :
 *   • montantISA        — montant du fichier ISA (colonne MontantISA ;
 *                         MontantValide accepté en compatibilité, mais la
 *                         valeur va désormais dans montantISA — le montant
 *                         VALIDE reste posé par la décision médicale) ;
 *   • referenceISA      — référence ISA (numéro de facture / numéro TP —
 *                         colonnes ReferenceISA | NumeroFacture | NumeroTP) ;
 *   • dateTraitementTechnique — date ISA (colonne DateTraitement) ;
 *   • gestionnaireTechniqueId — l'importateur si le dossier n'en a pas.
 *
 * AUCUN statut n'est posé par l'import : « aucun statut ne doit être attribué
 * uniquement parce qu'un fichier a été importé » (circuit cible §7). Le
 * passage EN_PAIEMENT dépend du rapprochement ISA × Comptabilité CONFIRMÉ.
 */

/**
 * Recherche une valeur dans un objet de ligne Excel en ignorant la casse.
 * Parcourt les clés de l'objet et retourne la première correspondance trouvée.
 */
function findColumn(row: Record<string, unknown>, columnName: string): unknown {
  const lower = columnName.toLowerCase();
  for (const key of Object.keys(row)) {
    if (key.toLowerCase() === lower) {
      return row[key];
    }
  }
  return undefined;
}

/** Première colonne existante parmi une liste d'alias. */
function findColumnParAlias(row: Record<string, unknown>, alias: string[]): string | number | undefined {
  for (const nomColonne of alias) {
    const valeur = findColumn(row, nomColonne);
    if (valeur !== undefined && valeur !== null && valeur !== '') {
      return typeof valeur === 'number' || typeof valeur === 'string' ? valeur : String(valeur);
    }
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
    ];
    if (!ALLOWED_MIME.includes(file.type)) {
      return NextResponse.json(
        { erreur: "Format de fichier invalide. Seuls les fichiers .xlsx sont acceptes." },
        { status: 400 }
      );
    }

    // Lecture du fichier Excel
    const buffer = Buffer.from(await file.arrayBuffer());
    const { rows } = await readExcelRows(buffer);

    if (rows.length === 0) {
      return NextResponse.json(
        { erreur: "Le fichier est vide ou ne contient aucune donnée." },
        { status: 400 }
      );
    }

    let nbSucces = 0;
    let nbErreurs = 0;
    const nbAvertissementsPlafond = 0; // conservé pour compatibilité de la réponse
    const erreursDetail: { ligne: number; numeroDossier: string; message: string }[] = [];
    const importDossiers: {
      numeroLigne: number;
      statutImport: string;
      erreur: string | null;
      donnees: string;
    }[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const ligneNum = i + 2; // Numéro de ligne Excel (en-tête = ligne 1)
      const donnees = JSON.stringify(row);

      // Extraction des colonnes (insensible à la casse, alias compatibles)
      const numeroDossier = String(
        findColumn(row, "NumeroDossier") || ""
      ).trim();
      const montantISARaw = findColumnParAlias(row, ["MontantISA", "MontantValide", "Montant"]);
      const referenceISARaw = findColumnParAlias(row, ["ReferenceISA", "NumeroFacture", "NumeroTP", "Reference"]);
      const dateTraitementRaw = findColumn(row, "DateTraitement");

      // Validation du numéro de dossier
      if (!numeroDossier) {
        nbErreurs++;
        const message = "Numéro de dossier manquant";
        erreursDetail.push({ ligne: ligneNum, numeroDossier: "", message });
        importDossiers.push({
          numeroLigne: ligneNum,
          statutImport: "ERREUR",
          erreur: message,
          donnees,
        });
        continue;
      }

      // Recherche du dossier existant
      const existingDossier = await db.dossier.findUnique({
        where: { numeroDossier },
      });

      if (!existingDossier) {
        nbErreurs++;
        const message = `Aucun dossier trouvé avec le numéro '${numeroDossier}'`;
        erreursDetail.push({ ligne: ligneNum, numeroDossier, message });
        importDossiers.push({
          numeroLigne: ligneNum,
          statutImport: "ERREUR",
          erreur: message,
          donnees,
        });
        continue;
      }

      // Préparation des données de mise à jour — DONNÉES DE RÉFÉRENCE SEULEMENT
      const updateData: Record<string, unknown> = {};

      // Montant ISA (montant du fichier, distinct du montant validé médical)
      const montantISA = enNombre(montantISARaw ?? null);
      if (montantISA !== null && montantISA >= 0) {
        updateData.montantISA = montantISA;
      }

      // Référence ISA (numéro de facture / TP) pour le rapprochement
      const referenceISA = referenceISARaw !== undefined ? String(referenceISARaw).trim() : '';
      if (referenceISA) {
        updateData.referenceISA = referenceISA;
      }

      // Date de traitement technique (date à laquelle l'ISA a traité le dossier)
      if (dateTraitementRaw !== undefined && dateTraitementRaw !== null && dateTraitementRaw !== "") {
        const dateTraitement = new Date(String(dateTraitementRaw));
        if (!isNaN(dateTraitement.getTime())) {
          updateData.dateTraitementTechnique = dateTraitement;
        }
      }

      // Aucune transition de statut (circuit cible §7) — l'import ISA ne fait
      // PAS entrer un dossier en analyse : seul l'accueil transmet le dossier.

      // NB : l'ancien import prétendait « assigner le gestionnaire technique »
      // en écrivant l'ID de l'UTILISATEUR importateur dans la FK
      // gestionnaireTechniqueId (référentiel Gestionnaire) — incohérent et
      // voué à l'échec de clé étrangère. L'affectation reste l'acte du chargé
      // de sinistre (dispatching D.2), jamais un effet de bord d'un import.

      // Vérifier qu'il y a des données à mettre à jour
      if (Object.keys(updateData).length === 0) {
        nbErreurs++;
        const message = `Aucune donnée exploitable pour le dossier '${numeroDossier}'`;
        erreursDetail.push({ ligne: ligneNum, numeroDossier, message });
        importDossiers.push({
          numeroLigne: ligneNum,
          statutImport: "ERREUR",
          erreur: message,
          donnees,
        });
        continue;
      }

      try {
        // Historique dossier : entrée canonique validée (l'ancien import
        // écrivait des objets {action, commentaire} hors du schéma strict).
        const courant = parserHistorique(existingDossier.historique);
        const elements: string[] = [];
        if (updateData.montantISA !== undefined) elements.push(`montant ISA : ${updateData.montantISA}`);
        if (updateData.referenceISA !== undefined) elements.push(`référence : ${updateData.referenceISA}`);
        const entree = validerEntreeHistorique({
          date: new Date().toISOString(),
          statut: existingDossier.statut,
          commentaire: `Données ISA importées (${elements.join(', ') || 'aucune donnée nouvelle'}) — en attente du rapprochement comptable`,
        });
        updateData.historique = serialiserHistorique([...courant, entree]);

        await db.dossier.update({
          where: { numeroDossier },
          data: updateData,
        });
        // ─── KPI : aucune transition de statut, aucune affectation côté
        // import — pas de synchronisation d'étapes nécessaire.
        nbSucces++;
        importDossiers.push({
          numeroLigne: ligneNum,
          statutImport: "SUCCES",
          erreur: null,
          donnees,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Erreur inconnue lors de la mise à jour";
        nbErreurs++;
        erreursDetail.push({ ligne: ligneNum, numeroDossier, message: msg });
        importDossiers.push({
          numeroLigne: ligneNum,
          statutImport: "ERREUR",
          erreur: msg,
          donnees,
        });
      }
    }

    // Création de l'historique d'import avec la source ISA_TECHNIQUE
    const historique = await db.importHistorique.create({
      data: {
        source: "ISA_TECHNIQUE",
        nomFichier: file.name,
        nbLignes: rows.length,
        nbSucces,
        nbErreurs,
        rapport: JSON.stringify(erreursDetail),
      },
    });

    // Création des lignes d'import détaillées
    for (const imp of importDossiers) {
      await db.importDossier.create({
        data: {
          importId: historique.id,
          numeroLigne: imp.numeroLigne,
          statutImport: imp.statutImport,
          erreur: imp.erreur,
          donnees: imp.donnees,
        },
      });
    }

    return NextResponse.json({
      importId: historique.id,
      source: "ISA_TECHNIQUE",
      nomFichier: file.name,
      nbLignes: rows.length,
      nbSucces,
      nbErreurs,
      nbAvertissementsPlafond,
      tauxSucces:
        rows.length > 0 ? Math.round((nbSucces / rows.length) * 100) : 0,
      erreurs: erreursDetail.slice(0, 50),
    });
  } catch (error) {
    console.error("[ISA_TECHNIQUE] Erreur lors de l'importation :", error);
    return NextResponse.json(
      { erreur: "Erreur interne lors de l'importation ISA Technique." },
      { status: 500 }
    );
  }
}
