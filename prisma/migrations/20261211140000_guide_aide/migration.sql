-- ─── Aide & Prise en main — guides éditables (cahier §1 et §2) ───────────────
-- Partie GÉRÉE de l'aide : guides créés et tenus à jour par l'Administrateur
-- système et la Direction Générale (niveau MODIFICATION sur le module « aide »
-- de la matrice d'accès), consultés par tous les rôles internes. Le contenu
-- statique de la vue (modules, glossaire) reste synchronisé avec le code.
--
-- Migration STRICTEMENT ADDITIVE (table neuve, aucune donnée touchée).
-- Réversible : DROP TABLE "GuideAide";

CREATE TABLE IF NOT EXISTS "GuideAide" (
    "id" TEXT NOT NULL,
    "titre" TEXT NOT NULL,
    "categorie" TEXT NOT NULL,
    "contenu" TEXT NOT NULL,
    "ordre" INTEGER NOT NULL DEFAULT 0,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "auteurId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuideAide_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "GuideAide_actif_ordre_idx" ON "GuideAide"("actif", "ordre");
