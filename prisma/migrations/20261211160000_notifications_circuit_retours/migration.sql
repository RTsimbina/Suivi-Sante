-- ─── Workflow REÇU 2026-12 — notifications in-app, dispatching, retours ──────
-- Trois ajouts STRICTEMENT ADDITIFS (aucune donnée existante touchée, aucun
-- comportement des dossiers existants changé) :
--   1. table Notification — notifications in-app du circuit (une ligne par
--      destinataire ; créée dans la transaction de l'action) ;
--   2. DicEchange.decision (APPROBEE | REJETEE) + DicEchange.pieces (JSON) —
--      la décision DIC porte son effet sur le statut du dossier et liste ses
--      pièces jointes ; NULL = échange historique inchangé ;
--   3. Dossier.techniqueAssigneeId (collaborateur TECHNIQUE assigné, compte
--      Utilisateur), retourDestinataireId (destinataire nommé d'un retour :
--      gestionnaire de portefeuille / directeur médical), retourMotif,
--      retourneLe — dispatching Étape 4 du workflow REÇU.
--
-- Réversible :
--   DROP TABLE "Notification";
--   ALTER TABLE "DicEchange" DROP COLUMN "decision", DROP COLUMN "pieces";
--   ALTER TABLE "Dossier" DROP COLUMN "techniqueAssigneeId",
--     DROP COLUMN "retourDestinataireId", DROP COLUMN "retourMotif",
--     DROP COLUMN "retourneLe";

CREATE TABLE IF NOT EXISTS "Notification" (
    "id" TEXT NOT NULL,
    "destinataireId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "titre" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "dossierId" TEXT,
    "numeroDossier" TEXT,
    "commentaire" TEXT,
    "lien" TEXT,
    "expediteurId" TEXT,
    "expediteurNom" TEXT,
    "expediteurRole" TEXT,
    "lue" BOOLEAN NOT NULL DEFAULT false,
    "lueLe" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Notification_destinataireId_lue_idx" ON "Notification"("destinataireId", "lue");
CREATE INDEX IF NOT EXISTS "Notification_destinataireId_createdAt_idx" ON "Notification"("destinataireId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_dossierId_idx" ON "Notification"("dossierId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Notification_destinataireId_fkey'
  ) THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_destinataireId_fkey"
      FOREIGN KEY ("destinataireId") REFERENCES "Utilisateur"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Notification_dossierId_fkey'
  ) THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_dossierId_fkey"
      FOREIGN KEY ("dossierId") REFERENCES "Dossier"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── DicEchange — décision DIC + pièces jointes ──────────────────────────────
ALTER TABLE "DicEchange" ADD COLUMN IF NOT EXISTS "decision" TEXT;
ALTER TABLE "DicEchange" ADD COLUMN IF NOT EXISTS "pieces" JSONB;

-- ─── Dossier — assignation technique + retour nommé ──────────────────────────
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "techniqueAssigneeId" TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "retourDestinataireId" TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "retourMotif" TEXT;
ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "retourneLe" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "Dossier_techniqueAssigneeId_idx" ON "Dossier"("techniqueAssigneeId");
CREATE INDEX IF NOT EXISTS "Dossier_retourDestinataireId_idx" ON "Dossier"("retourDestinataireId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Dossier_techniqueAssigneeId_fkey'
  ) THEN
    ALTER TABLE "Dossier" ADD CONSTRAINT "Dossier_techniqueAssigneeId_fkey"
      FOREIGN KEY ("techniqueAssigneeId") REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Dossier_retourDestinataireId_fkey'
  ) THEN
    ALTER TABLE "Dossier" ADD CONSTRAINT "Dossier_retourDestinataireId_fkey"
      FOREIGN KEY ("retourDestinataireId") REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
