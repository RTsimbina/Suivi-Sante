'use client';

import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { RefreshCw, Search, AlertTriangle, X } from 'lucide-react';
import { DOSSIER_STATUT_VALEURS } from '@/lib/statuts';
import { formatDate, formatMontant, statutLabel, statutColor, typeDossierLabel } from './format';
import { categorieDossierUi } from './dossiers/categorie-dossier';
import { SharedPagination, PAGE_SIZE, type PaginationState } from '@/components/ui/shared-pagination';
import ViewHeader from './view-header';
import DossierDetail from './dossier-detail';
import { usePeriode } from '@/lib/periode-context';

interface Dossier {
  id: string;
  numeroDossier: string;
  dateReception: string;
  beneficiaire: string;
  typeDossier: string;
  statut: string;
  montantReclame: number;
  montantValide: number | null;
  montantPaye: number | null;
  priorite?: string;
  /** Catégorie de règlement TP/RD — référentiel CATEGORIES_DOSSIER. */
  categorieDossier?: string | null;
  societe: { nom: string };
  gestionnaireAccueil: { nom: string } | null;
  gestionnaireTechnique: { nom: string } | null;
  gestionnaireCompta: { nom: string } | null;
}

export default function DossiersView() {
  const { queryString: qsPeriode } = usePeriode();
  const [dossiers, setDossiers] = useState<Dossier[]>([]);
  const [pagination, setPagination] = useState<PaginationState>({ page: 1, limit: PAGE_SIZE, total: 0, totalPages: 0 });
  const [search, setSearch] = useState('');
  // Debounce de la recherche : `search` alimente le champ de saisie, la
  // requête API part sur `recherche` 300 ms après la dernière frappe — une
  // requête par saisie au lieu d'une par caractère (latence, courses 200).
  const [recherche, setRecherche] = useState('');
  const [statutFilter, setStatutFilter] = useState('');
  // Circuit cible §3.2 : filtre « urgents uniquement » (priorité transversale
  // TP/RD — jamais un type de dossier).
  const [urgentsSeuls, setUrgentsSeuls] = useState(false);
  // Cartographie §3 : filtre par catégorie de règlement — TP (MCI Care règle
  // le prestataire) ou RD (l'assuré est remboursé).
  const [categorieFilter, setCategorieFilter] = useState<'REGLEMENT_PRESTATAIRE' | 'REMBOURSEMENT_ASSURE' | ''>('');
  const [loading, setLoading] = useState(true);
  // A-01 : une erreur API (401/403/500, réseau) est distincte d'une liste
  // vide — jamais de « Aucun dossier trouvé » sur un échec de chargement.
  const [erreur, setErreur] = useState<string | null>(null);
  // Détail de dossier — le composant DossierDetail (dialog) était orphelin :
  // aucune ligne du tableau n'ouvrait le détail (détail inatteignable, audit).
  const [detailDossierId, setDetailDossierId] = useState<string | null>(null);

  const fetchDossiers = useCallback(async () => {
    setLoading(true);
    setErreur(null);
    try {
      const params = new URLSearchParams({ page: String(pagination.page), limit: String(pagination.limit) });
      if (recherche) params.set('search', recherche);
      if (statutFilter) params.set('statut', statutFilter);
      if (urgentsSeuls) params.set('priorite', 'URGENTE');
      if (categorieFilter) params.set('categorieDossier', categorieFilter);
      // Filtre de période partagé (date de référence : date de réception)
      if (qsPeriode) {
        for (const [cle, valeur] of new URLSearchParams(qsPeriode)) params.set(cle, valeur);
      }
      const res = await fetch(`/api/dossiers?${params.toString()}`);
      // A-01 : vérifier response.ok AVANT de traiter le corps — un 401/403/500
      // se présente sinon comme une liste vide (« Aucun dossier trouvé »).
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status} de l'API dossiers`);
      }
      const data = await res.json();
      setDossiers(data.dossiers || []);
      if (data.pagination) {
        setPagination(data.pagination);
      }
    } catch (e) {
      // Échec HTTP ou réseau : état d'erreur dédié + détail technique en
      // console pour le diagnostic (modèle : ma-performance-view.tsx).
      console.error('[DOSSIERS] Chargement impossible :', e);
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
      setDossiers([]);
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.limit, recherche, statutFilter, urgentsSeuls, categorieFilter, qsPeriode]);

  // Changement de période : revenir à la première page
  useEffect(() => {
    setPagination(p => (p.page === 1 ? p : { ...p, page: 1 }));
  }, [qsPeriode]);

  // Propagation différée (300 ms) de la saisie vers la requête
  useEffect(() => {
    const t = setTimeout(() => setRecherche(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => { fetchDossiers(); }, [fetchDossiers]);

  const handlePageChange = (newPage: number) => {
    setPagination(p => ({ ...p, page: newPage }));
  };

  const fermerDetail = () => {
    setDetailDossierId(null);
    // Rafraîchir la liste : le détail peut avoir changé le statut du dossier
    fetchDossiers();
  };

  // Filtres actifs (recherche propagée + statut + urgents + catégorie TP/RD) :
  // l'état vide propose alors leur réinitialisation au lieu d'un simple constat.
  const filtresActifs = Boolean(recherche || statutFilter || urgentsSeuls || categorieFilter);

  const reinitialiserFiltres = () => {
    setSearch('');
    setStatutFilter('');
    setUrgentsSeuls(false);
    setCategorieFilter('');
    setPagination(p => (p.page === 1 ? p : { ...p, page: 1 }));
  };

  // Filtres statut — liste complète issue de la source de vérité (statuts.ts)
  const statuts = DOSSIER_STATUT_VALEURS;

  return (
    <div className="space-y-4">
      <ViewHeader
        titre="Table des Dossiers"
        description="Tous les dossiers du circuit (réception → analyse technique → comptabilité → paiement). Cliquez sur une ligne — ou ouvrez-la au clavier avec Entrée — pour consulter et faire avancer un dossier."
      />
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <CardTitle className="text-sm font-medium">Tous les dossiers ({pagination.total})</CardTitle>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Rechercher..."
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); handlePageChange(1); }}
                  className="pl-8 w-full sm:w-56"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                <Button
                  variant={urgentsSeuls ? 'default' : 'outline'}
                  size="sm"
                  className="text-xs h-7 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                  onClick={() => { setUrgentsSeuls(!urgentsSeuls); handlePageChange(1); }}
                  title="Afficher uniquement les dossiers urgents (priorité)"
                >
                  <AlertTriangle className="h-3 w-3 mr-1" />Urgents
                </Button>
                {/* Cartographie §3 : filtres TP/RD — la catégorie de règlement
                    détermine le bénéficiaire du paiement (prestataire vs assuré). */}
                {[categorieDossierUi('REGLEMENT_PRESTATAIRE'), categorieDossierUi('REMBOURSEMENT_ASSURE')].map((cat) =>
                  cat ? (
                    <Button
                      key={cat.valeur}
                      variant={categorieFilter === cat.valeur ? 'default' : 'outline'}
                      size="sm"
                      aria-pressed={categorieFilter === cat.valeur}
                      className="text-xs h-7 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300"
                      onClick={() => { setCategorieFilter(categorieFilter === cat.valeur ? '' : (cat.valeur as typeof categorieFilter)); handlePageChange(1); }}
                      title={`Afficher uniquement les dossiers « ${cat.code} » — ${cat.title}`}
                    >
                      {cat.code}
                    </Button>
                  ) : null,
                )}
                {statuts.map(s => (
                  <Button
                    key={s}
                    variant={statutFilter === s ? 'default' : 'outline'}
                    size="sm"
                    className="text-xs h-7"
                    onClick={() => { setStatutFilter(statutFilter === s ? '' : s); handlePageChange(1); }}
                  >
                    {statutLabel(s)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : erreur ? (
            // A-01 : état d'erreur distinct, avec relance (jamais « Aucun dossier trouvé »)
            <div className="py-8 text-center">
              <p className="text-sm text-destructive">{erreur}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={fetchDossiers}>
                <RefreshCw className="h-4 w-4 mr-1" />Réessayer
              </Button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <div className="min-w-[960px]">
                  <table className="w-full text-sm">
                    <thead className="bg-background">
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="pb-2 font-medium">N° Dossier</th>
                        <th className="pb-2 font-medium">Date</th>
                        <th className="pb-2 font-medium">Bénéficiaire</th>
                        <th className="pb-2 font-medium">Société</th>
                        <th className="pb-2 font-medium">Type</th>
                        <th className="pb-2 font-medium text-right">Réclamé</th>
                        <th className="pb-2 font-medium text-right">Payé</th>
                        <th className="pb-2 font-medium">Statut</th>
                        <th className="pb-2 font-medium">Règlement</th>
                        <th className="pb-2 font-medium">Priorité</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dossiers.length === 0 ? (
                        // État vide guidé : quand des filtres/recherches sont
                        // actifs, proposer la réinitialisation au lieu de
                        // laisser l'utilisateur bloqué sans issue.
                        filtresActifs ? (
                          <tr>
                            <td colSpan={10} className="py-8 text-center">
                              <p className="text-sm text-muted-foreground">Aucun dossier ne correspond à vos filtres</p>
                              <Button variant="outline" size="sm" className="mt-3" onClick={reinitialiserFiltres}>
                                <X className="h-4 w-4 mr-1" />Réinitialiser les filtres
                              </Button>
                            </td>
                          </tr>
                        ) : (
                          <tr><td colSpan={10} className="py-8 text-center text-muted-foreground">Aucun dossier trouvé</td></tr>
                        )
                      ) : dossiers.map((d) => (
                        <tr
                          key={d.id}
                          className="border-b last:border-0 hover:bg-muted/50 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-suivi-brand"
                          tabIndex={0}
                          aria-label={`Voir le détail du dossier ${d.numeroDossier}`}
                          onClick={() => setDetailDossierId(d.id)}
                          onKeyDown={(e) => {
                            // Ouverture du détail au clavier (Entrée ou Espace) :
                            // la ligne cliquable était inatteignable sans souris.
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setDetailDossierId(d.id);
                            }
                          }}
                          title="Voir le détail du dossier"
                        >
                          <td className="py-2 font-mono text-xs font-medium">{d.numeroDossier}</td>
                          <td className="py-2 text-xs">{formatDate(d.dateReception)}</td>
                          <td className="py-2 font-medium">{d.beneficiaire}</td>
                          <td className="py-2 text-xs">{d.societe?.nom}</td>
                          <td className="py-2 text-xs">{typeDossierLabel(d.typeDossier)}</td>
                          <td className="py-2 text-right text-xs">{formatMontant(d.montantReclame)}</td>
                          <td className="py-2 text-right text-xs">{d.montantPaye ? formatMontant(d.montantPaye) : '—'}</td>
                          <td className="py-2"><Badge variant="outline" className={statutColor(d.statut)}>{statutLabel(d.statut)}</Badge></td>
                          <td className="py-2">
                            {categorieDossierUi(d.categorieDossier) ? (
                              <Badge
                                variant="outline"
                                className={categorieDossierUi(d.categorieDossier)?.badge}
                                title={categorieDossierUi(d.categorieDossier)?.title}
                              >
                                {categorieDossierUi(d.categorieDossier)?.code}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="py-2">
                            {d.priorite === 'URGENTE' ? (
                              <Badge variant="outline" className="bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800">
                                Urgente
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <SharedPagination pagination={pagination} onPageChange={handlePageChange} label="dossier" />
            </>
          )}
        </CardContent>
      </Card>

      {/* Détail d'un dossier (dialog) — ouvert au clic sur une ligne */}
      {detailDossierId && (
        <DossierDetail dossierId={detailDossierId} onClose={fermerDetail} />
      )}
    </div>
  );
}
