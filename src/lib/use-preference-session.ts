'use client';

/**
 * ─── Préférences d'affichage de session (sessionStorage) ───────────────────
 *
 * Sépare clairement les états temporaires des préférences persistantes.
 * Chaque état de l'interface a une stratégie adaptée à sa fonction :
 *
 *   État temporaire            → useState          : réinitialisé à chaque
 *     (saisie en cours,          actualisation — c'est voulu.
 *     onglet d'une modale)
 *   Préférence de SESSION      → usePreferenceSession (ce module) : le choix
 *     (panneau ouvert/fermé,     EXPLICITE de l'utilisateur survit à
 *     bloc dépliable)            F5/Ctrl+R dans le même onglet, n'est PAS
 *                                partagé entre onglets (sessionStorage) et
 *                                n'est jamais réutilisé après une
 *                                déconnexion (purgerPreferencesSession).
 *   Préférence persistante     → URL (vue, onglet, période, filtres de la
 *     (partageable, adressable)  Table des Dossiers) ou localStorage (thème,
 *                                géré par next-themes).
 *
 * POURQUOI sessionStorage : ces préférences décrivent la session de travail
 * courante. Un nouvel onglet doit repartir du défaut fonctionnel, et un
 * changement d'utilisateur ne doit jamais hériter des préférences du
 * précédent (les clés sont purgées à la déconnexion).
 *
 * POURQUOI useSyncExternalStore (et pas useState + effet de restauration) :
 *   - la valeur du premier rendu (serveur ET hydratation) est TOUJOURS le
 *     défaut — aucun HTML divergent entre serveur et client ;
 *   - la préférence enregistrée est réadoptée par le mécanisme interne de
 *     useSyncExternalStore juste après l'hydratation, SANS setState dans un
 *     effet (règle react-hooks/set-state-in-effect) ;
 *   - les écritures notifient les abonnés : tous les composants qui partagent
 *     la clé se re-rendent ensemble (source de vérité unique).
 * Le comportement est déterministe et ne dépend jamais de la restauration
 * d'état des formulaires du navigateur — le quirk Chromium qui ré-ouvre les
 * <details> natifs au F5/Ctrl+R même quand l'utilisateur les avait repliés.
 * ────────────────────────────────────────────────────────────────────────── */

import { useCallback, useSyncExternalStore } from 'react';

/** Préfixe de toutes les clés écrites par ce module (purge sélective). */
const PREFIXE = 'innova:pref:';

/** Clé complète d'une préférence (testée aussi par purgerPreferencesSession). */
export function clePreference(cle: string): string {
  return PREFIXE + cle;
}

/** Renvoie true si la clé appartient au préfixe des préférences de session. */
export function estClePreference(cle: string): boolean {
  return cle.startsWith(PREFIXE);
}

// ─── Store module : cache mémoire + abonnés par clé ─────────────────────────
// Le cache donne une identité STABLE aux valeurs lues (exigence de
// useSyncExternalStore : getSnapshot doit renvoyer la même référence tant que
// la valeur n'a pas changé) et évite de parser le JSON à chaque rendu.
const cache = new Map<string, unknown>();
const ecouteurs = new Map<string, Set<() => void>>();

function abonner(cle: string, cb: () => void): () => void {
  let ensemble = ecouteurs.get(cle);
  if (!ensemble) {
    ensemble = new Set();
    ecouteurs.set(cle, ensemble);
  }
  ensemble.add(cb);
  return () => {
    ensemble!.delete(cb);
    if (ensemble!.size === 0) ecouteurs.delete(cle);
  };
}

function notifier(cle: string): void {
  ecouteurs.get(cle)?.forEach((cb) => cb());
}

/** Valeur stockée pour une clé (null = rien de stocké), cache hydraté à la première lecture. */
function lireStore<T>(cle: string): T | null {
  if (cache.has(cle)) return cache.get(cle) as T | null;
  try {
    const brut = window.sessionStorage.getItem(cle);
    if (brut === null) {
      cache.set(cle, null);
      return null;
    }
    const valeur = JSON.parse(brut) as T;
    cache.set(cle, valeur);
    return valeur;
  } catch {
    // Valeur corrompue ou étrangère : l'ignorer pour que le défaut
    // s'applique, et ne pas laisser une entrée illisible en session.
    try {
      window.sessionStorage.removeItem(cle);
    } catch {
      // Stockage indisponible.
    }
    cache.set(cle, null);
    return null;
  }
}

/** Écrit la valeur (cache + sessionStorage) et notifie les abonnés. */
function ecrireStore<T>(cle: string, valeur: T): void {
  cache.set(cle, valeur);
  try {
    window.sessionStorage.setItem(cle, JSON.stringify(valeur));
  } catch {
    // Quota / navigation privée : la préférence n'est pas persistée, l'état
    // courant reste pleinement utilisable pour la session.
  }
  notifier(cle);
}

/**
 * Préférence d'affichage persistée pour la durée de la session (sessionStorage).
 * Même signature qu'un useState : valeur + modificateur (direct ou
 * fonctionnel). La valeur enregistrée est réadoptée juste après l'hydratation.
 *
 * @param cle    clé stable et unique du réglage (ex. 'journal:filtres')
 * @param defaut valeur fonctionnelle par défaut (nouvelle session)
 */
export function usePreferenceSession<T>(
  cle: string,
  defaut: T,
): [T, (valeur: T | ((precedente: T) => T)) => void] {
  const cleComplete = clePreference(cle);
  // Indicateur de montage : false pendant l'hydratation (snapshot serveur),
  // true dès le premier rendu post-hydratation — la valeur stockée n'entre
  // JAMAIS dans le HTML rendu côté serveur (aucune divergence).
  const monte = useSyncExternalStore(
    videAbonnement,
    lireVrai,
    lireFaux,
  );
  // Valeur stockée (null = rien de stocké → défaut fonctionnel).
  const stocke = useSyncExternalStore<T | null>(
    (cb) => abonner(cleComplete, cb),
    () => lireStore<T>(cleComplete),
    () => null,
  );

  const maj = useCallback(
    (valeur: T | ((precedente: T) => T)) => {
      const precedente = lireStore<T>(cleComplete);
      const suivante =
        typeof valeur === 'function'
          ? (valeur as (p: T) => T)(precedente ?? defaut)
          : valeur;
      ecrireStore(cleComplete, suivante);
    },
    [cleComplete, defaut],
  );

  return [(monte && stocke !== null ? stocke : defaut) as T, maj];
}

// Abonnement vide (jamais notifié) : l'indicateur de montage bascule par le
// mécanisme interne de useSyncExternalStore après l'hydratation.
function videAbonnement(): () => void {
  return () => {};
}
function lireVrai(): boolean {
  return true;
}
function lireFaux(): boolean {
  return false;
}

/**
 * Purge TOUTES les préférences d'affichage de session (toutes les clés
 * préfixées). À appeler à la DÉCONNEXION : aucun réglage ni trace d'un
 * utilisateur ne doit être réutilisé par le suivant dans le même onglet
 * (scénario « changement d'utilisateur »). Les composants montés retournent
 * aussitôt à leur défaut (notification). Sans effet si le stockage est
 * indisponible.
 */
export function purgerPreferencesSession(): void {
  try {
    const aSupprimer: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const cle = window.sessionStorage.key(i);
      if (cle && estClePreference(cle)) aSupprimer.push(cle);
    }
    for (const cle of aSupprimer) {
      window.sessionStorage.removeItem(cle);
      // Retour à l'état froid : l'entrée de cache est SUPPRIMÉE (pas mise à
      // null) pour que la lecture suivante réévalue sessionStorage — une
      // valeur écrite en dehors du module ou corrompue est réexaminée puis
      // nettoyée, et les composants montés notifiés retombent au défaut.
      cache.delete(cle);
      notifier(cle);
    }
  } catch {
    // Stockage indisponible : rien à purger.
  }
}
