-- Migration : Cartographie réception RD — référence principale de la demande
-- de remboursement (Dossier.numeroDemande).
-- Date : 2026-12-08
--
-- Idempotente (IF NOT EXISTS) : la migration peut être rejouée sans erreur.
--
-- Contenu :
--   Dossier.numeroDemande — numéro de la demande déposée par l'assuré, sous
--   lequel les pièces justificatives sont regroupées (cartographie RD :
--   « Référence principale = numéro demande », miroir du numeroTP du flux
--   Règlement Prestataire). NULLable : données antérieures et imports Excel
--   qui ne portent pas cette référence.

ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "numeroDemande" TEXT;
