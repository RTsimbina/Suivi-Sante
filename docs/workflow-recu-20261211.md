# Workflow des dossiers REÇU — circuit complet (intervention du 11/12/2026)

Correction et achèvement du circuit de traitement des dossiers **REÇU** :
ACCUEIL → CONTRÔLE MÉDICAL (médecin-conseil) → DIC (directeur médical /
gestionnaire de portefeuille) → TECHNIQUE (responsable + collaborateurs) →
COMPTABILITÉ (assistant administratif), avec notifications in-app, verrouillage
post-transmission, historique non modifiable et machine à états stricte.

Principe respecté : **le socle existant testé a été conservé** (RBAC 4 couches,
barèmes/plafonds transactionnels, rapprochement ISA × Comptabilité, audit
immuable, imports contrôlés) — l'intervention comble les manques identifiés
sans rien reconstruire ni supprimer.

---

## 1. Machine à états (src/lib/statuts.ts — source de vérité)

Nouveaux statuts (Étape 4 du workflow) :

| Statut | Signification | Transitions sortantes | Acteurs |
|---|---|---|---|
| `RETOURNE_GESTIONNAIRE` | Retourné au gestionnaire de portefeuille nommé (TECHNIQUE) | → `VALIDE` | ADMIN, TECHNIQUE, R2-TECHNIQUE |
| `RETOURNE_DIRECTEUR_MEDICAL` | Retourné au directeur médical nommé (SANTE) | → `EN_ANALYSE`, `VALIDE` | ADMIN, SANTE |

Modifications :

- `VALIDE → REJETE` **réintroduit** (Étape 4 Option D) : rejet définitif par le
  responsable technique — **motif obligatoire ≥ 10 caractères** (garde serveur).
  La comptabilité ne rejette toujours pas (`EN_COMPTABILITE`/`EN_PAIEMENT` → REJETE refusés).
- `VALIDE → EN_COMPTABILITE` : le rôle `RESPONSABLE_SERVICE` rejoint le
  dispatching, avec **garde applicative** `serviceResponsable === 'TECHNIQUE'`.
- Décisions DIC : `DIC_ECHANGE_DECISIONS` (`APPROBEE` | `REJETEE`) portées par
  un échange de type `DECISION`.
- Rôle R2 : `ROLES_DISPATCH_TECHNIQUE` = ADMINISTRATEUR + TECHNIQUE +
  RESPONSABLE_SERVICE (portée TECHNIQUE vérifiée côté route).
- KPI : `SERVICE_PAR_STATUT` étendu (retours = responsabilité du service
  destinataire) — les périodes de performance suivent le circuit.

Nomenclature : la liste « exemples de statuts » du cahier est couverte par la
machine existante complétée — `EN ATTENTE DE RÉPONSE DIC` = `DicDemande.EN_ATTENTE`
(suivi par DIC en cours), `EXCLUSION PARTIELLE` = `EN_ANALYSE` + `montantExclu`
(tracé dans l'historique), `EN ATTENTE DE COMPTABILITÉ` = `EN_COMPTABILITE`.

## 2. Modèles et migration (prisma — `20261211160000_notifications_circuit_retours`)

**Strictement additive** (aucune donnée existante touchée) :

- Table **`Notification`** : une ligne par destinataire — `type`, `titre`,
  `message`, `dossierId` + `numeroDossier` (dénormalisé), `commentaire`,
  `lien` (chemin frontend direct), auteur **figé** (`expediteurId/Nom/Role`),
  `lue` + `lueSe`. Index `(destinataireId, lue)` et `(destinataireId, createdAt)`.
- **`DicEchange.decision`** (`APPROBEE`|`REJETEE`, NULL = avis historique) et
  **`DicEchange.pieces`** (JSON — liste d'URLs internes `/api/upload?id=…`).
- **`Dossier.techniqueAssigneeId`** (compte Utilisateur du service TECHNIQUE —
  le collaborateur assigné), **`retourDestinataireId`** (destinataire nommé du
  retour), **`retourMotif`**, **`retourneLe`**. `gestionnaireTechniqueId`
  (référentiel Gestionnaire, KPI) reste inchangé — les deux plans sont indépendants.

## 3. Backend — gardes serveur (PATCH /api/dossiers/[id])

- **Verrouillage post-transmission** : `ACCUEIL` ne peut plus agir sur un
  dossier dont le statut ≠ `RECU` (403 côté backend — la manipulation directe
  de requêtes API ne contourne pas l'interface). À la réception : transmission
  (`RECU → EN_ANALYSE`), rejet administratif et priorité restent possibles.
- **Rejet : commentaire obligatoire** (≥ 10 caractères) pour TOUTE transition
  vers `REJETE` — décision médicale (`motifRejet`, désormais saisisable par
  SANTE — c'était interdit par la garde précédente) comme rejet technique.
- **Retours** : destinataire nommé (compte actif du service attendu :
  TECHNIQUE pour le gestionnaire de portefeuille, SANTE pour le directeur
  médical) + motif ≥ 10 caractères ; champs `retour*` refusés hors transition
  de retour ; l'assignation technique est réinitialisée (le dossier quitte la
  file du collaborateur) ; les droits suivent la matrice (`RETOURNE_*` → …).
- **Dispatching** : `techniqueAssigneeId` réservé aux rôles du dispatch ;
  le collaborator doit être un compte TECHNIQUE **actif** ; l'assignation ne
  s'applique qu'à un dossier `VALIDE` ; R2 borné à sa portée
  (`serviceResponsable === 'TECHNIQUE'`) et au champs de dispatch
  (statut, assignation, retours, priorité) — tout autre champ → 403.
- **Notifications créées DANS la transaction** du PATCH (jamais de
  notification fantôme ; échec non bloquant) :
  - `RECU → EN_ANALYSE` : file du CONTRÔLE MÉDICAL (tous les SANTE actifs) ;
  - `→ VALIDE` : dispatching technique (TECHNIQUE + R2-TECHNIQUE) ;
  - `→ EN_COMPTABILITE` : service COMPTABILITÉ ;
  - `→ REJETE` : créateur du dossier (+ collaborateur technique éventuel) ;
  - `→ RETOURNE_*` : le destinataire nommé (avec le motif) ;
  - assignation `techniqueAssigneeId` : le collaborateur assigné.
  - L'expéditeur ne se notifie jamais lui-même ; les destinataires sont
    dédoublonnés et résolus côté serveur (comptes actifs).

## 4. DIC — décision tranchée (Étape 3)

`POST /api/dic/[dicId]/reponse` accepte désormais `decision` + `pieces` :

- **APPROBEE** → dossier **`VALIDE`** : barèmes et plafonds **re-vérifiés dans
  la transaction** (verrou `FOR UPDATE` du barème + re-vérification de la
  consommation annuelle — jamais de contournement du plafond par le DIC),
  traçabilité KPI synchronisée, notifications médecin initiateur + dispatching
  technique. Un avis simple (sans `decision`) conserve le comportement
  historique (retour au médecin, dossier EN_ANALYSE).
- **REJETEE** → dossier **`REJETE`** définitif, motif = contenu (≥ 10
  caractères obligatoires), historique conservé, notifications envoyées.
- **Pièces jointes** : chaque pièce est déposée via `/api/upload` (Justificatif
  du dossier, type AUTRE) et référencée dans `DicEchange.pieces` — visible et
  téléchargeable depuis l'onglet DIC et l'onglet Pièces.
- Création DIC : notification in-app au destinataire nommé, ou à la file du
  service destinataire (TECHNIQUE / SANTE) si aucun nommé.

## 5. Création et importation (Étape 1)

- `POST /api/dossiers` : notification `NOUVEAU_DOSSIER` au CONTRÔLE MÉDICAL
  (tous les SANTE actifs) dans la transaction de création.
- `POST /api/import` : écritures de ligne **atomiques** (dossier + étape KPI
  dans une transaction — le contrat d'anomalies par ligne est conservé) ;
  notification **agrégée** (une seule, anti-spam) au contrôle médical pour les
  imports EXCEL avec succès. La désignation nominative du médecin-conseil à
  l'import reste manuelle (point métier non fixé — voir §9).

## 6. Filtres et fichiers de travail

- `GET /api/dossiers` : nouveaux filtres `dateReceptionDu/Au`,
  `techniqueAssigneeId` (`moi` = résolu depuis le JWT), `aAssigner=1` (VALIDÉ
  sans collaborateur), `montantReclameMin/Max`, `montantExcluMin/Max`,
  `montantEligibleMin/Max`.
- `GET /api/annuaire?role=TECHNIQUE|SANTE` : annuaire minimal (id/nom/email)
  des comptes actifs pour les sélecteurs du dispatching et des retours
  (accès : ADMIN, TECHNIQUE, R2).

## 7. API notifications (§4 du cahier)

- `GET /api/notifications` : liste personnelle (30 dernières) + **compteur de
  non lues** ; filtre `destinataireId = JWT` **imposé** (aucun paramètre client
  ne peut lire celles d'un autre) ; `?nonLuesSeules=1`.
- `POST /api/notifications/[id]/lire` : marquer une notification lue (404 si
  elle n'appartient pas au compte).
- `POST /api/notifications/lire-tout` : tout marquer comme lu.
- Chaque notification porte : numéro du dossier, type d'action, nom + rôle de
  l'expéditeur (figés), destinataire, date/heure, commentaire éventuel et lien
  direct vers le dossier.

## 8. Frontend

- **Cloche de notifications** (bandeau supérieur) : compteur non lues, liste
  (badge « Nouveau », auteur, date, commentaire), marquage individuel/global,
  **actualisation sans reconnexion** (polling 30 s + retour d'onglet) et lien
  direct vers le dossier. `src/components/innova/notifications-cloche.tsx`.
- **Détail dossier — actions guidées** : le choix `REJETE` ouvre le dialogue
  de rejet (commentaire obligatoire), `RETOURNE_*` ouvre le dialogue de retour
  (destinataire depuis l'annuaire + motif) ; les erreurs serveur sont
  affichées telles quelles (messages explicites).
  `dossiers/dialogs-decision.tsx`, `dossier-header.tsx`, `use-dossier-detail.ts`.
- **Service Technique — nouvel onglet « Dossiers à traiter »** (premier
  onglet) : file « À assigner », « Mes dossiers assignés » (résolu serveur),
  « Retours en cours » ; actions : assigner (sélecteur de collaborateurs),
  transmission comptabilité, retours GP/DM, rejet — toutes gardées côté serveur.
  `technique/dispatch-dossiers-tab.tsx`.
- **Onglet DIC** : nature de la réponse (avis / APPROUVER / REJETER),
  dépôt de pièces jointes, badges de décision dans le fil des échanges,
  pièces cliquables. `dossiers/dic-tab.tsx`.
- **Table des Dossiers** : filtres avancés (dates de réception, montant
  demandé min/max, « mes dossiers assignés », « à assigner »).
- **R2** : accès aux vues `dossiers` et `technique` (défauts matrice
  `dossiers: MODIFICATION`, `technique: MODIFICATION` — la garde serveur
  borne à la portée TECHNIQUE).

## 9. Points métier à préciser (aucune règle inventée)

1. **Auto-assignation d'un médecin-conseil à la création/import** : le cahier
   demande l'assignation après création/import, sans désigner qui choisit le
   médecin. À ce jour : notification au service (tous les SANTE actifs) et
   assignation nominative manuelle (champ `gestionnaireControleMedicalId`,
   référentiel KPI) — une auto-assignation automatique nécessiterait la règle
   de répartition (charge, rotation, spécialité ?).
2. **Assistant administratif assigné à la comptabilité** : la transmission
   notifie tous les comptes COMPTABILITE actifs ; l'assignation nominative
   (`gestionnaireComptaId`) reste manuelle — la règle de désignation n'est pas
   fixée (rôle unique ? répartition ?).
3. **Retour au gestionnaire de portefeuille** : le destinataire est choisi
   parmi les comptes TECHNIQUE actifs — si un « portefeuille » doit être
   pré-associé à un gestionnaire précis, il manque la liaison dossier↔portefeuille.

## 10. Tests (vitest — 1509 tests verts)

- Nouveau : `src/app/api/dossiers/[id]/workflow-recu.test.ts` (30 tests —
  verrou ACCUEIL, rejet obligatoire, retours, dispatch, R2, notifications,
  transitions interdites) ; `src/app/api/notifications/notifications.test.ts`
  (6 tests — isolation stricte par compte) ; décisions DIC intégrées à
  `src/app/api/dic/dic.test.ts` (5 tests — APPROBEE/REJETEE/plafond/pièces).
- Adaptés aux nouvelles règles : `statuts.test.ts`, `circuit-cible.test.ts`,
  `comptes-demo.test.ts`, `permissions-utilisateur.test.ts` (invariant :
  défauts R2 alignés sur la baseline Edge), `technique-view.test.tsx`,
  `circuit-gardes.test.ts` (scénario priorité = dossier RECU), `import/route.test.ts`.

## 11. Déploiement

- Migration `20261211160000_notifications_circuit_retours` (idempotente) —
  appliquée en production par le chemin **exclusif** : workflow GitHub
  « Migration base de données » (sauvegarde pg_dump vérifiée → `migrate deploy`
  → `migrate status` strict).
- Le déploiement applicatif Vercel suit le push (build sans migration —
  inchangé).
