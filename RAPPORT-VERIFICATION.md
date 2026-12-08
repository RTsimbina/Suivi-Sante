# Rapport de vérification des migrations — base Neon production

Généré par le workflow « Vérifier migrations (lecture seule) ». Vérification STRICTEMENT en lecture : `pg_dump`, `prisma migrate status` et `SELECT` sur `information_schema` / `_prisma_migrations` — aucune écriture en base, aucune donnée métier lue (métadonnées de schéma uniquement).

- **Date (UTC)** : 2026-12-08 11:06:17
- **Run** : [`48046121603`](https://github.com/RTsimbina/Suivi-Sante/actions/runs/48046121603)
- **Branche / commit vérifié** : `main` / `5e96eb58fab49ff7409c8a7b0aefa96df821c19f`
- **Tables attendues trouvées** : 7 / 7
- **Colonnes « Dossier » attendues trouvées** : 20 / 20
- **Journal `_prisma_migrations`** : 24 appliquée(s), 0 en anomalie

## 1. Sauvegarde préalable (pg_dump vérifié)

Produite AVANT toute vérification par `scripts/backup-db.sh` (contrôles intégrés : lisibilité via `pg_restore --list`, taille non nulle, empreinte SHA-256). Le dump reste sur le runner et N'EST PAS publié en artifact (dépôt public) ; seuls nom, taille et empreinte figurent ci-dessous.

```
total 148K
-rw-r--r-- 1 runner runner 144K Dec  8 11:06 suivi-sante-20261208-110606.dump
-rw-r--r-- 1 runner runner  107 Dec  8 11:06 suivi-sante-20261208-110606.dump.sha256

3bf440d46e47863f784cb70b6e685545631a8dcdc3550a74c0a72c0ad5e17eff  backups/suivi-sante-20261208-110606.dump
```

## 2. prisma migrate status (code de sortie : 0)

```
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "neondb", schema "public" at "ep-wild-wind-aietkisa.c-4.us-east-1.aws.neon.tech"

24 migrations found in prisma/migrations

Database schema is up to date!
```

## 3. Tables attendues (migrations additives récentes)

- ✅ `DicDemande`
- ✅ `DicEchange`
- ✅ `RapprochementLigne`
- ✅ `EtapeTraitement`
- ✅ `EtapeSuspension`
- ✅ `ObjectifDelai`
- ✅ `SeuilAlerteKpi`

## 4. Colonnes « Dossier » attendues (migrations additives récentes)

- ✅ `priorite`
- ✅ `motifPriorite`
- ✅ `prioriteParId`
- ✅ `prioriteLe`
- ✅ `montantExclu`
- ✅ `montantEligible`
- ✅ `typeExclusion`
- ✅ `motifExclusion`
- ✅ `excluParId`
- ✅ `excluLe`
- ✅ `montantISA`
- ✅ `referenceISA`
- ✅ `montantCompta`
- ✅ `referenceCompta`
- ✅ `dateRapprochement`
- ✅ `rapprochementPar`
- ✅ `ecartRapprochement`
- ✅ `numeroTP`
- ✅ `numeroFacture`
- ✅ `nombreFactures`

## 5. Journal _prisma_migrations

- ✅ `20260904000000_baseline_postgresql`
- ✅ `20260904100000_courriel_sortant`
- ✅ `20260909100000_courriel_evenement`
- ✅ `20260911100000_montants_decimal_18_2`
- ✅ `20260911101000_bot_sessions`
- ✅ `20260916120000_email_contact_principal`
- ✅ `20260917100000_prestataire_stat_statut_juridique`
- ✅ `20260923090000_audit_operation_id`
- ✅ `20260924110000_prestataires_exception_doublons`
- ✅ `20261029100000_societes_consolidation`
- ✅ `20261029110000_bareme_validite_datee`
- ✅ `20261030090000_session_revocation`
- ✅ `20261117090000_audit_journal_immutabilite_truncate`
- ✅ `20261120090000_index_coeur`
- ✅ `20261123054021_kpi_collaborateurs`
- ✅ `20261123110000_utilisateur_service_responsable`
- ✅ `20261123120000_dossier_controle_medical_assignation`
- ✅ `20261124130000_index_performance`
- ✅ `20261201100000_renommage_expediteur`
- ✅ `20261201110000_role_par_defaut_supprime`
- ✅ `20261203100000_circuit_dic_exclusion_priorite_rapprochement`
- ✅ `20261204100000_saisie_reglement_champs_facture`
- ✅ `20261207130250_suppression_reception_courriels`
- ✅ `20261208100000_factures_dossier`

## Verdict global

✅ **CONFORME** — la chaîne de migrations Prisma est complète et à jour sur la base de production Neon : aucune migration en attente ni en échec, les 7 tables et les 20 colonnes attendues existent, sauvegarde vérifiée.
