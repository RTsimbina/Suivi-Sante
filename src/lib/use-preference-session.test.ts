// @vitest-environment jsdom
/**
 * Tests de usePreferenceSession — préférences d'affichage de session.
 * Scénarios de persistance après actualisation :
 *   - nouvelle session (stockage vide) → défaut fonctionnel ;
 *   - choix explicite → restauré après remontage (équivalent F5) ;
 *   - choix explicite opposé au défaut → JAMAIS écrasé par le défaut ;
 *   - purgerPreferencesSession → plus aucune préférence réutilisée
 *     (scénario « changement d'utilisateur »).
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  usePreferenceSession,
  purgerPreferencesSession,
  clePreference,
  estClePreference,
} from './use-preference-session';

// Chaque test repart d'une session neuve : sessionStorage ET cache mémoire
// du module (purgerPreferencesSession purge les deux — comme à la déconnexion).
beforeEach(() => {
  purgerPreferencesSession();
});

afterEach(() => {
  purgerPreferencesSession();
});

describe('usePreferenceSession — préférence de session (équivalent F5)', () => {
  it('nouvelle session (stockage vide) : le défaut fonctionnel s\'applique', () => {
    const { result } = renderHook(() => usePreferenceSession('test:ouvert', false));
    expect(result.current[0]).toBe(false);
  });

  it('choix explicite : écrit dans sessionStorage et met à jour l\'état', () => {
    const { result } = renderHook(() => usePreferenceSession('test:ouvert', false));
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(window.sessionStorage.getItem(clePreference('test:ouvert'))).toBe('true');
  });

  it('choix explicite restauré après remontage (actualisation F5)', () => {
    // Session 1 : l'utilisateur déplie le bloc (action explicite).
    const premiere = renderHook(() => usePreferenceSession('test:ouvert', false));
    act(() => premiere.result.current[1](true));
    premiere.unmount();

    // Session 2 : remontage du composant après actualisation.
    const seconde = renderHook(() => usePreferenceSession('test:ouvert', false));
    act(() => {}); // purge les effets de restauration (RTL les exécute sous act)
    expect(seconde.result.current[0]).toBe(true);
  });

  it('choix explicite masqué : reste masqué après remontage (jamais rouvert)', () => {
    // Défaut « ouvert » (panneau de filtres) : l'utilisateur le referme.
    const premiere = renderHook(() => usePreferenceSession('journal:filtres', true));
    act(() => premiere.result.current[1](false));
    premiere.unmount();

    const seconde = renderHook(() => usePreferenceSession('journal:filtres', true));
    act(() => {});
    expect(seconde.result.current[0]).toBe(false);
  });

  it('valeur fonctionnelle : le modificateur reçoit la valeur précédente', () => {
    const { result } = renderHook(() => usePreferenceSession('test:compteur', 0));
    act(() => result.current[1]((p) => p + 1));
    act(() => result.current[1]((p) => p + 1));
    expect(result.current[0]).toBe(2);
    expect(window.sessionStorage.getItem(clePreference('test:compteur'))).toBe('2');
  });

  it('valeur stockée corrompue : ignorée, le défaut s\'applique et l\'entrée est nettoyée au premier chargement', () => {
    // Clé UNIQUE, jamais touchée par les tests précédents : les hooks encore
    // montés de l'écran précédent ne peuvent pas l'avoir mise en cache —
    // comme une vraie première charge après une écriture corrompue.
    const cleCorrompue = clePreference('test:corrompu');
    window.sessionStorage.setItem(cleCorrompue, '{pas-du-json');
    const { result } = renderHook(() => usePreferenceSession('test:corrompu', false));
    act(() => {});
    expect(result.current[0]).toBe(false);
    // L'entrée illisible est nettoyée (pas de déchet en session).
    expect(window.sessionStorage.getItem(cleCorrompue)).toBeNull();
  });

  it('purgerPreferencesSession ne supprime QUE les clés préfixées', () => {
    window.sessionStorage.setItem(clePreference('a'), '1');
    window.sessionStorage.setItem(clePreference('b'), '2');
    window.sessionStorage.setItem('theme-autre-module', 'dark');
    purgerPreferencesSession();
    expect(window.sessionStorage.getItem(clePreference('a'))).toBeNull();
    expect(window.sessionStorage.getItem(clePreference('b'))).toBeNull();
    // Clé hors préfixe : inchangée (n'appartient pas à ce module).
    expect(window.sessionStorage.getItem('theme-autre-module')).toBe('dark');
  });

  it('estClePreference / clePreference : invariant du préfixe', () => {
    expect(estClePreference(clePreference('x'))).toBe(true);
    expect(estClePreference('autre:cle')).toBe(false);
  });
});
