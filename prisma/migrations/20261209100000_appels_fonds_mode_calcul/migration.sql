-- ─── Appels de fonds : traçabilité du mode de calcul choisi à la création ───
-- Le formulaire « Nouvel appel de fonds » (Reporting > Appels de fonds)
-- propose désormais un des 5 couples canoniques de paramétrage du calcul
-- (mode + périodicité) et calcule le montant proposé via le moteur
-- appels-fonds-moteur.ts. Les deux colonnes figent le choix et la
-- justification du calcul SUR CHAQUE APPEL :
--   • "modeCalcul"   : couple choisi, ex « FONDS_ROULEMENT/TRIMESTRIELLE »
--   • "sourceCalcul" : justification affichée, ex
--     « Fonds de roulement 15 000 000 Ar/trimestre »
-- Migration STRICTEMENT ADDITIVE (aucune colonne supprimée, aucune donnée
-- touchée, réversible par DROP des colonnes créées). NULLables : les appels
-- antérieurs au correctif (et toute saisie sans choix de mode) restent NULL,
-- le flux existant n'utilise pas ces colonnes.
ALTER TABLE "AppelDeFonds" ADD COLUMN IF NOT EXISTS "modeCalcul"   TEXT;
ALTER TABLE "AppelDeFonds" ADD COLUMN IF NOT EXISTS "sourceCalcul" TEXT;
