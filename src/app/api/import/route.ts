import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import { DOSSIER_STATUT_VALEURS, DOSSIER_TRANSITIONS } from "@/lib/statuts";
import { readExcelRows } from "@/lib/excel";
import { Prisma } from "@prisma/client";
import { serialiserHistorique, validerEntreeHistorique } from "@/lib/historique-dossier";
import { verifierPlafondAnnuel } from "@/lib/plafond-check";
import { synchroniserEtapes } from "@/lib/kpi-etapes";
import { parseFormData } from "@/lib/validation/parse";
import { importDossiersSchema } from "@/lib/validation";
import { NOTIFICATION_TYPES } from "@/lib/notifications";

const VALID_STATUTS = DOSSIER_STATUT_VALEURS;
const ALLOWED_MIME_TYPES = [
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
];

interface Anomalie {
  ligne: number;
  type: "erreur" | "avertissement";
  champ: string;
  message: string;
  donnees: Record<string, unknown>;
}

export async function POST(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    // ─── Validation Zod du formulaire (fichier .xlsx/.xls ≤ 15 Mo, ──────────
    //     source ∈ [ISA, SAGE, EXCEL], categorie ∈ enum) ────────────────────
    const parsed = await parseFormData(request, importDossiersSchema);
    if (!parsed.success) return parsed.response;
    const file = parsed.data.file;
    const source = parsed.data.source;
    const categorieDossier = parsed.data.categorie ?? "";

    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { erreur: "Format invalide. Seuls les fichiers .xlsx et .xls sont acceptes." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const { rows } = await readExcelRows(buffer);

    const anomalies: Anomalie[] = [];
    let nbSucces = 0;
    let nbErreurs = 0;
    let nbAvertissementsPlafond = 0;
    const importDossiers: { numeroLigne: number; statutImport: string; erreur: string | null; donnees: string }[] = [];

    // Récupérer toutes les sociétés pour le matching
    const allSocietes = await db.societe.findMany();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const ligneNum = i + 2; // Excel line number (1-indexed + header)
      const donnees = JSON.stringify(row);

      // Validation des champs obligatoires communs
      const numeroDossier = String(row["NumeroDossier"] || row["numeroDossier"] || row["N° Dossier"] || "").trim();
      const beneficiaire = String(row["Beneficiaire"] || row["beneficiaire"] || row["Bénéficiaire"] || "").trim();
      const societeNom = String(row["Societe"] || row["societe"] || row["Entreprise"] || "").trim();
      const typeDossier = String(row["TypeDossier"] || row["typeDossier"] || row["Type"] || "").trim();
      const montantReclame = parseFloat(String(row["MontantReclame"] || row["montantReclame"] || row["Montant"] || "0"));

      // Valider montant negatif
      if (!isNaN(montantReclame) && montantReclame < 0) {
        anomalies.push({ ligne: ligneNum, type: "erreur", champ: "MontantReclame", message: `Montant negatif interdit: ${montantReclame}`, donnees: row });
        nbErreurs++;
        importDossiers.push({ numeroLigne: ligneNum, statutImport: "ERREUR", erreur: "Montant negatif interdit", donnees });
        continue;
      }

      // Catégorie du dossier : depuis Excel ou paramètre du formulaire
      const VALID_CATEGORIES = ["REMBOURSEMENT_ASSURE", "REGLEMENT_PRESTATAIRE"];
      let catDossier = String(row["CategorieDossier"] || row["categorieDossier"] || row["Categorie"] || "").trim().toUpperCase();
      if (!VALID_CATEGORIES.includes(catDossier) && VALID_CATEGORIES.includes(categorieDossier.toUpperCase())) {
        catDossier = categorieDossier.toUpperCase();
      }
      if (!VALID_CATEGORIES.includes(catDossier)) catDossier = "";

      // Validations
      if (!numeroDossier) {
        anomalies.push({ ligne: ligneNum, type: "erreur", champ: "NumeroDossier", message: "Numéro de dossier manquant", donnees: row });
        nbErreurs++;
        importDossiers.push({ numeroLigne: ligneNum, statutImport: "ERREUR", erreur: "Numéro de dossier manquant", donnees });
        continue;
      }
      if (!beneficiaire) {
        anomalies.push({ ligne: ligneNum, type: "erreur", champ: "Beneficiaire", message: "Bénéficiaire manquant", donnees: row });
        nbErreurs++;
        importDossiers.push({ numeroLigne: ligneNum, statutImport: "ERREUR", erreur: "Bénéficiaire manquant", donnees });
        continue;
      }

      // Vérification montant suspect
      if (montantReclame > 50_000_000) {
        anomalies.push({ ligne: ligneNum, type: "avertissement", champ: "MontantReclame", message: `Montant suspect: ${montantReclame.toLocaleString("fr-FR")} Ar`, donnees: row });
      }

      // Trouver la société (NE JAMAIS créer automatiquement — risque de doublons)
      let societe = allSocietes.find((s) => s.nom.toLowerCase() === societeNom.toLowerCase());
      if (!societe && societeNom) {
        // Essai avec correspondance partielle (suppression espaces, accents)
        const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
        const target = normalize(societeNom);
        societe = allSocietes.find((s) => normalize(s.nom) === target);
      }
      if (!societe && societeNom) {
        anomalies.push({ ligne: ligneNum, type: "avertissement", champ: "Societe", message: `Société "${societeNom}" introuvable. Créez-la d'abord dans la gestion des sociétés.`, donnees: row });
      }

      // Parser la date
      const dateReceptionRaw = row["DateReception"] || row["dateReception"] || row["Date"];
      let dateReception: Date | undefined;
      if (dateReceptionRaw) {
        const d = new Date(String(dateReceptionRaw));
        if (!isNaN(d.getTime())) dateReception = d;
        else {
          anomalies.push({ ligne: ligneNum, type: "avertissement", champ: "DateReception", message: "Date invalide, date du jour utilisée", donnees: row });
          dateReception = new Date();
        }
      } else {
        dateReception = new Date();
      }

      // Extraire l'assureId optionnel (pour vérification plafond)
      const assureIdImport = String(row["AssureId"] || row["assureId"] || "").trim() || undefined;

      try {
        // Vérifier si le dossier existe déjà
        const existing = await db.dossier.findUnique({ where: { numeroDossier } });

        const updateData: Prisma.DossierCreateInput | Prisma.DossierUpdateInput = {};

        // Données ISA : mise à jour technique (DONNÉES DE RÉFÉRENCE)
        if (source === "ISA") {
          const montantValide = parseFloat(String(row["MontantValide"] || "0")) || undefined;
          const statutTechnique = String(row["StatutTechnique"] || row["Statut"] || "").trim().toUpperCase();
          const dateTraitement = row["DateTraitement"] ? new Date(String(row["DateTraitement"])) : undefined;

          // ─── Circuit cible §1 : le montant ISA alimente le rapprochement ──
          // Le montant du fichier ISA va dans montantISA (le montant VALIDÉ
          // reste posé par la décision médicale) ; MontantValide accepté en
          // compatibilité mais redirigé.
          if (montantValide) {
            (updateData as Record<string, unknown>).montantISA = montantValide;
          }
          // ─── Circuit cible §7 : AUCUN statut ne provient d'un import ──────
          if (statutTechnique) {
            anomalies.push({
              ligne: ligneNum, type: "avertissement", champ: "Statut",
              message: "[STATUT] Colonne statut ignorée (aucun statut n'est posé par un import — circuit cible).",
              donnees: row,
            });
          }
          if (dateTraitement && !isNaN(dateTraitement.getTime())) (updateData as Record<string, unknown>).dateTraitementTechnique = dateTraitement;
          (updateData as Record<string, unknown>).source = "ISA";
        }

        // Données SAGE : mise à jour paiement
        if (source === "SAGE") {
          const montantPaye = parseFloat(String(row["MontantPaye"] || "0")) || undefined;
          const datePaiement = row["DatePaiement"] ? new Date(String(row["DatePaiement"])) : undefined;
          const refPaiement = String(row["ReferencePaiement"] || row["Référence"] || "").trim() || undefined;
          const refCompta = String(row["ReferenceCompta"] || row["RefCompta"] || "").trim() || undefined;
          const statutPaiement = String(row["StatutPaiement"] || "").trim().toUpperCase();

          if (montantPaye) {
            (updateData as Record<string, unknown>).montantPaye = montantPaye;
            // ─── Circuit cible §1 : donnée COMPTABILITÉ du rapprochement ────
            (updateData as Record<string, unknown>).montantCompta = montantPaye;
          }
          if (refCompta) (updateData as Record<string, unknown>).referenceCompta = refCompta;
          if (datePaiement && !isNaN(datePaiement.getTime())) {
            (updateData as Record<string, unknown>).datePaiement = datePaiement;
            // ─── Circuit cible §7 : AUCUN statut ne provient d'un import ────
            // Ancien comportement : statut du fichier appliqué, sinon auto
            // « PAYE » — supprimé. Les données de paiement restent importées
            // (preuve pour la confirmation comptable explicite).
            if (statutPaiement || existing?.statut === 'EN_PAIEMENT') {
              anomalies.push({
                ligne: ligneNum, type: "avertissement", champ: "Statut",
                message: `[STATUT] Colonne statut ignorée (aucun statut n'est posé par un import — circuit cible). Le passage EN_PAIEMENT dépend du rapprochement ISA × Comptabilité.`,
                donnees: row,
              });
            }
          }
          if (refPaiement) (updateData as Record<string, unknown>).referencePaiement = refPaiement;
          (updateData as Record<string, unknown>).source = "SAGE";
        }

        if (existing) {
          // ─── BIZ-7 : statuts posés via la matrice de transitions ─────────
          // Ancien comportement : le statut du fichier était appliqué tel
          // quel — un fichier erroné pouvait faire sauter un dossier RECU
          // directement à PAYE en contournant le circuit de traitement.
          const statutFichier = (updateData as Record<string, unknown>).statut as string | undefined;
          if (statutFichier && existing.statut && statutFichier !== existing.statut) {
            const transitionsAutorisees = DOSSIER_TRANSITIONS[existing.statut] || [];
            if (!transitionsAutorisees.includes(statutFichier)) {
              anomalies.push({
                ligne: ligneNum, type: "avertissement", champ: "Statut",
                message: `[STATUT] Transition "${existing.statut}" → "${statutFichier}" non autorisée par la matrice. Le statut existant est conservé.`,
                donnees: row,
              });
              delete (updateData as Record<string, unknown>).statut;
            }
          }

          // ─── BIZ-7 : contrôle de plafond sur la MISE À JOUR ───────────────
          // Ancien comportement : ISA/SAGE écrivaient montantValide et
          // montantPaye SANS AUCUN contrôle — un fichier erroné pulvérisait
          // les plafonds en marquant les lignes en succès.
          const montantValideImport = (updateData as Record<string, unknown>).montantValide as number | undefined;
          const montantPayeImport = (updateData as Record<string, unknown>).montantPaye as number | undefined;
          const montantEffectif = montantPayeImport ?? montantValideImport;
          if (montantEffectif && existing.assureId && existing.societeId) {
            const plafondUpdate = await verifierPlafondAnnuel({
              assureId: existing.assureId,
              societeId: existing.societeId,
              typeActe: existing.typeDossier,
              montantDemande: montantEffectif,
              excludeDossierId: existing.id,
              datePrestation: existing.dateSoins ?? existing.dateReception,
              dateReception: existing.dateReception, // BIZ-2
            });
            if (!plafondUpdate.autorise &&
                ['ASSURE_INACTIF', 'PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'MONTANT_DEPASSE_RELIQUAT'].includes(plafondUpdate.raison)) {
              nbErreurs++;
              anomalies.push({
                ligne: ligneNum, type: "erreur", champ: "PLAFOND",
                message: `[PLAFOND] Mise à jour bloquée : ${plafondUpdate.message} (raison: ${plafondUpdate.raison})`,
                donnees: row,
              });
              importDossiers.push({ numeroLigne: ligneNum, statutImport: "ERREUR", erreur: "Plafond dépassé", donnees });
              continue;
            }
          }

          // ─── Workflow REÇU 2026-12 : écriture de ligne ATOMIQUE ───────────
          // Le dossier et sa synchronisation KPI passent dans UNE transaction
          // (opération critique — §8 du cahier) : jamais un dossier mis à
          // jour sans sa période de responsabilité. La synchronisation KPI
          // reste tolérante (best-effort) pour ne pas rejeter la ligne sur
          // une anomalie de traçabilité.
          await db.$transaction(async (tx) => {
            await tx.dossier.update({
              where: { numeroDossier },
              data: updateData as Prisma.DossierUpdateInput,
            });
            try {
              await synchroniserEtapes(tx, {
                dossierId: existing.id,
                statutAvant: existing.statut,
                statutApres: ((updateData as Record<string, unknown>).statut as string) ?? null,
                gestionnairesApres: {
                  ACCUEIL: existing.gestionnaireAccueilId,
                  TECHNIQUE: existing.gestionnaireTechniqueId,
                  COMPTABILITE: existing.gestionnaireComptaId,
                },
                source: 'CIRCUIT',
              });
            } catch (e) {
              console.error('Étape KPI (import, mise à jour) :', e);
            }
          });
        } else {
          // Création nouveau dossier
          const createData: Record<string, unknown> = {
            numeroDossier,
            dateReception,
            beneficiaire,
            typeDossier: typeDossier || undefined,
            categorieDossier: catDossier || null,
            societe: societe ? { connect: { id: societe.id } } : undefined,
            montantReclame: montantReclame || 0,
            statut: "RECU",
            source,
          };

          // Avertissement si typeDossier manquant (ne pas setter par defaut)
          if (!typeDossier) {
            anomalies.push({
              ligne: ligneNum, type: "avertissement", champ: "TypeDossier",
              message: "Type de dossier manquant. Le dossier sera cree sans type. Corrigez-le manuellement.",
              donnees: row,
            });
          }

          // Ajouter les données spécifiques ISA/SAGE si présentes
          if (source === "ISA" && (updateData as Record<string, unknown>).montantValide) {
            createData.montantValide = (updateData as Record<string, unknown>).montantValide;
          }
          if (source === "SAGE" && (updateData as Record<string, unknown>).montantPaye) {
            createData.montantPaye = (updateData as Record<string, unknown>).montantPaye;
          }

          // AssureId si fourni dans le fichier
          if (assureIdImport) {
            createData.assureId = assureIdImport;
          }

          // ─── Vérification du plafond annuel (BIZ-7 : BLOQUANTE) ───────────
          // Ancien comportement : simple avertissement non bloquant — un
          // fichier erroné écrivait des dossiers hors plafond en les
          // marquant en succès. Désormais, un dépassement rejette la ligne
          // (statutImport ERREUR). Politique d'import à valider avec la
          // direction (décision n°5 du rapport).
          let historiqueEntries: unknown[] = [];
          if (assureIdImport && societe && (source === "EXCEL" || source === "ISA") && montantReclame > 0) {
            try {
              const plafondResult = await verifierPlafondAnnuel({
                assureId: assureIdImport,
                societeId: societe.id,
                typeActe: typeDossier || 'CONSULTATION',
                montantDemande: montantReclame,
                // P1 : tarification à la date de réception de la ligne importée.
                datePrestation: dateReception ?? new Date(),
                dateReception, // BIZ-2 : fenêtre = année de réception
              });

              if (!plafondResult.autorise &&
                  ['PRESTATAIRE_INACTIF', 'ASSURE_INACTIF', 'PLAFOND_ACTE_ATTEINT', 'PLAFOND_GLOBAL_ATTEINT', 'MONTANT_DEPASSE_RELIQUAT'].includes(plafondResult.raison)) {
                nbErreurs++;
                anomalies.push({
                  ligne: ligneNum, type: "erreur", champ: "PLAFOND",
                  message: `[PLAFOND] ${plafondResult.message} (raison: ${plafondResult.raison})`,
                  donnees: row,
                });
                importDossiers.push({ numeroLigne: ligneNum, statutImport: "ERREUR", erreur: plafondResult.raison, donnees });
                continue;
              }
              if (!plafondResult.autorise || plafondResult.alertes.length > 0) {
                for (const alerte of plafondResult.alertes) {
                  if (alerte.type === 'warning' || alerte.type === 'danger') {
                    nbAvertissementsPlafond++;
                  }
                  anomalies.push({
                    ligne: ligneNum, type: "avertissement", champ: "PLAFOND",
                    message: `[PLAFOND] ${alerte.message}`,
                    donnees: row,
                  });
                  // P3 : forme canonique {date, statut, commentaire, auteur}
                  // (l'ancien champ `action` violait la structure typée)
                  historiqueEntries.push({
                    date: new Date().toISOString(),
                    statut: 'RECU',
                    commentaire: `[IMPORT_PLAFOND] ${alerte.message}`,
                    auteur: 'Import',
                  });
                }
              }
            } catch {
              // Ne pas bloquer l'import en cas d'erreur de vérification
            }
          }

          if (historiqueEntries.length > 0) {
            createData.historique = serialiserHistorique(historiqueEntries.map(validerEntreeHistorique));
          }

          await db.$transaction(async (tx) => {
            const cree = await tx.dossier.create({ data: createData as Prisma.DossierCreateInput });
            // ─── KPI : étape ACCUEIL initiale du dossier importé ─────────────
            // (best-effort, même discipline que la mise à jour — la création
            // du dossier reste l'écriture atomique critique de la ligne)
            try {
              await synchroniserEtapes(tx, {
                dossierId: cree.id,
                statutAvant: null,
                statutApres: 'RECU',
                gestionnairesApres: {
                  ACCUEIL: (createData.gestionnaireAccueilId as string | null) ?? null,
                },
                source: 'CIRCUIT',
              });
            } catch (e) {
              console.error('Étape KPI (import, création) :', e);
            }
            return cree;
          });
        }

        nbSucces++;
        importDossiers.push({ numeroLigne: ligneNum, statutImport: "SUCCES", erreur: null, donnees });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Erreur inconnue";
        anomalies.push({ ligne: ligneNum, type: "erreur", champ: "SYSTEM", message: msg, donnees: row });
        nbErreurs++;
        importDossiers.push({ numeroLigne: ligneNum, statutImport: "ERREUR", erreur: msg, donnees });
      }
    }

    // Créer l'historique d'import
    const historique = await db.importHistorique.create({
      data: {
        source,
        nomFichier: file.name,
        nbLignes: rows.length,
        nbSucces,
        nbErreurs,
        rapport: JSON.stringify(anomalies),
      },
    });

    // Créer les lignes d'import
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

    // ─── Workflow REÇU 2026-12 — Étape 1 : notification du contrôle médical ──
    // Import de dossiers Excel : UNE notification agrégée (jamais une
    // notification par ligne — anti-spam) à tous les médecins conseils
    // actifs, leur signalant la file à transmettre et à assigner.
    if (source === "EXCEL" && nbSucces > 0) {
      try {
        const santeActifs = await db.utilisateur.findMany({
          where: { role: 'SANTE', actif: true },
          select: { id: true },
        });
        const auteurImport = {
          id: request.headers.get('x-user-id'),
          nom: request.headers.get('x-user-nom'),
          role: request.headers.get('x-user-role'),
        };
        await db.notification.createMany({
          data: santeActifs
            .filter((u) => u.id !== auteurImport.id)
            .map((u) => ({
              destinataireId: u.id,
              type: NOTIFICATION_TYPES.NOUVEAU_DOSSIER,
              titre: 'Nouveaux dossiers importés',
              message: `${nbSucces} nouveau(x) dossier(s) importé(s) par le service Accueil (fichier « ${file.name} ») : à transmettre au contrôle médical et à assigner pour analyse.`,
              commentaire: `Import Excel — ${nbSucces} succès, ${nbErreurs} erreur(s).`,
              expediteurId: auteurImport.id,
              expediteurNom: auteurImport.nom,
              expediteurRole: auteurImport.role,
            })),
        });
      } catch (e) {
        console.warn('[IMPORT] Notification contrôle médical ignorée (échec non bloquant)', e);
      }
    }

    return NextResponse.json({
      importId: historique.id,
      source,
      nomFichier: file.name,
      nbLignes: rows.length,
      nbSucces,
      nbErreurs,
      nbAvertissementsPlafond,
      tauxSucces: rows.length > 0 ? Math.round((nbSucces / rows.length) * 100) : 0,
      anomalies: anomalies.slice(0, 50),
    });
  } catch (error) {
    console.error("Import error:", error);
    return NextResponse.json({ erreur: "Erreur lors de l'importation" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const historiques = await db.importHistorique.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { _count: { select: { dossiers: true } } },
    });
    return NextResponse.json({ historiques });
  } catch (error) {
    console.error('[IMPORT] Erreur GET historiques:', error);
    return NextResponse.json({ erreur: "Erreur lors du chargement des historiques." }, { status: 500 });
  }
}