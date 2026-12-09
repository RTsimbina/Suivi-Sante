-- ─── Budgets par famille (vue Assurés > onglet « Budgets par famille ») ────
-- Chaque FAMILLE (assuré principal + ayants droit) peut porter un budget
-- annuel, saisi sur l'assuré PRINCIPAL (typeBeneficiaire = 'ASSURE') et
-- regroupé par société cliente (Assure.societeId). La consommation n'est PAS
-- stockée : elle est recalculée à la volée depuis Dossier.montantPaye
-- (agrégat SQL) — la vérité reste les dossiers, aucune dérive de cache.
--
-- Migration STRICTEMENT ADDITIVE : une colonne NULLable ajoutée, aucune
-- donnée touchée, réversible par `ALTER TABLE "Assure" DROP COLUMN
-- "budgetAnnuel"`. Les familles sans budget restent NULL (= « non budgétée »).

ALTER TABLE "Assure" ADD COLUMN "budgetAnnuel" DECIMAL(18,2);
