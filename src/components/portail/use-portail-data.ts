'use client';

/**
 * use-portail-data.ts — Hook de chargement du portail (découpage P2-01),
 * avec la pagination serveur des dossiers (P2-02B) : page / limit / search /
 * statut sont envoyés au backend et CONSERVÉS lors du changement de page
 * (un changement de filtre ramène automatiquement à la page 1).
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { usePeriode } from '@/lib/periode-context';
import {
  paramsVersFiltresDossiers,
  urlAvecFiltresDossiers,
} from '@/lib/filtres-dossiers-url';
import { purgerPreferencesSession } from '@/lib/use-preference-session';
import type { PortailData } from './types';

interface FiltresDossiers {
  page: number;
  limit: number;
  search: string;
  statut: string;
}

const FILTRES_INITIAUX: FiltresDossiers = { page: 1, limit: 50, search: '', statut: '' };

export function usePortailData() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { queryString: qsPeriode, libelle: libellePeriode } = usePeriode();
  const [data, setData] = useState<PortailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Densité d'affichage (nombre par page) : état LOCAL — pas une sélection
  // adressable ; page / recherche / statut vivent dans l'URL ci-dessous.
  const [limit, setLimit] = useState(FILTRES_INITIAUX.limit);

  // ─── Filtres : source de vérité = URL ─────────────────────────────────
  // /portail?q=...&statut=...&page=N — après F5/Ctrl+R, retour arrière ou
  // partage de lien, les filtres affichés sont conservés (avant : useState
  // sec — les filtres revenaient à leur état initial à l'actualisation).
  // Mémo indexé sur la chaîne de paramètres : identité stable entre rendus
  // sans changement d'URL (aucun refetch parasite).
  const paramsStr = searchParams.toString();
  const filtresUrl = useMemo(
    () => paramsVersFiltresDossiers(new URLSearchParams(paramsStr)),
    [paramsStr],
  );
  const filtres: FiltresDossiers = useMemo(
    () => ({
      page: filtresUrl.page,
      limit,
      search: filtresUrl.recherche,
      statut: filtresUrl.statut,
    }),
    [filtresUrl, limit],
  );

  const role = session?.user?.role as string;
  const isPortailUser = role === 'PORTAIL_CLIENT' || role === 'CONTACT_ENTREPRISE';

  // Rediriger les utilisateurs non-portail-client (internes → dashboard,
  // prestataires → leur portail dédié)
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login');
    } else if (status === 'authenticated' && role === 'PRESTATAIRE') {
      router.push('/portail-prestataire');
    } else if (status === 'authenticated' && !isPortailUser) {
      router.push('/');
    }
  }, [status, role, isPortailUser, router]);

  // Charger les données du portail (dossiers paginés côté serveur)
  // Garde anti-course : une réponse obsolète (requête plus ancienne qui
  // aboutit après une plus récente) ne doit jamais écraser les données.
  const requeteSeq = useRef(0);
  const fetchData = useCallback(async () => {
    const seq = ++requeteSeq.current;
    try {
      setLoading(true);
      setError('');
      const params = new URLSearchParams();
      if (qsPeriode) {
        for (const [k, v] of new URLSearchParams(qsPeriode)) params.set(k, v);
      }
      params.set('page', String(filtres.page));
      params.set('limit', String(filtres.limit));
      if (filtres.search) params.set('search', filtres.search);
      if (filtres.statut) params.set('statut', filtres.statut);

      const res = await fetch(`/api/portail-client?${params.toString()}`);
      if (res.status === 401) { router.push('/login'); return; }
      if (!res.ok) {
        const err = await res.json();
        setError(err.erreur || 'Erreur de chargement.');
        return;
      }
      const json = await res.json();
      // Course de requêtes : une requête plus récente a été lancée depuis.
      if (seq !== requeteSeq.current) return;
      setData(json);
    } catch {
      if (seq !== requeteSeq.current) return;
      setError('Erreur réseau. Veuillez réessayer.');
    } finally {
      if (seq === requeteSeq.current) setLoading(false);
    }
  }, [router, qsPeriode, filtres]);

  useEffect(() => {
    if (isPortailUser) fetchData();
  }, [isPortailUser, fetchData]);

  const handleLogout = async () => {
    // Purge des préférences d'affichage de session AVANT la déconnexion :
    // aucun réglage ni trace de cet utilisateur ne doit être réutilisé par
    // le suivant dans le même onglet (scénario « changement d'utilisateur »).
    purgerPreferencesSession();
    await signOut({ callbackUrl: '/login' });
  };

  /**
   * Met à jour filtres + page via l'URL (router.replace — pas d'entrée
   * d'historique pour un filtre) : un changement de filtre (limit/search/
   * statut) ramène automatiquement à la page 1 — un seul fetch par mise à
   * jour (déclenché par le changement d'URL, pas par un état local).
   */
  const majFiltres = useCallback((partiel: Partial<FiltresDossiers>) => {
    const suivants = {
      page: filtres.page,
      search: filtres.search,
      statut: filtres.statut,
      limit: filtres.limit,
      ...partiel,
    };
    if (partiel.page === undefined) {
      const filtreChange = (['limit', 'search', 'statut'] as const).some(
        (c) => partiel[c] !== undefined && partiel[c] !== filtres[c],
      );
      if (filtreChange) suivants.page = 1;
    }
    if (partiel.limit !== undefined) setLimit(partiel.limit);
    router.replace(
      urlAvecFiltresDossiers(
        searchParams,
        {
          recherche: suivants.search,
          statut: suivants.statut,
          urgentsSeuls: false,
          categorie: '',
          page: suivants.page,
        },
        pathname,
      ),
      { scroll: false },
    );
  }, [filtres, searchParams, pathname, router]);

  const changerPage = useCallback((p: number) => majFiltres({ page: p }), [majFiltres]);

  return {
    session, status, role, isPortailUser,
    data, loading, error,
    qsPeriode, libellePeriode,
    filtres, majFiltres, changerPage,
    handleLogout,
  };
}

export type PortailDataHook = ReturnType<typeof usePortailData>;

/** Sous-ensemble du hook transmis aux vues Assuré / Entreprise. */
export type PropsPortailVue = Pick<
  PortailDataHook,
  'data' | 'loading' | 'error' | 'qsPeriode' | 'libellePeriode' | 'filtres' | 'majFiltres' | 'changerPage'
>;
