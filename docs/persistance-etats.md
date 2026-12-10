# Persistance des états après actualisation (F5 / Ctrl+R)

Ce document définit la stratégie de persistance des états de l'interface.
Objectif : **une actualisation ne doit jamais modifier arbitrairement le
comportement de la plateforme** — ni rouvrir ce que l'utilisateur a fermé,
ni perdre ce qu'il a explicitement choisi.

## 1. Taxonomie : chaque état a une stratégie adaptée à sa fonction

| Classe d'état | Mécanisme | Comportement au F5 | Exemples |
|---|---|---|---|
| **État temporaire** | `useState` | Réinitialisé — voulu | Saisie en cours (champ), onglet d'une modale, « voir tous » d'un expander |
| **Préférence de SESSION** | `usePreferenceSession` (sessionStorage) | **Conservé dans le même onglet** ; défaut fonctionnel dans un nouvel onglet ; purgé à la déconnexion | Bloc des comptes de démonstration (connexion), panneaux de filtres dépliables (Journal, Contrôle santé) |
| **Préférence persistante adressable** | **URL** (query params) | Conservé, partageable, retour arrière inclus | Vue (`?vue=`), onglet de vue (`?onglet=`), filtre de période (`?periodeMode=`), filtres de la Table des Dossiers (`?q=&statut=&urgents=&categorie=&page=`), filtres du portail (`?q=&statut=&page=`) |
| **Préférence persistante globale** | `localStorage` (next-themes) | Conservé entre sessions | Thème clair / sombre / système |

Règle générale : **ne pas ajouter de mécanisme de persistance systématique à
tous les composants**. Une saisie à moitié tapée n'est pas une préférence ;
un panneau que l'utilisateur a replié l'est.

## 2. Pourquoi chaque mécanisme

### URL — la source de vérité de la navigation
La vue, l'onglet, la période et les filtres des grandes tables vivent dans
l'URL (`src/lib/navigation.ts`, `src/lib/use-url-state.ts`,
`src/lib/periode-context.tsx`, `src/lib/filtres-dossiers-url.ts`). Avantages :
restauration exacte après F5, liens partageables, bouton retour cohérent,
**aucune divergence d'hydratation** (les `useSearchParams` sont identiques
serveur/client lors d'une charge complète).

### sessionStorage — la préférence de session (`src/lib/use-preference-session.ts`)
`usePreferenceSession(cle, defaut)` a la signature d'un `useState` : la
valeur enregistrée est réadoptée juste après l'hydratation, sans
`setState` dans un effet (règle `react-hooks/set-state-in-effect`) grâce à
`useSyncExternalStore` (même motif que `ThemeToggle`).

- Premier rendu = toujours le défaut (HTML serveur = premier rendu client).
- Le choix explicite écrit dans le store → composants partagés re-rendus.
- `purgerPreferencesSession()` est appelé par les **quatre sites de
  déconnexion** (`user-menu`, `profil/use-profil`, `use-portail-data`,
  page portail prestataire) : aucun réglage ni trace d'un utilisateur n'est
  réutilisé par le suivant dans le même onglet.

### Anomalie historique : `<details>` natif et Chromium
Le bloc « Comptes de démonstration » utilisait un `<details>` natif. Les
navigateurs Chromium **restaurent l'état `open` des `<details>` à
l'actualisation** (sérialisation d'état des formulaires) : le bloc
réapparaissait ouvert alors que l'utilisateur l'avait replié. Correction :
divulgation contrôlée (bouton `aria-expanded` + contenu conditionnel) —
fermé, le contenu est **absent du DOM**, donc rien à restaurer pour le
navigateur ; la préférence ne vit que dans notre sessionStorage.

## 3. Cours de course (race conditions) et double chargements

Les hooks de données principaux (Table des Dossiers, portail client,
Assurés) incrémentent un compteur de requêtes (`requeteSeq`) et **écartent
toute réponse obsolète** : quand deux requêtes partent en rafale, seule la
dernière peut écrire l'état. La recherche est débancée (300 ms) côté Table
des Dossiers **et** côté portail (avant : refetch à chaque frappe). Le
debounce écrit dans l'URL via le motif « optimiste dérivé » de
`useOngletUrl` (aucun `setState` dans un effet).

## 4. Garde-fous associés

- **Page restaurée hors limites** : si la page de l'URL dépasse le contenu
  réel (`totalPages`), retour automatique à la page 1 — jugé uniquement sur
  une réponse serveur réelle (`pagesServeur !== null`), jamais sur l'état
  initial vide (sinon la page restaurée serait annulée avant sa réponse).
- **Filtre invalide dans l'URL** : statut hors référentiel, catégorie
  inconnue, page non numérique → défaut fail-safe (`paramsVersFiltresDossiers`).
- **URL propre** : un filtre à sa valeur par défaut n'écrit pas de
  paramètre ; les miroirs URL ne réécrivent que leurs propres clés et
  préservent celles des autres (vue, onglet, période) — pas de boucle.

## 5. Matrice des tests (scénarios de persistance)

| Scénario | Test |
|---|---|
| Bloc comptes fermé par défaut, jamais ouvert sans clic | `login/page.test.tsx` — « garde le bloc des comptes FERMÉ par défaut » |
| Choix explicite conservé après remontage (F5) | `login/page.test.tsx` — « conserve le choix explicite » |
| Bloc replié reste replié après remontage | `login/page.test.tsx` — « garde le bloc FERMÉ après remontage » |
| Préférence de session : défaut / écriture / restauration / purge | `use-preference-session.test.ts` |
| Filtres Table des Dossiers restaurés de l'URL au montage | `dossiers-view.test.tsx` — « restaure les filtres depuis l'URL » |
| Filtres invalides → fail-safe | `filtres-dossiers-url.test.ts` |
| Onglet restauré depuis l'URL | `use-url-state.test.ts` |
| Période restaurée depuis l'URL | `periodes.test.ts` / `navigation.test.ts` |
| Anti-course : réponse obsolète ignorée | garde `requeteSeq` (couvert par les debounces consolidés des tests UX) |
