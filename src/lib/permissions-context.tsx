'use client';

/**
 * permissions-context.tsx — Niveaux d'accès EFFECTIFS de l'utilisateur connecté.
 * ────────────────────────────────────────────────────────────────────────────
 * Fournit la matrice (module → niveau) chargée depuis
 * /api/permissions/mes-permissions à la coque (page.tsx) et expose :
 *   - useNiveauVue(vue)    : niveau effectif d'un module ;
 *   - usePeutModifier(vue) : niveau ≥ MODIFICATION (masquage des actions) ;
 *   - usePeutConsulter(vue): niveau > AUCUN.
 *
 * ⚠️ L'interface n'est qu'un confort : la décision de sécurité reste côté
 * serveur (src/lib/authorize.ts + pare-feu Edge). Masquer un bouton évite un
 * 403, mais un appel forgé est de toute façon refusé par l'API.
 */

import { createContext, useContext, type ReactNode } from 'react';
import { ORDRE_NIVEAU, niveauAuMoins, type NiveauPermission } from './modules-permissionnables';

const NiveauxContext = createContext<Record<string, NiveauPermission>>({});

export function NiveauxProvider({
  niveaux,
  children,
}: {
  niveaux: Record<string, NiveauPermission>;
  children: ReactNode;
}) {
  return <NiveauxContext.Provider value={niveaux}>{children}</NiveauxContext.Provider>;
}

/** Niveau effectif d'un module pour l'utilisateur connecté ('AUCUN' si absent). */
export function useNiveauVue(vue: string): NiveauPermission {
  return useContext(NiveauxContext)[vue] ?? 'AUCUN';
}

/** Le module est visible/accessible (> AUCUN). */
export function usePeutConsulter(vue: string): boolean {
  return ORDRE_NIVEAU[useNiveauVue(vue)] > ORDRE_NIVEAU.AUCUN;
}

/** Le module autorise les modifications (≥ MODIFICATION). */
export function usePeutModifier(vue: string): boolean {
  return niveauAuMoins(useNiveauVue(vue), 'MODIFICATION');
}
