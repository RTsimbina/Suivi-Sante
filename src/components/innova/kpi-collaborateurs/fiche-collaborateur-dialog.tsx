'use client';

/**
 * fiche-collaborateur-dialog.tsx — Fiche de performance individuelle
 * (contenu du bouton « Voir » du tableau « Performance individuelle »).
 *
 * Sections :
 *   A. Informations générales — nom, services, période, volumes, taux
 *      (source : MÊME moteur que le tableau de synthèse — en-tête toujours
 *      cohérent avec la ligne cliquée) ;
 *   B. Dossiers traités — référence, société, assuré, dates, délai en jours,
 *      délai cible, respect, retours, statut (pagination) ;
 *   C. Dossiers en cours — jours écoulés depuis la prise en charge, délai
 *      cible, jours de retard, statut, dernière action (pagination) ;
 *   D. Historique des interventions — par dossier, dépliable (date/heure,
 *      action, statut avant → après, durée en jours, motif).
 *
 * Filtres SERVEUR (service, statut, société, en retard uniquement, retournés
 * uniquement) + pagination indépendante des deux tableaux ; retour au tableau
 * général par fermeture. Toutes les durées sont en JOURS (unité homogène du
 * module) ; aucune donnée inventée : le composant n'affiche que la réponse
 * du moteur (/api/kpi/performance/detail).
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { usePeriode } from '@/lib/periode-context';
import { DOSSIER_STATUTS } from '@/lib/statuts';
import { serviceGestionnaireLabel } from '@/lib/referentiels';
import type { KpiCollaborateurUI } from './use-kpi-collaborateurs-data';

// ─── Types de la réponse /api/kpi/performance/detail ─────────────────────────

interface LigneTraite {
  dossierId: string;
  numeroDossier: string;
  societe: string | null;
  assure: string | null;
  service: string;
  dateAffectation: string;
  datePriseEnCharge: string | null;
  dateFinTraitement: string;
  delaiJours: number;
  delaiCibleJours: number;
  respect: boolean;
  nbRetours: number;
  statut: string;
  donneesManquantes: string[];
}

interface LigneEnCours {
  dossierId: string;
  numeroDossier: string;
  societe: string | null;
  assure: string | null;
  service: string;
  dateAffectation: string;
  datePriseEnCharge: string | null;
  joursEcoules: number;
  delaiCibleJours: number;
  joursRetard: number | null;
  statut: string;
  derniereAction: string | null;
  derniereActionDate: string | null;
  donneesManquantes: string[];
}

interface Intervention {
  dateAffectation: string;
  action: string;
  service: string;
  statutAvant: string | null;
  statutApres: string | null;
  dureeJours: number | null;
  motif: string | null;
}

interface FicheResponse {
  periode: { debut: string; fin: string };
  collaborateur: { id: string; nom: string | null; role: string | null; gestionnaire: boolean };
  kpis: KpiCollaborateurUI;
  detail: {
    identite: { nom: string | null; services: string[] };
    indicateurs: {
      delaiMoyenJours: number | null;
      delaiMedianJours: number | null;
      delaiMinJours: number | null;
      delaiMaxJours: number | null;
      nbDansLesDelais: number;
      nbHorsDelais: number;
      nbEnRetardActuellement: number;
      nbDossiersRetournes: number;
      repartitionStatuts: { statut: string; nb: number }[];
    };
    traites: { total: number; pages: number; page: number; parPage: number; lignes: LigneTraite[] };
    enCours: { total: number; pages: number; page: number; parPage: number; lignes: LigneEnCours[] };
    interventionsParDossier: Record<string, Intervention[]>;
    societesDisponibles: { id: string; nom: string }[];
  };
}

// ─── Formatage (jours — unité homogène du module — dates fr) ──────────────────

const fmtJours = (v: number | null) =>
  v === null ? '—' : `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${v > 1 ? 'jours' : 'jour'}`;
const fmtNb = (v: number | null) => (v === null ? '—' : v.toLocaleString('fr-FR'));
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');
const fmtDateHeure = (iso: string) => new Date(iso).toLocaleString('fr-FR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const labelService = (s: string) => serviceGestionnaireLabel(s === 'CONTROLE_MEDICAL' ? 'SANTE' : s) || s;
const labelStatut = (v: string) => DOSSIER_STATUTS.find((s) => s.valeur === v)?.label ?? v;

// ─── Composant ───────────────────────────────────────────────────────────────

export function FicheCollaborateurDialog({
  cible, serviceFiltre, onClose,
}: {
  cible: KpiCollaborateurUI | null;
  serviceFiltre: string;
  onClose: () => void;
}) {
  const { queryString: qsPeriode } = usePeriode();
  const [data, setData] = useState<FicheResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageEnCours, setPageEnCours] = useState(1);
  const [deplie, setDeplie] = useState<Set<string>>(new Set());
  // Filtres serveur : service initialisé avec le filtre du module (R2 : le
  // service du compte est de toute façon imposé côté serveur).
  const [fService, setFService] = useState(serviceFiltre);
  const [fStatut, setFStatut] = useState('');
  const [fSociete, setFSociete] = useState('');
  const [fRetard, setFRetard] = useState(false);
  const [fRetournes, setFRetournes] = useState(false);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (qsPeriode) for (const [k, v] of new URLSearchParams(qsPeriode)) p.set(k, v);
    if (cible) p.set('userId', cible.userId);
    if (fService) p.set('service', fService);
    if (fStatut) p.set('statut', fStatut);
    if (fSociete) p.set('societeId', fSociete);
    if (fRetard) p.set('retardSeulement', '1');
    if (fRetournes) p.set('retournesSeulement', '1');
    p.set('page', String(page));
    p.set('pageEnCours', String(pageEnCours));
    return p.toString();
  }, [qsPeriode, cible, fService, fStatut, fSociete, fRetard, fRetournes, page, pageEnCours]);

  const charger = useCallback(async () => {
    if (!cible) return;
    setLoading(true);
    setErreur(null);
    try {
      const res = await fetch(`/api/kpi/performance/detail?${params}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status}`);
      }
      setData(await res.json());
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setLoading(false);
    }
  }, [cible, params]);

  useEffect(() => { if (cible) charger(); }, [cible, charger]);
  // Réinitialisation pagination/filtres quand la cible change
  useEffect(() => { setPage(1); setPageEnCours(1); setDeplie(new Set()); }, [cible?.userId]);

  const reinitialiserFiltres = () => {
    setFService(serviceFiltre); setFStatut(''); setFSociete('');
    setFRetard(false); setFRetournes(false); setPage(1); setPageEnCours(1);
  };

  const toggleDossier = (id: string) => {
    setDeplie((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  if (!cible) return null;

  const k = data?.kpis;
  const ind = data?.detail.indicateurs;
  const periodeTxt = data
    ? `${fmtDate(data.periode.debut)} — ${fmtDate(data.periode.fin)}`
    : null;

  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Fiche de performance — {data?.collaborateur.nom ?? cible.nom ?? cible.userId}
            {data?.collaborateur.gestionnaire && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">(identité référentiel)</span>
            )}
          </DialogTitle>
        </DialogHeader>

        {erreur && (
          <Card><CardContent className="p-4 text-sm text-red-600 dark:text-red-400">
            {erreur}
            <div className="mt-2"><Button variant="outline" size="sm" onClick={charger}>Réessayer</Button></div>
          </CardContent></Card>
        )}

        {!data && !erreur && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
            <Skeleton className="h-48 w-full" />
          </div>
        )}

        {data && (
          <div className="space-y-4">
            {/* ─── A. Informations générales (moteur — cohérent avec la synthèse) ─── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">
                  Informations générales — période {periodeTxt}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                <div>Service(s) : <span className="font-medium">{data.detail.identite.services.map(labelService).join(', ') || '—'}</span></div>
                <div>Affectés : <span className="font-medium">{fmtNb(k?.attribues ?? 0)}</span></div>
                <div>Traités : <span className="font-medium">{fmtNb(k?.traites ?? 0)}</span></div>
                <div>En cours : <span className="font-medium">{fmtNb(k?.enCours ?? 0)}</span></div>
                <div>En retard : <span className="font-medium text-red-600 dark:text-red-400">{fmtNb(k?.enRetard ?? 0)}</span></div>
                <div>Respect des délais : <span className="font-medium">{k?.tauxRespectDelais === null || k?.tauxRespectDelais === undefined ? '—' : `${k.tauxRespectDelais.toFixed(1)} %`}</span></div>
                <div>Retours correction : <span className="font-medium">{k?.tauxRetourCorrection === null || k?.tauxRetourCorrection === undefined ? '—' : `${k.tauxRetourCorrection.toFixed(1)} %`}</span></div>
                <div>Prise en charge moy. : <span className="font-medium">{fmtJours(k?.delaiMoyenPriseEnChargeJours ?? null)}</span></div>
              </CardContent>
            </Card>

            {/* ─── 4. Indicateurs détaillés (jours uniquement) ─── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">Indicateurs détaillés (durées en jours)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div>Délai moyen : <span className="font-medium">{fmtJours(ind?.delaiMoyenJours ?? null)}</span></div>
                  <div>Délai médian : <span className="font-medium">{fmtJours(ind?.delaiMedianJours ?? null)}</span></div>
                  <div>Délai le plus court : <span className="font-medium">{fmtJours(ind?.delaiMinJours ?? null)}</span></div>
                  <div>Délai le plus long : <span className="font-medium">{fmtJours(ind?.delaiMaxJours ?? null)}</span></div>
                  <div>Traités dans les délais : <span className="font-medium text-emerald-600 dark:text-emerald-400">{fmtNb(ind?.nbDansLesDelais ?? 0)}</span></div>
                  <div>Traités hors délais : <span className="font-medium text-red-600 dark:text-red-400">{fmtNb(ind?.nbHorsDelais ?? 0)}</span></div>
                  <div>En retard actuellement : <span className="font-medium text-red-600 dark:text-red-400">{fmtNb(ind?.nbEnRetardActuellement ?? 0)}</span></div>
                  <div>Dossiers retournés : <span className="font-medium">{fmtNb(ind?.nbDossiersRetournes ?? 0)}</span></div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted-foreground">Répartition par statut :</span>
                  {(ind?.repartitionStatuts.length ?? 0) === 0 && <span className="text-muted-foreground">—</span>}
                  {ind?.repartitionStatuts.map((r) => (
                    <Badge key={r.statut} variant="outline">{labelStatut(r.statut)} : {r.nb}</Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* ─── 5. Filtres du détail ─── */}
            <Card>
              <CardContent className="p-4 flex flex-wrap items-center gap-3 text-sm">
                <select
                  className="border rounded-md bg-background px-2 py-1.5 text-sm"
                  value={fService} onChange={(e) => { setFService(e.target.value); setPage(1); setPageEnCours(1); }}
                >
                  <option value="">Tous ses services</option>
                  {[...new Set([fService, ...data.detail.identite.services])].filter(Boolean).map((s) => (
                    <option key={s} value={s}>{labelService(s)}</option>
                  ))}
                </select>
                <select
                  className="border rounded-md bg-background px-2 py-1.5 text-sm"
                  value={fStatut} onChange={(e) => { setFStatut(e.target.value); setPage(1); setPageEnCours(1); }}
                >
                  <option value="">Tous les statuts</option>
                  {DOSSIER_STATUTS.map((s) => <option key={s.valeur} value={s.valeur}>{s.label}</option>)}
                </select>
                <select
                  className="border rounded-md bg-background px-2 py-1.5 text-sm max-w-[220px]"
                  value={fSociete} onChange={(e) => { setFSociete(e.target.value); setPage(1); setPageEnCours(1); }}
                >
                  <option value="">Toutes les sociétés</option>
                  {data.detail.societesDisponibles.map((s) => (
                    <option key={s.id} value={s.id}>{s.nom}</option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={fRetard}
                    onChange={(e) => { setFRetard(e.target.checked); setPage(1); setPageEnCours(1); }} />
                  En retard uniquement
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={fRetournes}
                    onChange={(e) => { setFRetournes(e.target.checked); setPage(1); setPageEnCours(1); }} />
                  Retournés uniquement
                </label>
                <Button variant="ghost" size="sm" onClick={reinitialiserFiltres}>
                  <RotateCcw className="h-3.5 w-3.5 mr-1" />Réinitialiser
                </Button>
              </CardContent>
            </Card>

            {/* ─── B. Dossiers traités ─── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">
                  Dossiers traités ({data.detail.traites.total})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-sm">
                    <thead className="bg-background">
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="pb-2 font-medium w-8"></th>
                        <th className="pb-2 font-medium">Référence</th>
                        <th className="pb-2 font-medium">Société</th>
                        <th className="pb-2 font-medium">Assuré</th>
                        <th className="pb-2 font-medium">Affectation</th>
                        <th className="pb-2 font-medium">Prise en charge</th>
                        <th className="pb-2 font-medium">Fin traitement</th>
                        <th className="pb-2 font-medium text-right">Délai (jours)</th>
                        <th className="pb-2 font-medium text-right">Cible (jours)</th>
                        <th className="pb-2 font-medium text-right">Respect</th>
                        <th className="pb-2 font-medium text-right">Retours</th>
                        <th className="pb-2 font-medium">Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.detail.traites.lignes.length === 0 && (
                        <tr><td colSpan={12} className="py-4 text-center text-muted-foreground">Aucun dossier traité sur ces filtres.</td></tr>
                      )}
                      {data.detail.traites.lignes.map((l) => (
                        <FragmentTraite
                          key={`${l.dossierId}-${l.dateFinTraitement}`} ligne={l}
                          deplie={deplie.has(l.dossierId)}
                          onToggle={() => toggleDossier(l.dossierId)}
                          interventions={data.detail.interventionsParDossier[l.dossierId] ?? []}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={data.detail.traites.page} pages={data.detail.traites.pages}
                  onChange={setPage}
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  Délai = temps du collaborateur sur son étape (suspensions exclues) — distinct du délai global du dossier. Un dossier transféré apparaît une fois par période de responsabilité.
                </p>
              </CardContent>
            </Card>

            {/* ─── C. Dossiers en cours ─── */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">
                  Dossiers en cours ({data.detail.enCours.total})
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] text-sm">
                    <thead className="bg-background">
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="pb-2 font-medium w-8"></th>
                        <th className="pb-2 font-medium">Référence</th>
                        <th className="pb-2 font-medium">Société</th>
                        <th className="pb-2 font-medium">Affectation / prise en charge</th>
                        <th className="pb-2 font-medium text-right">Jours écoulés</th>
                        <th className="pb-2 font-medium text-right">Cible (jours)</th>
                        <th className="pb-2 font-medium text-right">Jours de retard</th>
                        <th className="pb-2 font-medium">Statut</th>
                        <th className="pb-2 font-medium">Dernière action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.detail.enCours.lignes.length === 0 && (
                        <tr><td colSpan={9} className="py-4 text-center text-muted-foreground">Aucun dossier en cours sur ces filtres.</td></tr>
                      )}
                      {data.detail.enCours.lignes.map((l) => {
                        const interventions = data.detail.interventionsParDossier[l.dossierId] ?? [];
                        const ouvert = deplie.has(l.dossierId);
                        return (
                          <Fragment key={l.dossierId}>
                            <tr className="border-b last:border-0">
                              <td className="py-2">
                                {interventions.length > 0 && (
                                  <button onClick={() => toggleDossier(l.dossierId)} aria-label="Historique">
                                    {ouvert ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                  </button>
                                )}
                              </td>
                              <td className="py-2 font-medium">{l.numeroDossier}</td>
                              <td className="py-2">{l.societe ?? '—'}</td>
                              <td className="py-2">
                                {fmtDate(l.dateAffectation)}
                                {l.datePriseEnCharge && <span className="text-muted-foreground"> / {fmtDate(l.datePriseEnCharge)}</span>}
                              </td>
                              <td className="py-2 text-right">{fmtJours(l.joursEcoules)}</td>
                              <td className="py-2 text-right">{fmtJours(l.delaiCibleJours)}</td>
                              <td className={`py-2 text-right ${l.joursRetard !== null ? 'text-red-600 dark:text-red-400 font-medium' : ''}`}>
                                {l.joursRetard === null ? '—' : fmtJours(l.joursRetard)}
                              </td>
                              <td className="py-2"><Badge variant="outline">{labelStatut(l.statut)}</Badge></td>
                              <td className="py-2 text-xs">
                                {l.derniereAction ?? '—'}
                                {l.derniereActionDate && <span className="text-muted-foreground"> · {fmtDateHeure(l.derniereActionDate)}</span>}
                              </td>
                            </tr>
                            {ouvert && (
                              <tr className="border-b last:border-0 bg-muted/30">
                                <td colSpan={9} className="py-2 px-4">
                                  <HistoriqueListe interventions={interventions} />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={data.detail.enCours.page} pages={data.detail.enCours.pages}
                  onChange={setPageEnCours}
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  Jours écoulés = horloge réelle depuis la prise en charge (date d&apos;affectation à défaut).
                </p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Retour au tableau général */}
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>Retour au tableau des performances</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Ligne traité dépliable (historique des interventions) ───────────────────

function FragmentTraite({
  ligne, deplie, onToggle, interventions,
}: {
  ligne: LigneTraite;
  deplie: boolean;
  onToggle: () => void;
  interventions: Intervention[];
}) {
  return (
    <>
      <tr className="border-b last:border-0">
        <td className="py-2">
          {interventions.length > 0 && (
            <button onClick={onToggle} aria-label="Historique">
              {deplie ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          )}
        </td>
        <td className="py-2 font-medium">
          {ligne.numeroDossier}
          {ligne.donneesManquantes.length > 0 && (
            <span className="ml-1 text-amber-600 dark:text-amber-400" title={ligne.donneesManquantes.join(' ; ')}>*</span>
          )}
        </td>
        <td className="py-2">{ligne.societe ?? '—'}</td>
        <td className="py-2">{ligne.assure ?? '—'}</td>
        <td className="py-2">{fmtDateHeure(ligne.dateAffectation)}</td>
        <td className="py-2">{ligne.datePriseEnCharge ? fmtDateHeure(ligne.datePriseEnCharge) : '—'}</td>
        <td className="py-2">{fmtDateHeure(ligne.dateFinTraitement)}</td>
        <td className="py-2 text-right">{fmtJours(ligne.delaiJours)}</td>
        <td className="py-2 text-right">{fmtJours(ligne.delaiCibleJours)}</td>
        <td className="py-2 text-right">
          <Badge variant="outline" className={ligne.respect
            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
            : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'}>
            {ligne.respect ? 'Respecté' : 'Dépassé'}
          </Badge>
        </td>
        <td className="py-2 text-right">{ligne.nbRetours}</td>
        <td className="py-2"><Badge variant="outline">{labelStatut(ligne.statut)}</Badge></td>
      </tr>
      {deplie && (
        <tr className="border-b last:border-0 bg-muted/30">
          <td colSpan={12} className="py-2 px-4">
            <HistoriqueListe interventions={interventions} />
          </td>
        </tr>
      )}
    </>
  );
}

// ─── Historique des interventions d'un dossier (D) ───────────────────────────

function HistoriqueListe({ interventions }: { interventions: Intervention[] }) {
  if (interventions.length === 0) {
    return <p className="text-xs text-muted-foreground">Aucune intervention enregistrée pour ce dossier sur la période.</p>;
  }
  return (
    <div className="text-xs space-y-1">
      <p className="font-medium text-muted-foreground">Historique des interventions</p>
      {interventions.map((i, idx) => (
        <div key={idx} className="flex flex-wrap gap-x-3 gap-y-0.5">
          <span>{fmtDateHeure(i.dateAffectation)}</span>
          <span className="font-medium">{i.action}</span>
          <span className="text-muted-foreground">({labelService(i.service)})</span>
          <span>
            {i.statutAvant ?? '—'} → {i.statutApres ?? '—'}
          </span>
          <span className="text-muted-foreground">durée : {i.dureeJours === null ? 'en cours' : fmtJours(i.dureeJours)}</span>
          {i.motif && <span className="text-amber-700 dark:text-amber-300">motif : {i.motif}</span>}
        </div>
      ))}
    </div>
  );
}

// ─── Pagination des deux tableaux ────────────────────────────────────────────

function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-sm">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>Précédent</Button>
      <span className="text-muted-foreground">Page {page} / {pages}</span>
      <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>Suivant</Button>
    </div>
  );
}
