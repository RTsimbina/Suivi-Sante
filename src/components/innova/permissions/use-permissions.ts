'use client';

/**
 * use-permissions.ts — État de l'éditeur « Accès & Permissions » :
 * liste des utilisateurs internes, détail (niveaux effectifs, surcharges,
 * plafonds Edge), brouillon d'édition et sauvegarde (PUT /api/permissions).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { MODULES_PERMISSIONNABLES, type NiveauPermission } from '@/lib/modules-permissionnables';

export interface UtilisateurInterne {
  id: string;
  nom: string;
  email: string;
  role: string;
  actif: boolean;
  serviceResponsable?: string | null;
}

export interface DetailPermissions {
  utilisateur: UtilisateurInterne;
  /** Niveaux EFFECTIFS (héritage + surcharges) par module. */
  effectifs: Record<string, NiveauPermission>;
  /** Surcharges brutes enregistrées (vue → niveau). */
  surcharges: Record<string, NiveauPermission>;
  /** Plafond Edge par module (au-delà = hors périmètre du rôle). */
  plafonds: Record<string, NiveauPermission>;
}

/** Brouillon : vue → niveau proposé ; `null` = retour à l'héritage ; absent = inchangé. */
export type Brouillon = Record<string, NiveauPermission | null>;

export function usePermissions() {
  const [utilisateurs, setUtilisateurs] = useState<UtilisateurInterne[]>([]);
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailPermissions | null>(null);
  const [brouillon, setBrouillon] = useState<Brouillon>({});
  const [chargement, setChargement] = useState(true);
  const [chargementDetail, setChargementDetail] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);
  const [recherche, setRecherche] = useState('');

  const chargerListe = useCallback(async () => {
    try {
      const res = await fetch('/api/permissions');
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setUtilisateurs(data.utilisateurs ?? []);
      setSelectionId(prev => prev ?? data.utilisateurs?.[0]?.id ?? null);
    } catch {
      toast.error('Chargement des utilisateurs impossible.');
    } finally {
      setChargement(false);
    }
  }, []);

  useEffect(() => { chargerListe(); }, [chargerListe]);

  useEffect(() => {
    if (!selectionId) { setDetail(null); return; }
    let vivant = true;
    setChargementDetail(true);
    setBrouillon({});
    fetch(`/api/permissions?utilisateurId=${selectionId}`)
      .then(async res => {
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        if (vivant) setDetail({
          utilisateur: data.utilisateur,
          effectifs: data.effectifs ?? {},
          surcharges: data.surcharges ?? {},
          plafonds: data.plafonds ?? {},
        });
      })
      .catch(() => { if (vivant) toast.error('Chargement des permissions impossible.'); })
      .finally(() => { if (vivant) setChargementDetail(false); });
    return () => { vivant = false; };
  }, [selectionId]);

  /** Liste filtrée (nom, e-mail, rôle — insensible à la casse). */
  const utilisateursFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return utilisateurs;
    return utilisateurs.filter(u =>
      u.nom.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.role.toLowerCase().includes(q),
    );
  }, [utilisateurs, recherche]);

  /** Propose un niveau pour un module (dans le brouillon). */
  const proposer = useCallback((vue: string, niveau: NiveauPermission | null) => {
    setBrouillon(b => ({ ...b, [vue]: niveau }));
  }, []);

  /** Retire une proposition (revient à la valeur affichée actuelle). */
  const annulerProposition = useCallback((vue: string) => {
    setBrouillon(b => {
      const copie = { ...b };
      delete copie[vue];
      return copie;
    });
  }, []);

  /** Niveau affiché pour un module (brouillon sinon effectif). */
  const niveauAffiche = useCallback((vue: string): NiveauPermission => {
    const prop = brouillon[vue];
    if (prop !== undefined) return prop ?? (detail?.effectifs[vue] ?? 'AUCUN');
    return detail?.effectifs[vue] ?? 'AUCUN';
  }, [brouillon, detail]);

  const modifications = Object.keys(brouillon).length;

  const enregistrer = useCallback(async () => {
    if (!selectionId || modifications === 0) return;
    setEnregistrement(true);
    try {
      const res = await fetch('/api/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ utilisateurId: selectionId, permissions: brouillon }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.erreur ?? `Enregistrement refusé (${res.status}).`);
        return;
      }
      toast.success(`Permissions enregistrées et journalisées (${modifications} module${modifications > 1 ? 's' : ''}).`);
      setBrouillon({});
      // Rafraîchir le détail (niveaux effectifs + surcharges à jour)
      setSelectionId(id => id); // no-op : le détail est rechargé ci-dessous
      const r2 = await fetch(`/api/permissions?utilisateurId=${selectionId}`);
      if (r2.ok) {
        const d2 = await r2.json();
        setDetail({
          utilisateur: d2.utilisateur,
          effectifs: d2.effectifs ?? {},
          surcharges: d2.surcharges ?? {},
          plafonds: d2.plafonds ?? {},
        });
      }
    } catch {
      toast.error('Enregistrement impossible (erreur réseau).');
    } finally {
      setEnregistrement(false);
    }
  }, [selectionId, brouillon, modifications]);

  return {
    modules: MODULES_PERMISSIONNABLES,
    utilisateurs: utilisateursFiltres,
    recherche, setRecherche,
    selectionId, setSelectionId,
    detail,
    brouillon, proposer, annulerProposition, niveauAffiche,
    modifications,
    enregistrer, enregistrement,
    chargement, chargementDetail,
  };
}
