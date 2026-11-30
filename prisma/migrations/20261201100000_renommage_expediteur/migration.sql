-- ═══════════════════════════════════════════════════════════════════════════
-- P3 « Nettoyer les points mineurs » — renommage expeditieur → expediteur
-- (cahier des charges V2.0, chapitre 12.2 : « Typographie du schéma »)
-- ───────────────────────────────────────────────────────────────────────────
-- Les champs expeditieurId / expeditieurNom (MessageBot, BotSession)
-- comportaient une faute d'orthographe pénalisant la connaissance du code.
-- Renommage pur (aucune donnée modifiée) :
--   ALTER TABLE … RENAME COLUMN est métadonné-only en PostgreSQL :
--   aucune réécriture de table, coût O(1) même sur de gros volumes.
-- Migration autosuffisante et idempotente (refuse les colonnes déjà
-- renommées via un garde sur information_schema).
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'MessageBot' AND column_name = 'expeditieurId'
  ) THEN
    ALTER TABLE "MessageBot" RENAME COLUMN "expeditieurId" TO "expediteurId";
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'MessageBot' AND column_name = 'expeditieurNom'
  ) THEN
    ALTER TABLE "MessageBot" RENAME COLUMN "expeditieurNom" TO "expediteurNom";
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'BotSession' AND column_name = 'expeditieurId'
  ) THEN
    ALTER TABLE "BotSession" RENAME COLUMN "expeditieurId" TO "expediteurId";
  END IF;
END $$;
