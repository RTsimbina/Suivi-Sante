'use client';

/**
 * PermissionsView — Espace unique d'administration des accès (ADMINISTRATEUR).
 * ────────────────────────────────────────────────────────────────────────────
 * Matrice de droits « par utilisateur × module » (cahier §1.1) :
 *   - colonne unique par module : niveau proposé (4 niveaux + « Hérité du
 *     rôle », c'est-à-dire aucune surcharge) ;
 *   - les niveaux au-dessus du plafond Edge du rôle sont DÉSACTIVÉS avec
 *     l'explicite « hors périmètre du rôle » — l'éditeur ne promet jamais ce
 *     que le pare-feu refuserait ;
 *   - enregistrement ciblé (seuls les modules modifiés partent au PUT),
 *     journalisé dans le Journal de Bord, révocation immédiate côté serveur.
 *
 * Sensibilité : les comptes de portail (externes) sont hors matrice — leur
 * périmètre est régi par l'isolation serveur (liaison par e-mail).
 */

import { Fragment, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Loader2, Search, ShieldCheck, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ROLE_LABELS } from '@/lib/auth-context';
import {
  NIVEAUX_PERMISSION,
  NIVEAU_LABELS,
  ORDRE_NIVEAU,
  type NiveauPermission,
} from '@/lib/modules-permissionnables';
import { usePermissions, type Brouillon } from './use-permissions';

export default function PermissionsView() {
  const p = usePermissions();
  const { detail, brouillon } = p;

  /** Sections regroupées comme la navigation (ordre stable). */
  const sections = useMemo(() => {
    const parSection = new Map<string, typeof p.modules>();
    for (const m of p.modules) {
      if (!parSection.has(m.section)) parSection.set(m.section, []);
      parSection.get(m.section)!.push(m);
    }
    return [...parSection.entries()];
  }, [p.modules]);

  const surchargePosee = (vue: string, draft: Brouillon): boolean =>
    draft[vue] !== undefined || detail?.surcharges[vue] !== undefined;

  return (
    <div className="space-y-4">
      {/* En-tête */}
      <div>
        <h1 className="text-lg font-semibold flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-brand-600" />
          Accès &amp; Permissions
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Définissez, pour chaque utilisateur interne, le niveau de chaque module :
          Aucun accès (vue masquée), Consultation, Consultation et modification, ou
          Administration. Sans surcharge, l'utilisateur hérite de son rôle. Chaque
          changement est journalisé et appliqué immédiatement côté serveur.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 items-start">
        {/* ─── Liste des utilisateurs ─────────────────────────────────── */}
        <Card className="overflow-hidden">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Utilisateurs internes</CardTitle>
            <div className="relative mt-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Nom, e-mail ou rôle…"
                value={p.recherche}
                onChange={e => p.setRecherche(e.target.value)}
                className="pl-8 h-9 text-sm"
                aria-label="Rechercher un utilisateur"
              />
            </div>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {p.chargement ? (
              <div className="space-y-2 p-2">
                {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
              </div>
            ) : p.utilisateurs.length === 0 ? (
              <p className="text-sm text-muted-foreground p-3">Aucun utilisateur ne correspond.</p>
            ) : (
              <ul className="max-h-[420px] lg:max-h-[560px] overflow-y-auto space-y-0.5">
                {p.utilisateurs.map(u => (
                  <li key={u.id}>
                    <button
                      onClick={() => p.setSelectionId(u.id)}
                      className={cn(
                        'w-full text-left px-3 py-2 rounded-lg transition-colors',
                        p.selectionId === u.id
                          ? 'bg-brand-600 text-white'
                          : 'hover:bg-muted',
                        !u.actif && 'opacity-60',
                      )}
                      aria-current={p.selectionId === u.id ? 'true' : undefined}
                    >
                      <span className="block text-sm font-medium truncate">{u.nom}</span>
                      <span className={cn('block text-[11px] truncate', p.selectionId === u.id ? 'text-white/80' : 'text-muted-foreground')}>
                        {ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* ─── Matrice du module ──────────────────────────────────────── */}
        <Card className="overflow-hidden">
          <CardHeader className="pb-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-medium">
                {detail ? detail.utilisateur.nom : 'Matrice des accès'}
              </CardTitle>
              {detail && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  {detail.utilisateur.email} · {ROLE_LABELS[detail.utilisateur.role as keyof typeof ROLE_LABELS] ?? detail.utilisateur.role}
                  {!detail.utilisateur.actif && (
                    <Badge variant="destructive" className="ml-2 text-[10px]">Compte désactivé</Badge>
                  )}
                </p>
              )}
            </div>
            <Button
              size="sm"
              onClick={p.enregistrer}
              disabled={p.modifications === 0 || p.enregistrement || !detail}
              className="h-8 text-xs"
            >
              {p.enregistrement && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
              Enregistrer{p.modifications > 0 ? ` (${p.modifications})` : ''}
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {!detail ? (
              <div className="space-y-3 p-6">
                {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[560px]">
                  <thead className="bg-muted/50">
                    <tr className="text-left">
                      <th className="py-2.5 pl-4 pr-2 font-medium text-muted-foreground text-xs">Module</th>
                      <th className="py-2.5 px-2 font-medium text-muted-foreground text-xs">Niveau d&apos;accès</th>
                      <th className="py-2.5 pl-2 pr-4 font-medium text-muted-foreground text-xs">État</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sections.map(([section, modules]) => (
                      <Fragment key={section}>
                        <tr>
                          <td colSpan={3} className="py-1.5 pl-4 pr-4 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground bg-muted/30">
                            {section}
                          </td>
                        </tr>
                        {modules.map(m => {
                          const plafond = detail.plafonds[m.key] ?? 'AUCUN';
                          const posee = surchargePosee(m.key, brouillon);
                          const prop = brouillon[m.key];
                          return (
                            <tr key={m.key} className="border-t">
                              <td className="py-2 pl-4 pr-2 font-medium">{m.label}</td>
                              <td className="py-2 px-2">
                                <Select
                                  value={prop !== undefined ? (prop ?? 'HERITE') : (detail.surcharges[m.key] ?? 'HERITE')}
                                  onValueChange={v => p.proposer(m.key, v === 'HERITE' ? null : (v as NiveauPermission))}
                                >
                                  <SelectTrigger className="h-8 w-[260px] text-xs" aria-label={`Niveau d'accès — ${m.label}`}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="HERITE">
                                      Hérité du rôle ({NIVEAU_LABELS[detail.effectifs[m.key] ?? 'AUCUN']})
                                    </SelectItem>
                                    {NIVEAUX_PERMISSION.map(n => {
                                      const horsPerimetre = ORDRE_NIVEAU[n] > ORDRE_NIVEAU[plafond];
                                      return (
                                        <SelectItem key={n} value={n} disabled={horsPerimetre}>
                                          {NIVEAU_LABELS[n]}
                                          {horsPerimetre && ' — hors périmètre du rôle'}
                                        </SelectItem>
                                      );
                                    })}
                                  </SelectContent>
                                </Select>
                              </td>
                              <td className="py-2 pl-2 pr-4">
                                {prop !== undefined ? (
                                  <Badge className="text-[10px] bg-amber-100 text-amber-800 border-amber-200">
                                    à enregistrer
                                  </Badge>
                                ) : posee ? (
                                  <Badge variant="outline" className="text-[10px] border-brand-200 text-brand-700">
                                    surcharge active
                                  </Badge>
                                ) : (
                                  <span className="text-[11px] text-muted-foreground">héritage du rôle</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Note de périmètre */}
            <div className="border-t px-4 py-3 flex items-start gap-2 bg-muted/20">
              <Info className="h-3.5 w-3.5 text-muted-foreground mt-0.5 shrink-0" />
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Les niveaux au-dessus du périmètre du rôle sont désactivés : la garde du
                pare-feu serveur reste la limite haute (aucune surcharge ne contourne les
                règles de sécurité). Les comptes de portail (externes) ne figurent pas
                dans cette matrice : leur isolation est appliquée côté serveur par liaison.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
