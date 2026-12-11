-- ─── Gestion des accès — permissions individuelles par utilisateur ──────────
-- Matrice de droits à 4 niveaux (AUCUN, CONSULTATION, MODIFICATION,
-- ADMINISTRATION) éditable par l'Administrateur système, un module à la
-- fois, sans modification du code. Absence de ligne = héritage du rôle :
-- la migration est STRICTEMENT ADDITIVE (aucune donnée existante touchée,
-- aucun comportement changé pour les comptes actuels).
--
-- Réversible : DROP TABLE "PermissionUtilisateur";
--
-- RÉDACTION IDEMPOTENTE : la première application (run du 11/12/2026) a
-- échoué sur l'ALTER CONSTRAINT mal orthographié APRÈS avoir créé la table
-- et les index (P3018). Après `migrate resolve --rolled-back`, ce fichier
-- est rejoué : IF NOT EXISTS + garde DO $$ tolèrent les objets déjà créés.

CREATE TABLE IF NOT EXISTS "PermissionUtilisateur" (
    "id" TEXT NOT NULL,
    "utilisateurId" TEXT NOT NULL,
    "vue" TEXT NOT NULL,
    "niveau" TEXT NOT NULL,
    "accordeParId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionUtilisateur_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PermissionUtilisateur_utilisateurId_vue_key" ON "PermissionUtilisateur"("utilisateurId", "vue");
CREATE INDEX IF NOT EXISTS "PermissionUtilisateur_utilisateurId_idx" ON "PermissionUtilisateur"("utilisateurId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PermissionUtilisateur_utilisateurId_fkey'
  ) THEN
    ALTER TABLE "PermissionUtilisateur" ADD CONSTRAINT "PermissionUtilisateur_utilisateurId_fkey"
      FOREIGN KEY ("utilisateurId") REFERENCES "Utilisateur"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
