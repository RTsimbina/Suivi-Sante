-- ═══════════════════════════════════════════════════════════════════════════
-- P3 « Nettoyer les points mineurs » — rôle par défaut UTILISATEUR hors liste
-- (cahier des charges V2.0, chapitre 12.1 : « Valeur de rôle par défaut en
-- base (UTILISATEUR) absente de la liste des rôles valides »)
-- ───────────────────────────────────────────────────────────────────────────
-- 1) Les comptes historiques portant le rôle "UTILISATEUR" (absent du
--    référentiel ROLES_UTILISATEUR) sont remappés vers "SANTE" : le rôle
--    interne non privilégié le plus proche (mêmes droits de gestionnaire).
-- 2) Le DÉFAUT de colonne est supprimé : un rôle doit désormais être
--    explicite à la création — la garde Zod (roleUtilisateurSchema) refuse
--    toute valeur hors référentiel, donc aucun nouveau compte non conformant
--    ne peut naître. Un compte créé sans rôle explicite échoue en validation
--    plutôt que d'hériter silencieusement d'un rôle fantôme.
-- Idempotent : l'UPDATE ne touche rien s'il n'y a plus d'"UTILISATEUR" et le
-- DROP DEFAULT est sans effet si le défaut a déjà été retiré.
-- ═══════════════════════════════════════════════════════════════════════════

UPDATE "Utilisateur" SET "role" = 'SANTE' WHERE "role" = 'UTILISATEUR';

ALTER TABLE "Utilisateur" ALTER COLUMN "role" DROP DEFAULT;
