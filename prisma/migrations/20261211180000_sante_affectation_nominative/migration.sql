-- ─── Refonte espaces de travail — affectation nominative médecin-conseil ────
-- Ajout STRICTEMENT ADDITIF (aucune donnée existante touchée) :
--   Dossier.santeAssigneeId — le médecin-conseil nommé (compte Utilisateur,
--   rôle SANTE) affecté par l'Accueil à la transmission à l'analyse.
--   NULL = file du service CONTRÔLE MÉDICAL (comportement historique :
--   tous les médecins actifs voient les dossiers EN_ANALYSE non affectés).
--
-- Annuler : ALTER TABLE "Dossier" DROP COLUMN "santeAssigneeId";

ALTER TABLE "Dossier" ADD COLUMN IF NOT EXISTS "santeAssigneeId" TEXT;

CREATE INDEX IF NOT EXISTS "Dossier_santeAssigneeId_idx" ON "Dossier"("santeAssigneeId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Dossier_santeAssigneeId_fkey'
  ) THEN
    ALTER TABLE "Dossier" ADD CONSTRAINT "Dossier_santeAssigneeId_fkey"
      FOREIGN KEY ("santeAssigneeId") REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
