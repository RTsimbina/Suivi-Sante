-- Suppression du module « Réception Courriels » — suppression complète et maîtrisée
--
-- Cette migration ne touche QUE les objets exclusifs au module Réception Courriels :
--   - la table "Courriel" (courriels entrants : factures prestataires / demandes de
--     remboursement) et ses deux clés étrangères (vers "Societe" et "Dossier") ;
--   - ses index (supprimés automatiquement avec la table).
--
-- HORS PÉRIMÈTRE (vérifié, intentionnellement non générés ici) :
--   - DROP INDEX "Dossier_beneficiaire_trgm_idx" / "Dossier_numeroDossier_trgm_idx"
--     que le diff de Prisma proposait : ces index trigramme appartiennent à la
--     recherche sur les dossiers (autre fonctionnalité, pré-existing drift du
--     datamodel) — ils sont CONSERVÉS ;
--   - les tables "CourrielSortant" / "CourrielEvenement" (infrastructure d'ENVOI
--     de courriels, partagée par réinitialisation de mot de passe, alertes KPI,
--     rapport mensuel, réponses DIC) — elles restent en place.
--
-- Réversible uniquement par restauration de sauvegarde (export JSON pris AVANT
-- application en production) : le contenu de la table est définitivement supprimé.

-- DropForeignKey
ALTER TABLE "Courriel" DROP CONSTRAINT "Courriel_dossierId_fkey";

-- DropForeignKey
ALTER TABLE "Courriel" DROP CONSTRAINT "Courriel_societeId_fkey";

-- DropTable
DROP TABLE "Courriel";
