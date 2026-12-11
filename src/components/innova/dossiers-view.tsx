'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { RefreshCw, Search, AlertTriangle, X } from 'lucide-react';
import { DOSSIER_STATUT_VALEURS } from '@/lib/statuts';
import {
  paramsVersFiltresDossiers,
  urlAvecFiltresDossiers,
  type FiltresDossiersUrl,
} from '@/lib/filtres-dossiers-url';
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
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [dossiers, setDossiers] = useState<Dossier[]>([]);
  // Pagination RÉELLE renvoyée par l'API (total / totalPages) ; la page
  // courante, elle, vit dans l'URL (filtres.page) — restaurée par F5.
  // null tant qu'aucune réponse serveur n'est arrivée : le garde-fou de page
  // (ci-dessous) ne doit JAMAIS juger sur un état initial vide, sinon il
  // annulerait la page restaurée avant même sa première réponse.
  const [pagesServeur, setPagesServeur] = useState<{ total: number; totalPages: number } | null>(null);
  // Saisie de recherche (état de frappe TEMPORAIRE) : initialisée depuis
  // l'URL pour que le champ affiche la recherche restaurée par F5 (les
  // searchParams sont identiques serveur/client — aucune divergence
  // d'hydratation). La requête effective part sur filtres.recherche (URL)
  // 300 ms après la dernière frappe — une requête par saisie au lieu d'une
  // par caractère (latence, courses 200).
  const [search, setSearch] = useState(() => paramsVersFiltresDossiers(searchParams).recherche);
  const [loading, setLoading] = useState(true);
  // A-01 : une erreur API (401/403/500, réseau) est distincte d'une liste
  // vide — jamais de « Aucun dossier trouvé » sur un échec de chargement.
  const [erreur, setErreur] = useState<string | null>(null);
  // Détail de dossier — le composant DossierDetail (dialog) était orphelin :
  // aucune ligne du tableau n'ouvrait le détail (détail inatteignable, audit).
  const [detailDossierId, setDetailDossierId] = useState<string | null>(null);

  // ─── Workflow REÇU 2026-12 : filtres avancés du circuit (état local) ────────
  // Plage de dates de réception explicite, fourchettes de montants, collaborateur
  // technique assigné ('moi' = résolu côté serveur depuis le JWT) et file
  // « à assigner » (dossiers VALIDÉS sans collaborateur). Ces filtres
  // complètent la période globale partagée ; ils restent locaux (le filtre de
  // période persisté dans l'URL couvre le cas principal de partage de lien).
  const [avDateDu, setAvDateDu] = useState('');
  const [avDateAu, setAvDateAu] = useState('');
  const [avAssignee, setAvAssignee] = useState('');
  const [avMontantMin, setAvMontantMin] = useState('');
  const [avMontantMax, setAvMontantMax] = useState('');
  const [avAAssigner, setAvAAssigner] = useState(false);

  // ─── Filtres : source de vérité = URL ──────────────────────────────────
  // Recherche, statut, urgents seuls, catégorie TP/RD et page sont lus depuis
  // l'URL (?q=&statut=&urgents=&categorie=&page=) : après F5/Ctrl+R, retour
  // arrière ou partage de lien, les filtres affichés sont conservés — ils ne
  // « reviennent plus à leur état initial » à l'actualisation. Paramètre
  // inconnu/invalide ⇒ défaut fail-safe (filtres-dossiers-url.ts, testé).
  // Mémo indexé sur la CHAÎNE de paramètres (stable entre rendus sans
  // changement d'URL) : fetchDossiers garde une identité stable et la requête
  // ne repart pas à chaque rendu accessoire.
  const paramsStr = searchParams.toString();
  const filtres = useMemo(
    () => paramsVersFiltresDossiers(new URLSearchParams(paramsStr)),
    [paramsStr],
  );
  const pagination: PaginationState = {
    page: filtres.page,
    limit: PAGE_SIZE,
    total: pagesServeur?.total ?? 0,
    totalPages: pagesServeur?.totalPages ?? 0,
  };

  // Garde anti-course : une réponse OBSOLÈTE (requête plus ancienne qui
  // aboutit après une plus récente — filtres changés en rafale) ne doit
  // jamais écraser les données affichées.
  const requeteSeq = useRef(0);

  const fetchDossiers = useCallback(async () => {
    const seq = ++requeteSeq.current;
    setLoading(true);
    setErreur(null);
    try {
      const params = new URLSearchParams({ page: String(filtres.page), limit: String(PAGE_SIZE) });
      if (filtres.recherche) params.set('search', filtres.recherche);
      if (filtres.statut) params.set('statut', filtres.statut);
      if (filtres.urgentsSeuls) params.set('priorite', 'URGENTE');
      if (filtres.categorie) params.set('categorieDossier', filtres.categorie);
      // Filtre de période partagé (date de référence : date de réception)
      if (qsPeriode) {
        for (const [cle, valeur] of new URLSearchParams(qsPeriode)) params.set(cle, valeur);
      }
      // Filtres avancés du circuit (workflow REÇU 2026-12)
      if (avDateDu) params.set('dateReceptionDu', avDateDu);
      if (avDateAu) params.set('dateReceptionAu', avDateAu);
      if (avAssignee) params.set('techniqueAssigneeId', avAssignee);
      if (avMontantMin) params.set('montantReclameMin', avMontantMin);
      if (avMontantMax) params.set('montantReclameMax', avMontantMax);
      if (avAAssigner) params.set('aAssigner', '1');
      const res = await fetch(`/api/dossiers?${params.toString()}`);
      // A-01 : vérifier response.ok AVANT de traiter le corps — un 401/403/500
      // se présente sinon comme une liste vide (« Aucun dossier trouvé »).
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status} de l'API dossiers`);
      }
      const data = await res.json();
      // Course de requêtes : une requête plus récente a été lancée depuis —
      // cette réponse est obsolète, on l'ignore (aucun écrasement aléatoire).
      if (seq !== requeteSeq.current) return;
      setDossiers(data.dossiers || []);
      if (data.pagination) {
        setPagesServeur({
          total: data.pagination.total ?? 0,
          totalPages: data.pagination.totalPages ?? 0,
        });
      }
    } catch (e) {
      if (seq !== requeteSeq.current) return;
      // Échec HTTP ou réseau : état d'erreur dédié + détail technique en
      // console pour le diagnostic (modèle : ma-performance-view.tsx).
      console.error('[DOSSIERS] Chargement impossible :', e);
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
      setDossiers([]);
    } finally {
      if (seq === requeteSeq.current) setLoading(false);
    }
  }, [filtres, qsPeriode, avDateDu, avDateAu, avAssignee, avMontantMin, avMontantMax, avAAssigner]);

  // Miroir URL : toute modification de filtre est reflétée dans l'URL
  // (router.replace — un filtre ne crée pas d'entrée d'historique), en
  // préservant les autres paramètres (vue, onglet, periodeMode...).
  const majFiltres = useCallback(
    (partiel: Partial<FiltresDossiersUrl>) => {
      const suivants = { ...filtres, ...partiel };
      router.replace(urlAvecFiltresDossiers(searchParams, suivants, pathname), {
        scroll: false,
      });
    },
    [filtres, paramsStr, router, pathname], // paramsStr remplace searchParams (identité stable)
  );

  // Changement de période : revenir à la première page (comportement établi).
  // La référence locale évite de rejouer la correction au remontage ou après
  // le router.replace qu'elle déclenche (aucune boucle : une fois la période
  // enregistrée, l'effet retente sans rien faire).
  const periodePrecedente = useRef(qsPeriode);
  useEffect(() => {
    if (periodePrecedente.current === qsPeriode) return;
    periodePrecedente.current = qsPeriode;
    if (filtres.page !== 1) majFiltres({ page: 1 });
  }, [qsPeriode, filtres.page, majFiltres]);

  // Propagation différée (300 ms) de la saisie vers la requête (URL).
  // Au montage, search est déjà égal à filtres.recherche (restauré de l'URL)
  // : aucune écriture ni requête supplémentaire. La condition écarte les
  // ré-écritures inutiles ; le minuteur n'est ré-armé que sur changement de
  // saisie, de requête effective ou de majFiltres (rendus accessoire).
  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== filtres.recherche) majFiltres({ recherche: search, page: 1 });
    }, 300);
    return () => clearTimeout(t);
  }, [search, filtres.recherche, majFiltres]);

  useEffect(() => { fetchDossiers(); }, [fetchDossiers]);

  const handlePageChange = (newPage: number) => {
    majFiltres({ page: newPage });
  };

  // Garde-fou de pagination : une page restaurée ou servie au-delà du
  // contenu réel (données réduites depuis, page=5 hors lien partagé) revient
  // à la page 1 — jamais de page vide définitive. Jugé UNIQUEMENT sur une
  // réponse serveur réelle (pagesServeur non null) : totalPages=0 (liste
  // vide) ramène toute page > 1, l'état initial ne corrige rien.
  useEffect(() => {
    if (pagesServeur !== null && filtres.page !== 1 && filtres.page > pagesServeur.totalPages) {
      majFiltres({ page: 1 });
    }
  }, [filtres.page, pagesServeur, majFiltres]);

  // ─── Lien direct depuis les notifications (workflow REÇU 2026-12) ──────────
  // ?dossier=<id> ouvre le détail au chargement (cloche → notification →
  // dossier) ; la fermeture purge le paramètre pour qu'un F5 ne rouvre pas.
  const dossierParam = searchParams.get('dossier');
  useEffect(() => {
    if (dossierParam && dossierParam !== detailDossierId) {
      setDetailDossierId(dossierParam);
    }
  }, [dossierParam, detailDossierId]);

  const fermerDetail = () => {
    setDetailDossierId(null);
    // Purge du paramètre de lien direct (F5 ne rouvre pas le détail)
    const params = new URLSearchParams(searchParams.toString());
    if (params.has('dossier')) {
      params.delete('dossier');
      router.replace(`/?${params.toString()}`, { scroll: false });
    }
    // Rafraîchir la liste : le détail peut avoir changé le statut du dossier
    fetchDossiers();
  };

  // Filtres actifs (recherche propagée + statut + urgents + catégorie TP/RD) :
  // l'état vide propose alors leur réinitialisation au lieu d'un simple constat.
  const filtresActifs = Boolean(
    filtres.recherche || filtres.statut || filtres.urgentsSeuls || filtres.categorie
    || avDateDu || avDateAu || avAssignee || avMontantMin || avMontantMax || avAAssigner,
  );

  const reinitialiserFiltres = () => {
    setSearch('');
    setAvDateDu(''); setAvDateAu(''); setAvAssignee(''); setAvMontantMin(''); setAvMontantMax('');
    setAvAAssigner(false);
    majFiltres({ recherche: '', statut: '', urgentsSeuls: false, categorie: '', page: 1 });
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
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 w-full sm:w-56"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                <Button
                  variant={filtres.urgentsSeuls ? 'default' : 'outline'}
                  size="sm"
                  className="text-xs h-7 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                  onClick={() => majFiltres({ urgentsSeuls: !filtres.urgentsSeuls, page: 1 })}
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
                      variant={filtres.categorie === cat.valeur ? 'default' : 'outline'}
                      size="sm"
                      aria-pressed={filtres.categorie === cat.valeur}
                      className="text-xs h-7 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300"
                      onClick={() => majFiltres({ categorie: filtres.categorie === cat.valeur ? '' : (cat.valeur as FiltresDossiersUrl['categorie']), page: 1 })}
                      title={`Afficher uniquement les dossiers « ${cat.code} » — ${cat.title}`}
                    >
                      {cat.code}
                    </Button>
                  ) : null,
                )}
                {statuts.map(s => (
                  <Button
                    key={s}
                    variant={filtres.statut === s ? 'default' : 'outline'}
                    size="sm"
                    className="text-xs h-7"
                    onClick={() => majFiltres({ statut: filtres.statut === s ? '' : s, page: 1 })}
                  >
                    {statutLabel(s)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          {/* ─── Filtres avancés du circuit (workflow REÇU 2026-12) ─── */}
          <div className="mt-3 pt-3 border-t grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 items-end">
            <div>
              <label className="text-[10px] text-muted-foreground block mb-1">Reçu du</label>
              <Input type="date" value={avDateDu} onChange={(e) => { setAvDateDu(e.target.value); majFiltres({ page: 1 }); }} className="h-8 text-xs" />
            </div>
            <div>
              <label className="text-[10px] text-muted-foreground block mb-1">au</label>
              <Input type="date" value={avDateAu} onChange={(e) => { setAvDateAu(e.target.value); majFiltres({ page: 1 }); }} className="h-8 text-xs" />
            </div>
            <div>
              <label className="text-[10px] text-muted-foreground block mb-1">Montant demandé ≥</label>
              <Input type="number" min="0" value={avMontantMin} onChange={(e) => { setAvMontantMin(e.target.value); majFiltres({ page: 1 }); }} className="h-8 text-xs" placeholder="Ar" />
            </div>
            <div>
              <label className="text-[10px] text-muted-foreground block mb-1">Montant demandé ≤</label>
              <Input type="number" min="0" value={avMontantMax} onChange={(e) => { setAvMontantMax(e.target.value); majFiltres({ page: 1 }); }} className="h-8 text-xs" placeholder="Ar" />
            </div>
            <div>
              <label className="text-[10px] text-muted-foreground block mb-1">Collaborateur technique</label>
              <Select value={avAssignee} onValueChange={(v) => { setAvAssignee(v); majFiltres({ page: 1 }); }}>
                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Tous" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="moi" className="text-xs">Mes dossiers assignés</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant={avAAssigner ? 'default' : 'outline'}
                size="sm" className="text-xs h-8"
                onClick={() => { setAvAAssigner(!avAAssigner); majFiltres({ page: 1 }); }}
                title="Dossiers validés en attente d'assignation (service Technique)"
              >
                À assigner
              </Button>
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
