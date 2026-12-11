# Rapport de vérification des migrations — base Neon production

Généré par le workflow « Vérifier migrations (lecture seule) ». Vérification STRICTEMENT en lecture : `pg_dump`, `prisma migrate status` et `SELECT` sur `information_schema` / `_prisma_migrations` — aucune écriture en base, aucune donnée métier lue (métadonnées de schéma uniquement).

- **Date (UTC)** : 2026-12-11 10:48:29
- **Run** : [`48767063393`](https://github.com/RTsimbina/InnovA/actions/runs/48767063393)
- **Branche / commit vérifié** : `main` / `7c4fee7967a3b00abbe12cd5998861a7ee8a0a5a`
- **Tables attendues trouvées** : 7 / 7
- **Colonnes « Dossier » attendues trouvées** : 20 / 20
- **Journal `_prisma_migrations`** : 29 appliquée(s), 1 en anomalie

## 1. Sauvegarde préalable (pg_dump vérifié)

Produite AVANT toute vérification par `scripts/backup-db.sh` (contrôles intégrés : lisibilité via `pg_restore --list`, taille non nulle, empreinte SHA-256). Le dump reste sur le runner et N'EST PAS publié en artifact (dépôt public) ; seuls nom, taille et empreinte figurent ci-dessous.

```
total 192K
-rw-r--r-- 1 runner runner 186K Dec 11 10:48 innova-20261211-104823.dump
-rw-r--r-- 1 runner runner  102 Dec 11 10:48 innova-20261211-104823.dump.sha256

e26adedadaeffdbf754962efcf7fa8cc2cf247c2a7ae10958053be552dc706e9  backups/innova-20261211-104823.dump
```

## 2. prisma migrate status (code de sortie : 0)

```
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "neondb", schema "public" at "ep-wild-wind-aietkisa.c-4.us-east-1.aws.neon.tech"

29 migrations found in prisma/migrations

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
- ✅ `20261208120000_numero_demande_dossier`
- ✅ `20261209100000_appels_fonds_mode_calcul`
- ✅ `20261209120000_budget_famille`
- ✅ `20261211120000_permissions_utilisateur`
- ❌ `20261211120000_permissions_utilisateur` — ANNULEE
- ✅ `20261211140000_guide_aide`

## Verdict global

❌ **NON CONFORME** — au moins un contrôle a échoué (migration en attente ou en échec et/ou objet manquant) : voir les sections ci-dessus et `verification/verdict.txt` dans l'artifact du run.
