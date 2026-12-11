/**
 * api-permissions.ts — Permissions des routes API (module PUR).
 * ────────────────────────────────────────────────────────────────────────────
 * Contenu extrait de src/lib/authorize.ts (P1 révocation de sessions) :
 * le middleware Edge (src/proxy.ts) importe matchPermission — un module
 * Edge ne peut pas dépendre de Prisma (src/lib/db). authorize.ts garde le
 * re-export pour la compatibilité des imports existants (routes + tests)
 * tout en ajoutant la vérification serveur de révocation de session.
 *
 * ⚠️  Ce module doit rester SANS dépendance Node (aucun import de db, fs,
 *     crypto Node) : il est évalué dans le runtime Edge.
 */

import type { RoleType } from './auth-context';

// ─── Définition des permissions par rôle ────────────────────────────────────

/**
 * Définit quel rôle peut accéder à quelle ressource API.
 * Chaque clé est un préfixe de route API.
 * La valeur est un objet avec :
 *   - roles: liste des rôles autorisés
 *   - methods: (optionnel) méthodes HTTP restrictives { method: [roles] }
 *
 * ⚠️ RÈGLE STRICTE : Le rôle SANTE ne doit JAMAIS avoir accès aux rapports financiers.
 *    Routes financières (réservées ADMINISTRATEUR + COMPTABILITE uniquement) :
 *    - /api/reporting (rapports PDF, suivi contrats, appels de fonds)
 *    - /api/appels-fonds (CRUD appels de fonds)
 *    - /api/comptabilite/* (imports comptables, suivi paiements)
 *    - /api/kpis (indicateurs financiers : montants, paiements)
 *    SANTE a un accès LECTURE SEULE (GET) à : /api/contrats, /api/assures,
 *    /api/prestataires, /api/technique/societes, /api/societes, /api/ia,
 *    /api/portail, /api/dossiers.
 *    L'assistant (/api/assistant) est accessible aux 8 rôles : l'isolation
 *    des données est appliquée côté serveur par le moteur (scope par rôle).
 */
export const API_PERMISSIONS: Record<
  string,
  {
    roles: RoleType[];
    methods?: Partial<Record<string, RoleType[]>>;
    /**
     * Rôles en LECTURE SEULE sur la ressource (consultation de modules,
     * cahier des charges « deux niveaux d'administration ») : le rôle obtient
     * GET/HEAD même s'il n'est pas dans `roles`, mais toute écriture est
     * refusée au middleware Edge. Le raffinement individuel (matrice
     * d'accès, surcharges par utilisateur) s'applique ensuite côté Node
     * (src/lib/authorize.ts) — jamais à l'inverse.
     */
    readOnly?: RoleType[];
    /**
     * Méthodes réellement exportées par la route (allowlist) : toute méthode
     * hors liste est refusée au Edge (403) au lieu d'atteindre la route pour
     * un 405 — la config reflète la réalité des handlers et l'invariant de la
     * matrice reste vrai (une écriture fantôme n'est jamais « passable »).
     */
    only?: string[];
  }
> = {
  '/api/portail-client': {
    roles: ['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'ADMINISTRATEUR'],
  },
  // P2-02 : export CSV/PDF des dossiers autorisés — mêmes rôles que la
  // lecture (périmètre société et confidentialité NSS identiques).
  '/api/portail-client/export': {
    roles: ['PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'ADMINISTRATEUR'],
  },
  // ─── Portail Prestataire (rôles externes prestataires de soins) ─────────
  // L'identité du prestataire est résolue CÔTÉ SERVEUR (JWT → liaison par
  // e-mail) : aucun prestataireId transmis par le navigateur n'est accepté.
  '/api/portail-prestataire': {
    roles: ['PRESTATAIRE', 'ADMINISTRATEUR'],
  },
  '/api/dossiers': {
    // RESPONSABLE_SERVICE (R2) : consultation de la Table des Dossiers +
    // actions de DISPATCHING du service TECHNIQUE (workflow REÇU 2026-12,
    // Étape 4) — les écritures restent bornées côté route par la garde
    // applicative serviceResponsable === 'TECHNIQUE'.
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE', 'RESPONSABLE_SERVICE', 'PORTAIL_CLIENT', 'CONTACT_ENTREPRISE'],
    // DG : consultation globale (cahier « Direction Générale » — Table des
    // Dossiers), écritures refusées au Edge (surcharges individuelles possibles
    // côté Node via la matrice d'accès).
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'], // Créer un dossier
      PUT: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
      DELETE: ['ADMINISTRATEUR'],
      PATCH: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE', 'RESPONSABLE_SERVICE'], // Changer statut + dispatching technique (gardes applicatives)
      // ACCUEIL sur PATCH (A-03) : uniquement le glisser-déposer Kanban —
      // transitions RECU → EN_ANALYSE / REJETE (DOSSIER_ROLE_TRANSITIONS).
      // La route /api/dossiers/[id] borne ce rôle au seul champ `statut` :
      // aucune modification générale de dossier n'est ouverte à ACCUEIL.
      // SANTE sur PATCH (R3) : uniquement le champ `gestionnaireControleMedicalId`
      // (assignation native du contrôle médical, onglet Traitement KPI) — garde
      // applicatif symétrique dans la route /api/dossiers/[id] : statut,
      // montants et assignations des services du circuit restent refusés.
      // PORTAIL_CLIENT et CONTACT_ENTREPRISE : lecture seule (GET)
    },
  },
  // ─── Workflow REÇU 2026-12 — Notifications in-app ──────────────────────────
  // Strictement personnelles (filtre destinataireId = JWT dans la route) :
  // tous les rôles internes, y compris DG — « marquer comme lue » est une
  // action personnelle, pas une mutation de données métier.
  '/api/notifications': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
  },
  // Annuaire minimal (id/nom/email/role des comptes ACTIFS) pour les
  // sélecteurs du dispatching technique et des retours : gestionnaire de
  // portefeuille (TECHNIQUE) et directeur médical (SANTE). R2 gardé côté
  // route (serviceResponsable === 'TECHNIQUE' inutile ici : lecture de
  // noms de comptes uniquement, données non sensibles).
  '/api/annuaire': {
    // ACCUEIL : affectation nominative du médecin-conseil à la transmission
    // (refonte espaces de travail). SANTE : destinataires des retours (au
    // directeur médical / au gestionnaire de portefeuille) — lecture de noms
    // de comptes uniquement, données non sensibles.
    roles: ['ADMINISTRATEUR', 'TECHNIQUE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'SANTE'],
    only: ['GET'],
  },
  '/api/kpis': {
    // Tableau de bord — le CONTENU est scopé par rôle DANS LA ROUTE
    // (kpis/route.ts) : ADMINISTRATEUR + DIRECTION_GENERALE (lecture seule)
    // reçoivent les agrégats stratégiques globaux ; TECHNIQUE et
    // COMPTABILITE ne reçoivent que la section de leur périmètre (celle que
    // leur vue affiche) — jamais les agrégats DG. ACCUEIL n'a aucun
    // consommateur de cette route : retiré. SANTE volontairement exclu :
    // données financières.
    roles: ['ADMINISTRATEUR', 'TECHNIQUE', 'COMPTABILITE', 'RESPONSABLE_SERVICE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET'],
  },
  // Espace de travail personnel (« Mon tableau de bord ») : le serveur mesure
  // l'utilisateur authentifié (JWT) — le périmètre est fail-closed
  // (src/lib/espace-travail.ts) : DG / Administrateur en consultation.
  '/api/tableau-de-bord': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    only: ['GET'],
  },
  // ─── Module KPI — Performance des collaborateurs ─────────────────────────
  // Consultation GLOBALE (tableaux de bord, exports, alertes) :
  // ADMINISTRATEUR + DIRECTION_GENERALE (R1 — consultation globale sans le
  // compte admin) + RESPONSABLE_SERVICE (R2 — portée FORCÉE côté serveur à
  // son service, cf. resoudrePerimetreKpi / routes : tout paramètre service
  // contradictoire est écrasé, fail-closed si aucun service associé).
  // Le PARAMÉTRAGE (objectifs, seuils) reste réservé à ADMINISTRATEUR :
  // aucune entrée DIRECTION_GENERALE / RESPONSABLE_SERVICE ici.
  '/api/kpi/performance': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE'],
    only: ['GET'],
  },
  // Fiche individuelle (bouton « Voir ») : mêmes rôles que le tableau de
  // synthèse (la fiche s'ouvre DEPUIS ce tableau — les rôles internes n'ont
  // pas ce module ; leur espace personnel reste /api/kpi/ma-performance).
  // R2 : consultation bornée à son service, fail-closed sans service associé.
  // La route force de toute façon le périmètre (resoudrePerimetreKpi).
  '/api/kpi/performance/detail': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE'],
    only: ['GET'],
  },
  '/api/kpi/export': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE'],
    only: ['GET'],
  },
  '/api/kpi/alertes': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE'],
    only: ['GET'],
  },
  '/api/kpi/objectifs': {
    roles: ['ADMINISTRATEUR'],
  },
  '/api/kpi/seuils': {
    roles: ['ADMINISTRATEUR'],
  },
  // Espace personnel : l'identifiant mesuré est TOUJOURS celui du JWT
  // (côté serveur, cf. /api/kpi/ma-performance) — aucun contournement
  // possible via URL/paramètre, quel que soit le rôle.
  '/api/kpi/ma-performance': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
  },
  // Contrôle médical : étapes hors circuit des statuts, rôles habilités SANTE
  // (rôle « Contrôle Santé ») et ADMINISTRATEUR.
  '/api/controle-medical': {
    roles: ['SANTE', 'ADMINISTRATEUR'],
    // DG : supervision des contrôles et résultats (lecture seule).
    readOnly: ['DIRECTION_GENERALE'],
  },
  '/api/ia': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET'],
  },
  '/api/assistant': {
    roles: [
      'ADMINISTRATEUR',
      'DIRECTION_GENERALE',
      'ACCUEIL',
      'TECHNIQUE',
      'COMPTABILITE',
      'SANTE',
      'PORTAIL_CLIENT',
      'CONTACT_ENTREPRISE',
      'PRESTATAIRE',
    ],
    methods: {
      GET: [
        'ADMINISTRATEUR',
        'DIRECTION_GENERALE',
        'ACCUEIL',
        'TECHNIQUE',
        'COMPTABILITE',
        'SANTE',
        'PORTAIL_CLIENT',
        'CONTACT_ENTREPRISE',
        'PRESTATAIRE',
      ],
      POST: [
        'ADMINISTRATEUR',
        'DIRECTION_GENERALE',
        'ACCUEIL',
        'TECHNIQUE',
        'COMPTABILITE',
        'SANTE',
        'PORTAIL_CLIENT',
        'CONTACT_ENTREPRISE',
        'PRESTATAIRE',
      ],
    },
  },
  '/api/import': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL'],
    // DG : supervision de l'activité du service Accueil — lecture seule.
    readOnly: ['DIRECTION_GENERALE'],
  },
  '/api/comptabilite/import-suivi': {
    roles: ['ADMINISTRATEUR', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'COMPTABILITE'],
    },
  },
  '/api/comptabilite/import-sage': {
    roles: ['ADMINISTRATEUR', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'COMPTABILITE'],
    },
  },
  // ─── Circuit cible §1 — rapprochement ISA × Comptabilité ───────────────────
  // POST = lancer le rapprochement (acte comptable — peut déclencher
  // EN_PAIEMENT sur correspondance conforme). GET = liste de contrôle lisible
  // par TECHNIQUE et COMPTABILITE (anomalies visibles par les deux services).
  // La confirmation manuelle d'un rapprochement partiel reste comptable
  // (POST sur /confirmer, hérité du préfixe).
  '/api/comptabilite/rapprochement': {
    roles: ['ADMINISTRATEUR', 'COMPTABILITE', 'TECHNIQUE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET', 'POST'],
    methods: {
      POST: ['ADMINISTRATEUR', 'COMPTABILITE'],
    },
  },
  '/api/technique/import-isa': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE'],
  },
  // ─── Circuit cible §2 — DIC (demande d'informations complémentaires) ───────
  // POST = créer une DIC (médecin conseil) OU répondre à une DIC reçue
  // (destinataire). Les gardes applicatives de /api/dic et /api/dic/[dicId]/
  // reponse distinguent les deux actions ; GET = consultation des demandes et
  // échanges (membres internes). Chemin statique : la matrice est à base de
  // préfixes littéraux.
  '/api/dic': {
    // Workflow REÇU 2026-12 : le responsable du service TECHNIQUE (R2) lit
    // les DIC pour dispatcher en connaissance de cause — la RÉPONSE reste
    // gardée par la route (destinataire nommé + rôles habilités du
    // destinataire, RESPONSABLE_SERVICE volontairement hors liste POST).
    roles: ['ADMINISTRATEUR', 'SANTE', 'TECHNIQUE', 'RESPONSABLE_SERVICE'],
    // DG : consultation des demandes DIC dans le circuit dossiers — GET seul.
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'SANTE', 'TECHNIQUE'],
    },
  },
  '/api/contrats': {
    roles: ['ADMINISTRATEUR', 'COMPTABILITE', 'SANTE', 'PORTAIL_CLIENT', 'CONTACT_ENTREPRISE'],
    readOnly: ['DIRECTION_GENERALE'],
    // GET/POST (racine) + PUT/DELETE ([id]) — PATCH n'est pas exporté.
    only: ['GET', 'POST', 'PUT', 'DELETE'],
    methods: {
      POST: ['ADMINISTRATEUR'],
      PUT: ['ADMINISTRATEUR'],
      DELETE: ['ADMINISTRATEUR'],
      // SANTE, PORTAIL_CLIENT, CONTACT_ENTREPRISE : lecture seule (GET)
    },
  },
  '/api/appels-fonds': {
    roles: ['ADMINISTRATEUR', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'COMPTABILITE'],
      PUT: ['ADMINISTRATEUR', 'COMPTABILITE'],
      DELETE: ['ADMINISTRATEUR'],
    },
  },
  '/api/portail': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    // POST = recherche de dossiers (sémantique lecture, utilisée par la vue
    // portail et le chatbot pour tous les rôles internes). Seules GET/POST
    // sont exportées par la route.
    only: ['GET', 'POST'],
  },
  '/api/upload': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
    // SANTE exclu : upload réservé aux rôles opérationnels
  },
  '/api/reporting': {
    roles: ['ADMINISTRATEUR', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
  },
  '/api/technique/exclusions': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE', 'COMPTABILITE', 'ACCUEIL'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET'],
  },
  '/api/technique/societes': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE', 'SANTE', 'ACCUEIL', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET', 'POST'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
      PUT: ['ADMINISTRATEUR', 'TECHNIQUE'],
      DELETE: ['ADMINISTRATEUR'],
      // SANTE, ACCUEIL, COMPTABILITE : lecture seule (GET)
    },
  },
  '/api/technique/baremes': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE', 'ACCUEIL', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    // La route n'exporte que POST (création) — la lecture passe par /api/baremes.
    only: ['POST'],
    methods: {
      POST: ['ADMINISTRATEUR'],
      PUT: ['ADMINISTRATEUR'],
      DELETE: ['ADMINISTRATEUR'],
    },
  },
  '/api/assures': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE', 'PORTAIL_CLIENT', 'CONTACT_ENTREPRISE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET', 'POST', 'PUT', 'DELETE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
      PUT: ['ADMINISTRATEUR', 'TECHNIQUE'],
      DELETE: ['ADMINISTRATEUR', 'TECHNIQUE'],
      // SANTE, PORTAIL_CLIENT, CONTACT_ENTREPRISE : lecture seule (GET)
    },
  },
  '/api/assures/import': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
    },
  },
  '/api/prestataires': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET', 'POST', 'PUT', 'DELETE'],
    methods: {
      // CRUD complet : Administrateur ET Service Technique (spécification
      // « Gestion des prestataires »). ACCUEIL/COMPTABILITE/SANTE : lecture
      // seule (GET). Contrôle serveur — jamais uniquement côté interface.
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
      PUT: ['ADMINISTRATEUR', 'TECHNIQUE'],
      DELETE: ['ADMINISTRATEUR', 'TECHNIQUE'],
    },
  },
  '/api/prestataires/verifier-doublons': {
    // Contrôle de lecture réservé aux profils de saisie (avant enregistrement)
    roles: ['ADMINISTRATEUR', 'TECHNIQUE'],
  },
  '/api/prestataires/groupes': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    readOnly: ['DIRECTION_GENERALE'],
    // L'interface appelle GET (liste) et POST (création de groupe) — aucune
    // autre méthode n'est utilisée.
    only: ['GET', 'POST'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
    },
  },
  '/api/prestataires/societes/sync': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE'],
  },
  '/api/prestataires/societes': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET', 'POST', 'PATCH', 'DELETE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
      PATCH: ['ADMINISTRATEUR', 'TECHNIQUE'],
      DELETE: ['ADMINISTRATEUR'],
      // SANTE : lecture seule (GET)
    },
  },
  '/api/bot-messages': {
    roles: ['ADMINISTRATEUR'],
  },
  '/api/bot-status': {
    roles: ['ADMINISTRATEUR'],
  },
  '/api/email-mensuel': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL'],
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      DELETE: ['ADMINISTRATEUR'],
    },
  },
  '/api/email-config': {
    roles: ['ADMINISTRATEUR'],
  },
  // ─── Service de messagerie centralisé ────────────────────────────────────
  '/api/mail': {
    roles: ['ADMINISTRATEUR'], // GET = logs et suivi des envois
    methods: {
      GET: ['ADMINISTRATEUR'],
    },
  },
  '/api/mail/send': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
    },
  },
  '/api/mail/process': {
    roles: ['ADMINISTRATEUR', 'TECHNIQUE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
    },
  },
  '/api/mail/dns-check': {
    roles: ['ADMINISTRATEUR'], // GET = statut SPF / DKIM / DMARC du domaine
  },
  '/api/alertes': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
  },
  '/api/entreprise-contacts': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'ACCUEIL'],
      PUT: ['ADMINISTRATEUR', 'ACCUEIL'],
      DELETE: ['ADMINISTRATEUR'],
    },
  },
  '/api/societes': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE', 'CONTACT_ENTREPRISE'],
    readOnly: ['DIRECTION_GENERALE'],
    // PUT/PATCH non exportés par la route (POST/DELETE suffisent au CRUD).
    only: ['GET', 'POST', 'DELETE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
      DELETE: ['ADMINISTRATEUR'],
      // SANTE, CONTACT_ENTREPRISE : lecture seule (GET)
    },
  },
  '/api/baremes': {
    // Lecture : tous les rôles internes du circuit. Écriture : le SERVICE
    // TECHNIQUE est habilité à créer un nouveau barème (POST — nouvelle
    // version) et à rectifier un barème existant (PATCH — activer/désactiver)
    // ; le retrait administratif (DELETE) reste réservé à l'administrateur.
    roles: ['ADMINISTRATEUR', 'TECHNIQUE', 'ACCUEIL', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    methods: {
      POST: ['ADMINISTRATEUR', 'TECHNIQUE'],
      PUT: ['ADMINISTRATEUR', 'TECHNIQUE'],
      PATCH: ['ADMINISTRATEUR', 'TECHNIQUE'],
      DELETE: ['ADMINISTRATEUR'],
    },
  },
  '/api/sante/verifier-assure': {
    // Recherche d'assuré (flux de consultation / création de dossier) :
    // l'espace est hors matrice — utilitaire de lecture, périmètre inchangé.
    roles: ['ADMINISTRATEUR', 'SANTE', 'ACCUEIL', 'TECHNIQUE', 'DIRECTION_GENERALE'],
  },
  '/api/sante/simuler-acte': {
    roles: ['ADMINISTRATEUR', 'SANTE', 'ACCUEIL', 'TECHNIQUE'],
    // DG : consultation du module Contrôle Santé — la simulation est un acte
    // technique refusé (lecture seule).
    readOnly: ['DIRECTION_GENERALE'],
  },
  '/api/sante/actes-assure': {
    roles: ['ADMINISTRATEUR', 'SANTE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET'],
  },
  '/api/profil': {
    // DIRECTION_GENERALE + RESPONSABLE_SERVICE ajoutés (A-08) : les 2 rôles
    // créés par les évolutions R1/R2 n'avaient accès NI à la consultation de
    // leur profil NI au changement de mot de passe (403 fail-closed). Le
    // préfixe couvre aussi /profil/changer-mot-de-passe, /historique, /avatar.
    // PRESTATAIRE ajouté (comptes de démonstration, même logique A-08) :
    // le 3e rôle externe était le seul du référentiel sans accès à SON
    // propre profil (403) — l'identité reste résolue côté serveur depuis le
    // JWT (token.email) : il ne consulte et modifie que son propre compte.
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE', 'PORTAIL_CLIENT', 'CONTACT_ENTREPRISE', 'PRESTATAIRE', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE'],
  },
  '/api/utilisateurs': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'],
    // DG posé en baseline COMPLÈTE (cahier : « Consulter et gérer les comptes
    // utilisateurs selon les permissions accordées ») : le niveau requis est
    // ensuite appliqué par la matrice côté Node — défaut DG = CONSULTATION
    // (GET seul) ; écriture uniquement sur surcharge explicite de
    // l'Administrateur système (MODIFICATION/ADMINISTRATION sur le module
    // Gestion Utilisateurs). Les autres rôles restent refusés au Edge.
    methods: {
      GET: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'],
      POST: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'],
      PUT: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'],
      PATCH: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'],
      DELETE: ['ADMINISTRATEUR', 'DIRECTION_GENERALE'],
    },
  },
  '/api/historique-parametres': {
    // Journal de Bord — DG : consultation des historiques (lecture seule).
    roles: ['ADMINISTRATEUR'],
    readOnly: ['DIRECTION_GENERALE'],
  },
  '/api/entreprises': {
    roles: ['ADMINISTRATEUR', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    readOnly: ['DIRECTION_GENERALE'],
    only: ['GET'],
  },
  // ─── Aide & Prise en main — guides (cahier §1 et §2) ───────────────────────
  // Lecture pour tous les rôles internes. Les écritures sont posées en
  // baseline POUR TOUS (extension par surcharge, modèle /api/utilisateurs) :
  // la matrice côté Node applique le niveau requis (MODIFICATION sur le
  // module « aide ») — ADMIN + DG écrivent (défauts), les rôles de service
  // sont refusés sauf surcharge explicite de l'administrateur.
  '/api/aide': {
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    methods: {
      GET: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
      POST: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
      PUT: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
      DELETE: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    },
  },
  // ─── Gestion des accès — matrice de permissions (ADMINISTRATEUR) ─────────
  // L'espace unique d'administration des accès (cahier §4 règle 1) : lecture
  // et écriture des surcharges individuelles, journalisées. Le raffinement
  // par utilisateur s'applique côté Node (authorize.ts) sur les modules.
  '/api/permissions': {
    roles: ['ADMINISTRATEUR'],
    methods: {
      GET: ['ADMINISTRATEUR'],
      PUT: ['ADMINISTRATEUR'],
    },
  },
  '/api/permissions/mes-permissions': {
    // Niveaux EFFECTIFS de l'utilisateur connecté (filtre des menus côté
    // client) — rôles internes uniquement (les portails externes gardent
    // leur isolation par liaison serveur, hors matrice).
    roles: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    methods: {
      GET: ['ADMINISTRATEUR', 'DIRECTION_GENERALE', 'RESPONSABLE_SERVICE', 'ACCUEIL', 'TECHNIQUE', 'COMPTABILITE', 'SANTE'],
    },
  },
};

export interface PermissionCheckResult {
  allowed: boolean;
  error: string;
  status: number;
}

/**
 * Vérifie si un rôle est autorisé à accéder à une route API avec une méthode HTTP.
 *
 * Utilise le PLUS LONG préfixe correspondant dans API_PERMISSIONS pour gérer
 * correctement les sous-routes (ex: /api/assures/import doit matcher
 * /api/assures/import et non /api/assures).
 *
 * ⚠️  DÉFAUT D'ACCÈS (default-deny) : toute route API non déclarée
 *     dans API_PERMISSIONS est automatiquement refusée (403).
 *
 * ⚠️  FONCTION PARTAGÉE : utilisée par `authorizeRequest` (routes API, Node)
 *     ET par le middleware `src/proxy.ts` (Edge). Ne pas y introduire de
 *     dépendance Node-specific.
 */
export function matchPermission(
  pathname: string,
  method: string,
  userRole: RoleType
): PermissionCheckResult {
  // Trouver le préfixe le plus long qui correspond
  let matchedPrefix = '';
  for (const prefix of Object.keys(API_PERMISSIONS)) {
    if (pathname.startsWith(prefix) && prefix.length > matchedPrefix.length) {
      matchedPrefix = prefix;
    }
  }

  // Route non définie dans les permissions → accès refusé par défaut
  if (!matchedPrefix) {
    return {
      allowed: false,
      error: 'Route API non reconnue.',
      status: 403,
    };
  }

  const permission = API_PERMISSIONS[matchedPrefix];
  const upperMethod = method.toUpperCase();
  const estLecture = upperMethod === 'GET' || upperMethod === 'HEAD';

  // Allowlist des méthodes réellement exportées par la route (si déclarée).
  if (permission.only && !permission.only.includes(upperMethod)) {
    return {
      allowed: false,
      error: `Méthode ${upperMethod} non supportée sur cette ressource.`,
      status: 403,
    };
  }

  // Rôles en lecture seule (DG — consultation des modules) : GET/HEAD ok,
  // toute écriture refusée au Edge — même si les `methods` étaient élargies.
  if (permission.readOnly?.includes(userRole)) {
    if (estLecture) {
      return { allowed: true, error: '', status: 200 };
    }
    return {
      allowed: false,
      error: `Consultation seule : le rôle '${userRole}' ne peut pas effectuer l'action ${upperMethod} sur cette ressource.`,
      status: 403,
    };
  }

  // Vérifier les permissions par méthode (si défini)
  if (permission.methods && permission.methods[upperMethod]) {
    const allowedRoles = permission.methods[upperMethod];
    if (!allowedRoles.includes(userRole)) {
      return {
        allowed: false,
        error: `Accès refusé. Le rôle '${userRole}' ne peut pas effectuer l'action ${upperMethod} sur cette ressource.`,
        status: 403,
      };
    }
    return { allowed: true, error: '', status: 200 };
  }

  // Sinon vérifier les rôles généraux
  if (!permission.roles.includes(userRole)) {
    return {
      allowed: false,
      error: `Accès refusé. Le rôle '${userRole}' n'est pas autorisé à accéder à cette ressource.`,
      status: 403,
    };
  }

  return { allowed: true, error: '', status: 200 };
}
