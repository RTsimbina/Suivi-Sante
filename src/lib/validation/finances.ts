// ─── Schémas Zod — Contrats, appels de fonds, barèmes ───────────────────────

import { z } from "zod";
import {
  dateOptionnelle,
  dateRequise,
  emailOptionnel,
  idOptionnel,
  idSchema,
  montantNonNegatif,
  montantNonNegatifOptionnel,
  montantPositif,
  nifSchema,
  prestationBaremeSchema,
  statutAppelFondsSchema,
  statutContratSchema,
  tauxCouvertureSchema,
  telephoneLibreSchema,
  texteOptionnel,
  texteCourt,
} from "./common";

const datesCoherentes = {
  message: "La date de fin doit être postérieure à la date de début",
  path: ["dateFin"] as PropertyKey[],
};

/** POST /api/contrats */
export const contratCreateSchema = z
  .object({
    societeId: idSchema,
    reference: texteCourt(100, "La référence du contrat"),
    // FIX audit : budgetAnnuel n'était ni typé ni contrôlé positif
    // (Number("abc") → NaN passait, un budget négatif passait).
    budgetAnnuel: montantPositif,
    dateDebut: dateRequise,
    dateFin: dateRequise,
    statut: statutContratSchema.default("ACTIF"),
  })
  .refine((d) => d.dateFin.getTime() > d.dateDebut.getTime(), datesCoherentes);

/** PUT /api/contrats/[id] */
export const contratUpdateSchema = z
  .object({
    reference: texteCourt(100, "La référence du contrat").optional(),
    budgetAnnuel: montantPositif.optional(),
    dateDebut: dateRequise.optional(),
    dateFin: dateRequise.optional(),
    statut: statutContratSchema.optional(),
  })
  .refine(
    (d) => !d.dateDebut || !d.dateFin || d.dateFin.getTime() > d.dateDebut.getTime(),
    datesCoherentes
  );

/** POST /api/appels-fonds */
export const appelFondsCreateSchema = z.object({
  contratId: idSchema,
  // FIX audit majeur : le montant n'était JAMAIS contrôlé positif — un appel
  // de fonds négatif passait et diminuait artificiellement le budget utilisé.
  montant: montantPositif,
  dateAppel: dateRequise,
  observations: texteOptionnel(2000),
  // ─── Traçabilité du calcul (choix fait dans le formulaire) ────────────────
  // Couple « MODE/PÉRIODICITÉ » choisi parmi les 5 cas canoniques (le montant
  // proposé vient de /api/appels-fonds/parametrage/montant) et justification
  // du calcul. Optionnels : les appels sans choix de mode restent admissibles.
  modeCalcul: texteOptionnel(60),
  sourceCalcul: texteOptionnel(500),
});

/** PATCH /api/appels-fonds/[id] */
export const appelFondsUpdateSchema = z.object({
  statut: statutAppelFondsSchema.optional(),
  datePaiement: dateOptionnelle,
  reference: texteOptionnel(100),
  montant: montantNonNegatif.optional(),
});

// ─── Paramétrage des appels de fonds (mode de calcul par société) ───────────
// Référentiel des 5 couples canoniques (mode + périodicité) — cf. moteur
// src/lib/appels-fonds-moteur.ts :
//   1. DEPENSE_MENSUELLE  + MENSUELLE     → dépenses réelles du mois
//   2. FONDS_ROULEMENT    + TRIMESTRIELLE → fondsRoulement par trimestre
//   3. BUDGET_ANNUEL      + SEMESTRIELLE  → budget annuel ÷ 2 (janv. + juil.)
//   4. DEPENSE_MENSUELLE  + TRIMESTRIELLE → cumul des dépenses du trimestre
//   5. FORMULE_SPECIFIQUE + MENSUELLE     → p % × masse salariale trimestrielle ÷ 3

/** PUT /api/appels-fonds/parametrage */
export const parametrageAppelFondsSchema = z
  .object({
    societeId: idSchema,
    mode: z.enum([
      "DEPENSE_MENSUELLE",
      "FONDS_ROULEMENT",
      "BUDGET_ANNUEL",
      "FORMULE_SPECIFIQUE",
    ]),
    periodicite: z.enum(["MENSUELLE", "TRIMESTRIELLE", "SEMESTRIELLE"]),
    parametres: z
      .object({
        fondsRoulement: montantNonNegatifOptionnel,
        formule: texteOptionnel(200),
        tauxPourcent: z.coerce
          .number()
          .min(0, "Le taux doit être entre 0 et 100 %")
          .max(100, "Le taux doit être entre 0 et 100 %")
          .optional(),
        masseSalarialeTrimestrielle: montantNonNegatifOptionnel,
      })
      .default({}),
    // Activation du calcul (les périodes finies avant restent sans appel)
    dateDebut: dateOptionnelle,
    actif: z.boolean().default(true),
    // Année de l'aperçu renvoyé dans la réponse (défaut : année courante)
    annee: z.coerce
      .number()
      .int("L'année doit être un entier")
      .min(2000, "Année invalide")
      .max(2100, "Année invalide")
      .optional(),
  })
  .refine(
    (d) => d.mode !== "FONDS_ROULEMENT" || (d.parametres.fondsRoulement ?? 0) > 0,
    {
      message:
        "Le fonds de roulement trimestriel est requis pour le mode FONDS_ROULEMENT",
      path: ["parametres", "fondsRoulement"],
    }
  )
  .refine(
    (d) => d.mode !== "FORMULE_SPECIFIQUE" || !!d.parametres.formule,
    {
      message: "La formule est requise pour le mode FORMULE_SPECIFIQUE",
      path: ["parametres", "formule"],
    }
  );

// ─── Barèmes ────────────────────────────────────────────────────────────────

/** Ligne de barème (réutilisée par /api/baremes et /api/technique/societes). */
// Purge code mort : export retiré (schéma de base utilisé uniquement intra-module).
const baremeLigneSchema = z.object({
  prestation: prestationBaremeSchema,
  tauxCouverture: tauxCouvertureSchema,
  // FIX incohérence : /api/baremes exigeait > 0, /api/technique/societes
  // acceptait >= 0 → unifié à > 0 (un plafond nul n'a pas de sens métier).
  plafond: montantPositif,
  description: texteOptionnel(2000),
  active: z.boolean().optional(),
});

/** POST /api/baremes — avec validité datée (P1 « Validité datée des barèmes »). */
export const baremeCreateSchema = baremeLigneSchema
  .extend({
    societeId: idSchema,
    // Début de validité OBLIGATOIRE côté métier (défaut = maintenant appliqué
    // par la route si absent) ; fin FACULTATIVE (NULL = version en cours).
    valideDu: dateOptionnelle,
    valideAu: dateOptionnelle,
    // Motif de la modification, tracé dans le journal d'audit (facultatif).
    motif: texteOptionnel(500),
  })
  .refine(
    (d) => !d.valideDu || !d.valideAu || d.valideAu.getTime() >= d.valideDu.getTime(),
    { message: "La fin de validité doit être postérieure ou égale au début de validité" }
  );

/** PATCH /api/baremes — activation / désactivation. */
export const baremePatchSchema = z.object({
  id: idSchema,
  // FIX audit : pas de typeof — la chaîne "false" (truthy) activait le barème.
  active: z.boolean({ message: "Le champ 'active' doit être un booléen" }),
});

/** POST /api/baremes/calculer — simulation de remboursement. */
export const baremeCalculerSchema = z.object({
  societeId: idSchema,
  prestation: prestationBaremeSchema,
  montantReclame: montantPositif,
});

/** POST /api/technique/baremes — calcul technique avec plafond assuré. */
export const techniqueBaremeSchema = z.object({
  societeId: idSchema,
  // Chaîne libre (la route applique .toUpperCase() avant la recherche du barème)
  prestation: texteCourt(100, "La prestation"),
  montantReclame: montantPositif,
  assureId: idOptionnel,
  prestataireId: idOptionnel,
  // P1 : date de la prestation (ISO) — sélection du barème valide à cette
  // date. Absente → maintenant (comportement historique).
  datePrestation: texteCourt(40, "La date de prestation").optional(),
});

/** POST /api/technique/societes — création avec barèmes initiaux.
 *  Spécification Sociétés clientes (SPEC-2) : mêmes primitives partagées que
 *  les prestataires — téléphone, NIF et e-mails validés, client ET serveur. */
export const societeTechniqueCreateSchema = z
  .object({
    nom: texteCourt(200, "Le nom de la société"),
    adresse: texteOptionnel(300),
    telephone: telephoneLibreSchema,
    email: emailOptionnel,
    nif: nifSchema,
    contactPrincipal: texteOptionnel(200),
    // E-mail du contact principal — sert de liaison au compte portail
    // CONTACT_ENTREPRISE (cf. src/lib/liaison-externe.ts).
    emailContactPrincipal: emailOptionnel,
    // Cycle de vie (SPEC-5) : création directe en état inactif possible
    // (rare mais légitime — société signée non encore entrée en vigueur).
    actif: z.boolean().optional(),
    baremes: z.array(baremeLigneSchema).max(50, "50 barèmes maximum").optional(),
  });

/** PUT /api/technique/societes/[id] */
export const societeTechniqueUpdateSchema = societeTechniqueCreateSchema.partial();
