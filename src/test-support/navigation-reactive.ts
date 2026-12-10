/**
 * navigation-reactive.ts — mock partagé de next/navigation pour les tests.
 *
 * Simule le routeur Next.js de façon RÉALISTE : l'URL vit dans un store
 * partagé ; router.push/replace la mettent à jour et useSearchParams s'y
 * abonne pour re-rendre le composant avec les nouveaux paramètres — comme
 * le vrai routeur. Indispensable pour les composants dont l'état (vue,
 * onglet, filtres) vit dans l'URL : cliquer un filtre/onglet doit réellement
 * mettre à jour l'URL et relancer les requêtes ; on peut aussi pré-régler
 * l'URL avant le rendu pour simuler un chargement F5 sur une adresse donnée.
 *
 * Usage dans un fichier de test :
 *
 *   import { navigationReactive, navigationEtat } from '@/test-support/navigation-reactive';
 *   vi.mock('next/navigation', navigationReactive);
 *   // restaurer l'URL initiale entre les tests :
 *   afterEach(() => { navigationEtat.url = '/'; });
 *   // simuler un chargement (F5) sur une URL précise :
 *   navigationEtat.url = '/?vue=dossiers&statut=PAYE';
 */
import type { Mock } from 'vitest';

/** État partagé : URL courante + abonnés aux changements d'URL. */
export const navigationEtat = {
  url: '/',
  ecouteurs: new Set<() => void>(),
};

/** Met à jour l'URL et notifie les abonnés (routeur réel : un seul évènement). */
function definirUrl(u: string): void {
  if (navigationEtat.url === u) return; // URL identique ⇒ aucun évènement
  navigationEtat.url = u;
  for (const ecoute of navigationEtat.ecouteurs) ecoute();
}

/**
 * Fabrique du mock (passée à vi.mock — résolue paresseusement par Vitest,
 * après l'initialisation des imports du fichier de test).
 */
export async function navigationReactive() {
  // Abonnement par état React : compatible RTL/act (useSyncExternalStore +
  // fake timers pose des problèmes de flush dans certains tests).
  const { useEffect, useState } = await import('react');
  return {
    usePathname: () => navigationEtat.url.split('?')[0],
    useRouter: () => ({
      push: (u: string) => definirUrl(u),
      replace: (u: string) => definirUrl(u),
      back: (() => {}) as unknown as Mock,
    }),
    useSearchParams: () => {
      const [, setVersion] = useState(0);
      useEffect(() => {
        const ecoute = () => setVersion((v) => v + 1);
        navigationEtat.ecouteurs.add(ecoute);
        return () => {
          navigationEtat.ecouteurs.delete(ecoute);
        };
      }, []);
      return new URLSearchParams(navigationEtat.url.split('?')[1] ?? '');
    },
  };
}
