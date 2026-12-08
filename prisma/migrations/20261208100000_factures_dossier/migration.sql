-- Migration : Cartographie réception TP/RD — factures individuelles d'un
-- dossier TP (model FactureDossier) + pièces justificatives déclarées RD.
-- Date : 2026-12-08
--
-- ⚠️ AUTOSUFFISANTE (enseignement incident P3018) : chaque instruction est
-- idempotente (IF NOT EXISTS), la migration peut être rejouée.
--
-- Contenu :
--   1. Table FactureDossier — un numéro TP (dossier tiers payant) regroupe
--      1..N factures individuelles (numéro, montant, statut de traitement) ;
--      suppression en cascade avec le dossier ; unicité du numéro de facture
--      DANS le dossier ; index dossierId.
--   2. Dossier.nombrePiecesDeclare — nombre de pièces déclarées par l'assuré
--      à la dépose de sa demande RD (contrôle de concordance avec les
--      Justificatifs enregistrés). NULL : flux TP et données antérieures.

-- ─── 1. Table FactureDossier ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "FactureDossier" (
    "id"            TEXT        NOT NULL,
    "dossierId"     TEXT        NOT NULL,
    "numeroFacture" TEXT        NOT NULL,
    "montant"       DECIMAL(18,2) NOT NULL,
    "statut"        TEXT        NOT NULL DEFAULT 'EN_ATTENTE',
    "commentaire"   TEXT,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"     TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FactureDossier_pkey" PRIMARY KEY ("id")
);

-- Suppression en cascade avec le dossier (même comportement que le schéma).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'FactureDossier_dossierId_fkey'
    ) THEN
        ALTER TABLE "FactureDossier" ADD CONSTRAINT "FactureDossier_dossierId_fkey"
            FOREIGN KEY ("dossierId") REFERENCES "Dossier"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Unicité du numéro de facture DANS le dossier (1..N factures, numéros propres).
CREATE UNIQUE INDEX IF NOT EXISTS "FactureDossier_dossierId_numeroFacture_key"
    ON "FactureDossier"("dossierId", "numeroFacture");
CREATE INDEX IF NOT EXISTS "FactureDossier_dossierId_idx"
    ON "FactureDossier"("dossierId");

-- ─── 2. Dossier.nombrePiecesDeclare (cartographie réception RD) ─────────────
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "nombrePiecesDeclare" INTEGER;
