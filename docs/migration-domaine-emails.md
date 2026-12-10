# Migration du domaine des emails — procédure d'exploitation

Historique : la plateforme a déjà réalisé une migration de domaine d'emails,
de `@smartflow.mg` vers `@suivisante.mg`, gérée par le module
`src/lib/seed/installation.ts` (ARC-01) au moment de l'installation d'une
base. Le mécanisme est désormais générique : le domaine cible est paramétrable
par la variable d'environnement **`SEED_EMAIL_DOMAIN`** (défaut :
`suivisante.mg`, comportement historique inchangé).

Cette procédure prépare la bascule vers un domaine de la marque (par exemple
`@innova.mg`) sans interruption de service et sans perte d'accès.

> **Statut (10/12/2026)** : les **identifiants de connexion** sont basculés
> vers `@innova.mg` — catalogue `src/lib/comptes-demo.ts`, seeds, affichage
> de connexion, tests, scripts et UPDATE SQL direct en base (règle ARC-01 :
> remplacement du seul suffixe, 24 identifiants `Utilisateur` + 5 emails
> `Assure` liés, comptages vérifiés). Mot de passe interne de démonstration :
> `InnovA@2026` (externe : `Contact@2026`, inchangé). La **partie ENVOI**
> reste à réaliser : mode PRÉPARER (Resend + records DNS) puis `SMTP_FROM` —
> l'envoi continue depuis `@suivisante.mg` jusqu'à la vérification DNS. Le
> workflow BASCULER reste disponible pour les bascules futures et le retour
> arrière (`SEED_EMAIL_DOMAIN=suivisante.mg`).

## 1. Prérequis (aucune action possible depuis le dépôt)

1. **Enregistrer le domaine cible** (ex. `innova.mg`) chez le registrar, sous
   le contrôle du titulaire de la marque.
2. **Vérifier le domaine chez le fournisseur d'emails (Resend)** : ajouter le
   domaine dans Resend et publier les enregistrements DNS qu'il fournit
   (SPF, DKIM, MX selon le cas) ; attendre la validation.
3. Décider du calendrier : la bascule change les identifiants de connexion de
   tous les comptes — prévenir les utilisateurs (les anciens emails ne sont
   plus des identifiants valides après la bascule).

## 2. Exécution de la bascule (workflow gardienné)

**Prérequis (état du 10/12/2026) :**

1. Le domaine `innova.mg` est **enregistré** (DNS chez Cloudflare : NS
   `paige`/`giancarlo.ns.cloudflare.com`) mais **aucun record Resend n'y est
   publié** (pas de DKIM `resend._domainkey`, MX de type parking) ;
2. le secret GitHub **`MAIL_API_KEY` n'existe pas** (le garde-fou du mode
   PRÉPARER l'a confirmé le 10/12/2026). Le créer en copiant la clé API
   Resend du compte (visible dans Vercel → Settings → Environment Variables
   → `MAIL_API_KEY`, ou dans Resend → API Keys) :
   `gh secret set MAIL_API_KEY --repo RTsimbina/InnovA --body "<clé>"` —
   l'application de test d'envoi « mail-test-send.yml » utilise le même
   secret.

La bascule est automatisée par le workflow
« Emails — bascule du domaine des identifiants »
(`.github/workflows/migrer-domaine-emails.yml`), en deux modes :

1. **PRÉPARER** (aucune donnée touchée, relançable à volonté) : crée le
   domaine dans le compte Resend de la plateforme (API, secret
   `MAIL_API_KEY`), affiche les enregistrements DNS à publier chez le
   registrar (Cloudflare) — MX, SPF, DKIM — et sonde le statut de
   vérification. Publier les records affichés dans la zone Cloudflare du
   domaine, puis relancer en PRÉPARER jusqu'à « verified ».
2. **BASCULER** (confirmation exacte « BASCULER-EMAILS » exigée) : vérifie le
   statut « verified » chez Resend, prend une sauvegarde pg_dump vérifiée
   (`innova-*.dump`), applique l'UPDATE SQL des identifiants — règle
   identique au seed ARC-01 (remplacement du seul suffixe, emails déjà au
   domaine cible ignorés, comptages avant/après vérifiés) — positionne la
   variable Vercel `SEED_EMAIL_DOMAIN`, committe le catalogue de
   démonstration et les tests (`@ancien → @cible`), redéploie la production
   et exécute les contrôles post-bascule (`/api/health`, affichage /login).

Champ d'application : les identifiants de connexion des comptes et
l'affichage du catalogue de démonstration. La bascule du domaine d'ENVOI
reste manuelle et suit les records du mode PRÉPARER : domaine d'envoi dans
Resend, variable `SMTP_FROM` (env Vercel) et tests de configuration DNS
(`src/lib/mail/resend.test.ts`, `src/lib/mail/dns.test.ts`) — aucune donnée
d'application n'est affectée par cette deuxième étape.

La recréation de base par dump n'est PAS requise pour la bascule : le seed
ARC-01 (`SEED_EMAIL_DOMAIN`) et l'UPDATE SQL du workflow appliquent la même
règle idempotente sur la base existante.

Domaine de marque sur Vercel : attacher le domaine au projet « innova » avec
le workflow « Vercel — liaison du domaine de marque »
(`.github/workflows/lier-domaine-vercel.yml`), publier les records Vercel
dans la zone Cloudflare, puis (domaine vérifié) activer l'option de mise à
jour du secret `VERCEL_APP_URL`.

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
