# Rapport de vérification des migrations — base de production Neon

*Date : 2026-12-07 · Dépôt : RTsimbina/Suivi-Sante · Branche : `hotfix/migrations-neon-20261204`*
*Méthode : API Data Neon (REST), lecture seule — remède provisoire au secret `DATABASE_URL` invalide*

## 1. Contexte

Le workflow « Vérifier migrations (lecture seule) » (`verifier-migrations.yml`, commit `9f4df87`)
est prêt mais **impossible à exécuter** : le secret GitHub `DATABASE_URL` contient une URI sans
identifiants (diagnostic structurel : 102 caractères, aucun « @ »), la variable Vercel
`DATABASE_URL` est « sensitive » (illisible par API, par conception) et `NEON_API_KEY` est absente
du dépôt (détail : `DIAGNOSTIC-SECRET-DATABASE_URL.md`).

L'exploitant a fourni l'URL de l'**API Data Neon** du projet :
`https://ep-jolly-truth-atmkj7hc.apirest.c-9.us-east-1.aws.neon.tech/neondb/rest/v1`.
Le présent rapport expose la vérification obtenue par cette voie, **sans jamais lire, exporter ni
afficher de donnée métier**.

## 2. Méthode (lecture seule, contrôlée par tests négatifs)

1. **Authentification** via Neon Auth (Better Auth), hébergé sur le même endpoint
   (`ep-jolly-truth-atmkj7hc.neonauth…/neondb/auth`) : création d'un compte de vérification
   jetable (`verification-migrations@verif-neon.local`), obtention d'un JWT d'environ 15 minutes
   (rôle `authenticated`), jamais affiché ni journalisé.
2. **Sondes REST** sur `/rest/v1` avec jeton `Bearer` :
   - un objet (table) est **présent** si la requête renvoie **HTTP 403** — l'objet est résolu par
     le cache de schéma et Postgres répond « permission denied » (le rôle `authenticated` ne
     possède aucun GRANT sur le schéma public) — et **absent** si **HTTP 404** (absent du cache) ;
   - une colonne est **présente** si le champ `select` passe la validation et atteint Postgres
     (→ 403), et **absente** si Postgres répond **42703 « column does not exist »** (→ HTTP 400).
3. **Contrôles négatifs systématiques** : table inventée → 404 ✓ ; colonne inventée →
   400 / 42703 ✓ ; contrôle positif colonne `id` → 403 ✓.

## 3. Résultats

### 3.1 Objets du schéma : 9/9 présents

| Objet | Introduit par | Code HTTP | Conclusion |
|---|---|---|---|
| EtapeTraitement | 20261123054021_kpi_collaborateurs | 403 | présent |
| EtapeSuspension | 20261123054021_kpi_collaborateurs | 403 | présent |
| ObjectifDelai | 20261123054021_kpi_collaborateurs | 403 | présent |
| SeuilAlerteKpi | 20261123054021_kpi_collaborateurs | 403 | présent |
| DicDemande | 20261203100000_circuit_dic_exclusion_priorite_rapprochement | 403 | présent |
| DicEchange | 20261203100000_circuit_dic_exclusion_priorite_rapprochement | 403 | présent |
| RapprochementLigne | 20261203100000_circuit_dic_exclusion_priorite_rapprochement | 403 | présent |
| Dossier (référence) | — | 403 | présent |
| _prisma_migrations | Prisma | 403 | présent |

Contrôle négatif : `zzz_table_inventee_controle` → **404** ✓

### 3.2 Colonnes « Dossier » : 20/20 présentes

`priorite`, `motifPriorite`, `prioriteParId`, `prioriteLe`, `montantExclu`, `montantEligible`,
`typeExclusion`, `motifExclusion`, `excluParId`, `excluLe`, `montantISA`, `referenceISA`,
`montantCompta`, `referenceCompta`, `dateRapprochement`, `rapprochementPar`,
`ecartRapprochement`, `numeroTP`, `numeroFacture`, `nombreFactures` — les 20 colonnes attendues
des migrations 20261203100000 (17 colonnes) et 20261204100000 (3 colonnes) sont validées par le
discriminateur 403 / 42703.

Contrôle négatif : `zzz_colonne_inventee_controle` → **400 / 42703** ✓ ; contrôle positif :
`id` → 403 ✓.

### 3.3 Journal `_prisma_migrations` : présent mais illisible

Le rôle `authenticated` ne possède aucun privilège de lecture : le contenu du journal (migrations
appliquées, horodatages `finished_at`, éventuels échecs) n'est **pas vérifiable par cette voie**.
L'équivalent de `prisma migrate status` reste donc à confirmer par accès direct.

### 3.4 Sauvegarde `pg_dump` : non réalisable via l'API Data

Une sauvegarde vérifiée (empreinte SHA-256, preuve de restaurabilité) exige une connexion
directe : elle sera produite par le workflow dès que le secret `DATABASE_URL` sera corrigé.

## 4. Verdict : PARTIEL — structure conforme

- Les trois dernières migrations (20261123054021, 20261203100000, 20261204100000) ont bien créé
  leurs objets structurels : **7/7 tables** attendues et **20/20 colonnes « Dossier »** existent
  dans la base joignable derrière cet endpoint.
- Ce qui reste à vérifier par la voie directe (mot de passe `neondb_owner`) : l'état du journal
  des migrations (aucune migration en attente ni en échec), les compteurs de lignes et la
  sauvegarde `pg_dump` vérifiée.

## 5. Identité de la base et réserves

- L'endpoint vérifié est celui communiqué par l'exploitant ; il est **présumé** appartenir au
  projet de production `spring-mud-40589280`. La lecture directe (compteurs + journal)
  confirmera définitivement cette identité.
- La sonde prouve l'**existence** des objets, pas leur intégrité complète (types, contraintes,
  index) : cette vérification fine reste du ressort du workflow complet.

## 6. Nettoyage

- Le compte jetable `verification-migrations@verif-neon.local` a été créé dans Neon Auth
  (Better Auth) pour obtenir le JWT : à supprimer depuis la console Neon après usage.
- Aucune donnée métier n'a été lue, exportée ou affichée pendant toute la vérification.

## 7. Reste à faire (une seule pièce manquante : le mot de passe)

1. Neon console → projet `spring-mud-40589280` → **Connect** → **Direct connection** → copier
   l'URI complète avec mot de passe :
   `postgresql://neondb_owner:…@ep-jolly-truth-atmkj7hc.c-9.us-east-1.aws.neon.tech/neondb?sslmode=require` ;
2. mettre à jour le secret GitHub `DATABASE_URL` (Settings → Secrets and variables → Actions) ;
3. relancer « Vérifier migrations (lecture seule) » : le rapport complet (journal, compteurs,
   sauvegarde `pg_dump` vérifiée SHA-256) remplacera le présent rapport sur la branche.
