# Migration du domaine des emails — procédure d'exploitation

Historique : la plateforme a déjà réalisé une migration de domaine d'emails,
de `@smartflow.mg` vers `@suivisante.mg`, gérée par le module
`src/lib/seed/installation.ts` (ARC-01) au moment de l'installation d'une
base. Le mécanisme est désormais générique : le domaine cible est paramétrable
par la variable d'environnement **`SEED_EMAIL_DOMAIN`** (défaut :
`suivisante.mg`, comportement historique inchangé).

Cette procédure prépare la bascule vers un domaine de la marque (par exemple
`@innova.mg`) sans interruption de service et sans perte d'accès.

## 1. Prérequis (aucune action possible depuis le dépôt)

1. **Enregistrer le domaine cible** (ex. `innova.mg`) chez le registrar, sous
   le contrôle du titulaire de la marque.
2. **Vérifier le domaine chez le fournisseur d'emails (Resend)** : ajouter le
   domaine dans Resend et publier les enregistrements DNS qu'il fournit
   (SPF, DKIM, MX selon le cas) ; attendre la validation.
3. Décider du calendrier : la bascule change les identifiants de connexion de
   tous les comptes — prévenir les utilisateurs (les anciens emails ne sont
   plus des identifiants valides après la bascule).

## 2. Bascule de la base de production

1. Positionner le secret d'environnement de l'installation :
   `SEED_EMAIL_DOMAIN=innova.mg` (dans les secrets d'environnement utilisés
   par l'installation / la recréation de base).
2. Déclencher la recréation de base gardiennée (workflow « Recréer la base de
   production », sauvegarde préalable automatique en `innova-*.dump`) :
   au moment de l'installation, le seed migre automatiquement les emails des
   deux domaines source connus (`@smartflow.mg` et `@suivisante.mg`) vers
   `@innova.mg`. La migration est idempotente : ré-exécuter avec le même
   domaine ne réécrit rien.
3. Mettre à jour le catalogue des comptes de démonstration : le domaine des
   emails de démonstration est défini dans les outils d'exploitation
   (`prisma/seed-demo.ts`, constantes de `src/components/innova/…` affichées
   sur la page de connexion et assertions de tests associées). Remplacer
   `suivisante.mg` par le domaine cible dans ces constantes, puis re-déclencher
   « Activer l'environnement de démonstration » pour recréer les comptes démo
   et le build d'affichage.
4. Vérifier la connexion d'un compte de chaque rôle avec le nouvel email
   (page de connexion, comptes affichés) et l'envoi réel d'un email sortant
   (le domaine doit être validé dans Resend avant toute bascule).

## 3. Outils d'exploitation (déjà dé-couplés)

Les sondes des workflows (`protection-acces.yml`, `activer-env-demo.yml`)
détectent les e-mails affichés par leur forme (`[a-z0-9.-]+@[a-z0-9.-]+\.[a-z]{2,}`),
plus par le domaine : elles survivent à la bascule sans modification.
Le script `scripts/audit-performance-1m.sh` accepte `EMAIL_ADMIN` et
`MOT_PASSE_ADMIN` (défauts : compte admin de démonstration actuel).

## 4. Références à ne pas confondre

- `suivisante.mg` comme **domaine d'emails** : couvert par cette procédure.
- `mail.suivisante.mg` (configuration DNS Resend, tests DNS) : disparaît
  avec la bascule du domaine — mettre à jour `resend.test.ts` et la
  documentation d'installation lors de l'opération.
- **Repository GitHub** `RTsimbina/InnovA` et **projet Vercel** : renommés
  séparément (opérations d'infrastructure), sans lien avec les emails.
