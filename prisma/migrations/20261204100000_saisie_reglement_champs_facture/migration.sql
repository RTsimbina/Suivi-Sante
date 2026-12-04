-- ─── Saisie manuelle Règlement : Numéro TP, Numéro de facture, Nombre de factures ─
-- Champs demandés pour la saisie manuelle d'une facture prestataire (flux 2) :
-- la date de réception est déjà couverte par la colonne "dateReception"
-- (existante, obligatoire) ; les trois colonnes ci-dessous sont nouvelles.
-- Migration STRICTEMENT ADDITIVE (aucune colonne supprimée, aucune donnée
-- touchée, réversible par DROP des colonnes créées). NULLables : le flux
-- Remboursement Assuré ne les utilise pas.
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "numeroTP"       TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "numeroFacture"  TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "nombreFactures" INTEGER;
