'use client';

/**
 * ma-performance-view.tsx — « Mon tableau de bord » : l'ESPACE DE TRAVAIL
 * UNIQUE de chaque utilisateur hors Accueil (cahier des charges 2026-12).
 *
 * Ce que la vue rassemble désormais :
 *  - les 7 indicateurs de travail calculés côté serveur dans le périmètre
 *    de l'utilisateur authentifié (/api/tableau-de-bord — fail-closed) ;
 *  - les FILES DE TRAVAIL servies par /api/dossiers?fileEspaceTravail=…
 *    (périmètre construit côté serveur : aucun paramètre client ne peut
 *    élargir la liste — src/lib/espace-travail.ts) ;
 *  - les actions sur chaque dossier via DossierDetail (transitions gardées
 *    par le PATCH selon rôle + statut) ;
 *  - la file de DISPATCHING pour le responsable du service TECHNIQUE
 *    (composant DispatchDossiersTab réutilisé — pas de système parallèle) ;
 *  - l'historique analytique personnel (onglet « Ma performance »), déjà
 *    existant, conservé tel quel.
 *
 * L'utilisateur ACCUEIL conserve son espace de réception dédié (vue Accueil)
 * : son tableau de bord mesure sa file et y renvoie (cahier §2.A).
 * DG / Administrateur sont en consultation : pas de file de traitement.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import ViewHeader from '../view-header';
import DossierDetail from '../dossier-detail';
import DispatchDossiersTab from '../technique/dispatch-dossiers-tab';
import { CheckCircle2, Clock, Percent, Timer, AlertTriangle, RefreshCw, Inbox, Send, Undo2, XCircle, ListTodo, Loader2, ArrowRightCircle } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { usePeriode } from '@/lib/periode-context';
import { dossierStatutLabel, dossierStatutBadge } from '@/lib/statuts';

// ─── Types ──────────────────────────────────────────────────────────────────

interface KpisTravail {
  assignes: number;
  enAttente: number;
  enCours: number;
  retournes: number;
  traites: number;
  rejetes: number;
  transmis: number;
}

interface TableauBordBundle {
  consultation: boolean;
  utilisateur: { nom: string; role: string };
  kpis: KpisTravail;
  dicEnAttente: number;
  dispatchEnAttente?: number;
  peutDispatcher?: boolean;
  espaceReception?: boolean;
}

interface DossierListe {
  id: string;
  numeroDossier: string;
  beneficiaire: string;
  statut: string;
  montantReclame: number | null;
  priorite?: string | null;
  societe?: { nom: string } | null;
}

type Fichier = 'a-traiter' | 'retours' | 'traites';

/** Onglets de travail — les mêmes fichiers que la garde serveur. */
const FICHIERS: { key: Fichier; label: string; kpi: keyof KpisTravail }[] = [
  { key: 'a-traiter', label: 'À traiter', kpi: 'assignes' },
  { key: 'retours', label: 'Retours reçus', kpi: 'retournes' },
  { key: 'traites', label: 'Traités / transmis', kpi: 'traites' },
];

// ─── Composant ──────────────────────────────────────────────────────────────

export default function MaPerformanceView() {
  const { queryString: qsPeriode } = usePeriode();
  const [bundle, setBundle] = useState<TableauBordBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [onglet, setOnglet] = useState<string>('travail');
  const [fichierActif, setFichierActif] = useState<Fichier>('a-traiter');
  const [detailDossierId, setDetailDossierId] = useState<string | null>(null);

  const charger = useCallback(async () => {
    setLoading(true);
    setErreur(null);
    try {
      const res = await fetch(`/api/tableau-de-bord${qsPeriode ? `?${qsPeriode}` : ''}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status}`);
      }
      setBundle(await res.json());
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setLoading(false);
    }
  }, [qsPeriode]);

  useEffect(() => { charger(); }, [charger]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}><CardContent className="p-4"><Skeleton className="h-20 w-full" /></CardContent></Card>
          ))}
        </div>
        <Card><CardContent className="p-4"><Skeleton className="h-56 w-full" /></CardContent></Card>
      </div>
    );
  }
  if (erreur || !bundle) {
    return (
      <Card><CardContent className="p-6 text-center text-muted-foreground">
        {erreur ?? 'Données indisponibles'}
        <div className="mt-3"><Button variant="outline" onClick={charger}><RefreshCw className="h-4 w-4 mr-1" />Réessayer</Button></div>
      </CardContent></Card>
    );
  }

  const k = bundle.kpis;
  const enConsultation = bundle.consultation;

  return (
    <div className="space-y-6">
      <ViewHeader
        titre="Mon tableau de bord"
        description="Votre espace de travail : dossiers qui vous sont assignés, dossiers en attente, en cours, retournés, traités et transmis — mesurés côté serveur sur votre seul compte, avec les actions autorisées par votre rôle."
      />

      <Tabs value={onglet} onValueChange={setOnglet} className="w-full">
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="travail" className="gap-1.5"><ListTodo className="h-3.5 w-3.5" />Mon travail</TabsTrigger>
          {bundle.peutDispatcher && (
            <TabsTrigger value="dispatch" className="gap-1.5"><Send className="h-3.5 w-3.5" />Dispatch du service</TabsTrigger>
          )}
          <TabsTrigger value="performance" className="gap-1.5"><Percent className="h-3.5 w-3.5" />Ma performance</TabsTrigger>
        </TabsList>

        {/* ─── Onglet principal : indicateurs + files de travail ───────────── */}
        <TabsContent value="travail" className="space-y-6 mt-4">
          <p className="text-sm text-muted-foreground">
            {bundle.utilisateur.nom} ({bundle.utilisateur.role})
            {enConsultation && ' — compte en CONSULTATION : aucun traitement ne vous est proposé ici.'}
          </p>

          {/* Espace de réception dédié : l'Accueil reste la porte d'entrée de
              la réception / création / importation / affectation (cahier §2.A). */}
          {bundle.espaceReception && (
            <Card>
              <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="flex items-center gap-2 text-sm">
                  <Inbox className="h-4 w-4 text-brand-600" />
                  <span>Votre espace de réception (création, import Excel, affectation aux médecins-conseils) reste la vue <strong>Accueil</strong>.</span>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link href="/?vue=import">Ouvrir l&apos;espace Accueil<ArrowRightCircle className="h-3.5 w-3.5 ml-1.5" /></Link>
                </Button>
              </CardContent>
            </Card>
          )}

          {/* ─── Les 7 indicateurs (§3) — calculés côté serveur ───────────── */}
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
            <KpiCard label="Me sont assignés" val={k.assignes} icon={Inbox} color="text-brand-600 dark:text-brand-400" bg="bg-brand-50 dark:bg-brand-950/40" onClick={() => { setFichierActif('a-traiter'); setOnglet('travail'); }} />
            <KpiCard label="En attente de traitement" val={k.enAttente} icon={Clock} color="text-amber-600 dark:text-amber-400" bg="bg-amber-50 dark:bg-amber-950/40" onClick={() => { setFichierActif('a-traiter'); setOnglet('travail'); }} />
            <KpiCard label="En cours de traitement" val={k.enCours} icon={Loader2} color="text-sky-600 dark:text-sky-400" bg="bg-sky-50 dark:bg-sky-950/40" onClick={() => { setFichierActif('a-traiter'); setOnglet('travail'); }} />
            <KpiCard label="Retournés pour correction" val={k.retournes} icon={Undo2} color="text-violet-600 dark:text-violet-400" bg="bg-violet-50 dark:bg-violet-950/40" onClick={() => { setFichierActif('retours'); setOnglet('travail'); }} />
            <KpiCard label="Traités" val={k.traites} icon={CheckCircle2} color="text-emerald-600 dark:text-emerald-400" bg="bg-emerald-50 dark:bg-emerald-950/40" onClick={() => { setFichierActif('traites'); setOnglet('travail'); }} />
            <KpiCard label="Rejetés" val={k.rejetes} icon={XCircle} color="text-red-600 dark:text-red-400" bg="bg-red-50 dark:bg-red-950/40" onClick={() => { setFichierActif('traites'); setOnglet('travail'); }} />
            <KpiCard label="Transmis à l'étape suivante" val={k.transmis} icon={Send} color="text-teal-600 dark:text-teal-400" bg="bg-teal-50 dark:bg-teal-950/40" onClick={() => { setFichierActif('traites'); setOnglet('travail'); }} />
          </div>

          {bundle.dicEnAttente > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Vous avez {bundle.dicEnAttente} demande{bundle.dicEnAttente > 1 ? 's' : ''} d&apos;informations complémentaires nommée{bundle.dicEnAttente > 1 ? 's' : ''} en attente — les dossiers concernés figurent dans « À traiter ».
            </p>
          )}

          {/* ─── Files de travail (périmètre construit côté serveur) ──────── */}
          {!enConsultation && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2 flex-wrap">
                  {FICHIERS.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setFichierActif(f.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        fichierActif === f.key
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-transparent text-muted-foreground border-border hover:text-foreground'
                      }`}
                    >
                      {f.label} ({k[f.kpi]})
                    </button>
                  ))}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <FichierTravail fichier={fichierActif} onOuvrir={setDetailDossierId} />
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ─── Dispatch du service — responsable du service TECHNIQUE ──────── */}
        {bundle.peutDispatcher && (
          <TabsContent value="dispatch" className="mt-4">
            <DispatchDossiersTab />
          </TabsContent>
        )}

        {/* ─── Historique analytique personnel (inchangé) ───────────────────── */}
        <TabsContent value="performance" className="mt-4">
          <AnalysePerformance qsPeriode={qsPeriode} />
        </TabsContent>
      </Tabs>

      {/* Détail dossier : les transitions y sont gardées par le serveur
          (rôle + statut) — le transmetteur ne peut plus modifier un dossier
          qui a quitté son périmètre (règle §6.5 du cahier des charges). */}
      {detailDossierId && (
        <DossierDetail
          dossierId={detailDossierId}
          onClose={() => { setDetailDossierId(null); charger(); }}
        />
      )}
    </div>
  );
}

// ─── Carte KPI cliquable ────────────────────────────────────────────────────

function KpiCard({ label, val, icon: Icon, color, bg, onClick }: {
  label: string; val: number; icon: typeof Inbox; color: string; bg: string; onClick?: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="text-left">
      <Card className="h-full hover:border-brand-400 transition-colors">
        <CardContent className="p-3 flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <div className={`p-1.5 rounded-lg ${bg}`}><Icon className={`h-3.5 w-3.5 ${color}`} /></div>
            <span className="text-[11px] text-muted-foreground font-medium leading-tight">{label}</span>
          </div>
          <p className="text-lg font-bold tracking-tight">{val.toLocaleString('fr-FR')}</p>
        </CardContent>
      </Card>
    </button>
  );
}

// ─── File de travail : liste serveur + ouverture du détail ──────────────────

function FichierTravail({ fichier, onOuvrir }: { fichier: Fichier; onOuvrir: (id: string) => void }) {
  const [dossiers, setDossiers] = useState<DossierListe[] | null>(null);
  const [total, setTotal] = useState(0);
  const [erreur, setErreur] = useState<string | null>(null);

  const chargerFichier = useCallback(async () => {
    setDossiers(null);
    setErreur(null);
    try {
      const res = await fetch(`/api/dossiers?fileEspaceTravail=${fichier}&limit=50&page=1`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status}`);
      }
      const data = await res.json();
      setDossiers(data.dossiers ?? []);
      setTotal(data.pagination?.total ?? 0);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
    }
  }, [fichier]);

  useEffect(() => { chargerFichier(); }, [chargerFichier]);

  if (erreur) {
    return (
      <div className="text-center text-sm text-muted-foreground py-6">
        {erreur}
        <div className="mt-2"><Button variant="outline" size="sm" onClick={chargerFichier}><RefreshCw className="h-3.5 w-3.5 mr-1" />Réessayer</Button></div>
      </div>
    );
  }
  if (!dossiers) {
    return <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;
  }
  if (dossiers.length === 0) {
    return <p className="text-sm text-muted-foreground py-6 text-center">Aucun dossier dans ce fichier — rien ne demande votre action ici.</p>;
  }

  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">{total} dossier{total > 1 ? 's' : ''} — {fichier === 'traites' ? 'vos étapes de responsabilité closes' : 'périmètre construit côté serveur'}</p>
      {dossiers.map((d) => (
        <button
          key={d.id}
          type="button"
          onClick={() => onOuvrir(d.id)}
          className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 rounded-lg border text-sm hover:bg-muted/50 transition-colors text-left"
        >
          <span className="font-mono text-xs font-medium">{d.numeroDossier}</span>
          {d.priorite === 'URGENTE' && <Badge className="bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 text-[10px]">Urgent</Badge>}
          <span className="font-medium flex-1 min-w-40 truncate">{d.beneficiaire}</span>
          <span className="text-xs text-muted-foreground hidden sm:inline">{d.societe?.nom ?? '—'}</span>
          <span className="text-xs text-muted-foreground">{d.montantReclame !== null ? `${d.montantReclame.toLocaleString('fr-FR')} Ar` : '—'}</span>
          <Badge variant="outline" className={`text-[10px] ${dossierStatutBadge(d.statut)}`}>{dossierStatutLabel(d.statut)}</Badge>
        </button>
      ))}
    </div>
  );
}

// ─── Onglet « Ma performance » — contenu analytique conservé ────────────────

interface MaPerfBundle {
  periode: { debut: string; fin: string };
  utilisateur: { nom: string; role: string };
  kpis: {
    attribues: number;
    traites: number;
    enCours: number;
    enRetard: number;
    delaiMoyenPriseEnChargeJours: number | null;
    tempsMoyenTraitementJours: number | null;
    delaiMedianTraitementJours: number | null;
    tauxRespectDelais: number | null;
    tauxRetourCorrection: number | null;
    evolutionMensuelle: { mois: string; traites: number; tauxRespect: number | null }[];
  } | null;
  attention: { dossierId: string; numeroDossier: string; service: string; pourcentageObjectif: number; joursEcoules: number; enRetard: boolean }[];
}

const monthLabels: Record<string, string> = {
  '01': 'Jan', '02': 'Fév', '03': 'Mar', '04': 'Avr', '05': 'Mai', '06': 'Juin',
  '07': 'Juil', '08': 'Août', '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Déc',
};
const labelMois = (v: string) => monthLabels[v.split('-')[1]] ?? v;
const fmtJours = (v: number | null) =>
  v === null ? '—' : `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${v > 1 ? 'jours' : 'jour'}`;
const fmtPct = (v: number | null) => (v === null ? '—' : `${v.toFixed(1)} %`);

function AnalysePerformance({ qsPeriode }: { qsPeriode: string }) {
  const [perf, setPerf] = useState<MaPerfBundle | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreurPerf, setErreurPerf] = useState<string | null>(null);

  const chargerPerf = useCallback(async () => {
    setChargement(true);
    setErreurPerf(null);
    try {
      const res = await fetch(`/api/kpi/ma-performance${qsPeriode ? `?${qsPeriode}` : ''}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status}`);
      }
      setPerf(await res.json());
    } catch (e) {
      setErreurPerf(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setChargement(false);
    }
  }, [qsPeriode]);

  useEffect(() => { chargerPerf(); }, [chargerPerf]);

  if (chargement) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}><CardContent className="p-4"><Skeleton className="h-20 w-full" /></CardContent></Card>
          ))}
        </div>
        <Card><CardContent className="p-4"><Skeleton className="h-56 w-full" /></CardContent></Card>
      </div>
    );
  }
  if (erreurPerf || !perf) {
    return (
      <Card><CardContent className="p-6 text-center text-muted-foreground">
        {erreurPerf ?? 'Données indisponibles'}
        <div className="mt-3"><Button variant="outline" onClick={chargerPerf}><RefreshCw className="h-4 w-4 mr-1" />Réessayer</Button></div>
      </CardContent></Card>
    );
  }

  const pk = perf.kpis;
  const cards = pk ? [
    { label: 'Dossiers traités', val: pk.traites.toLocaleString('fr-FR'), icon: CheckCircle2, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/40' },
    { label: 'En cours', val: pk.enCours.toLocaleString('fr-FR'), icon: Timer, color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/40' },
    { label: 'En retard', val: pk.enRetard.toLocaleString('fr-FR'), icon: AlertTriangle, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950/40' },
    { label: 'Délai moyen', val: fmtJours(pk.tempsMoyenTraitementJours), icon: Clock, color: 'text-sky-600 dark:text-sky-400', bg: 'bg-sky-50 dark:bg-sky-950/40' },
    { label: 'Délai médian', val: fmtJours(pk.delaiMedianTraitementJours), icon: Clock, color: 'text-sky-600 dark:text-sky-400', bg: 'bg-sky-50 dark:bg-sky-950/40' },
    { label: 'Respect des délais', val: fmtPct(pk.tauxRespectDelais), icon: Percent, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/40' },
    { label: 'Retours pour correction', val: fmtPct(pk.tauxRetourCorrection), icon: Percent, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950/40' },
    { label: 'Prise en charge moyenne', val: fmtJours(pk.delaiMoyenPriseEnChargeJours), icon: Timer, color: 'text-amber-600 dark:text-amber-400', bg: 'bg-amber-50 dark:bg-amber-950/40' },
  ] : [];

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Vos indicateurs personnels — {perf.utilisateur.nom} ({perf.utilisateur.role}). Période :{' '}
        {new Date(perf.periode.debut).toLocaleDateString('fr-FR')} — {new Date(perf.periode.fin).toLocaleDateString('fr-FR')}
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label}>
              <CardContent className="p-4 flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <div className={`p-2 rounded-lg ${c.bg}`}><Icon className={`h-4 w-4 ${c.color}`} /></div>
                  <span className="text-xs text-muted-foreground font-medium">{c.label}</span>
                </div>
                <p className="text-xl font-bold tracking-tight">{c.val}</p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Évolution mensuelle de votre activité</CardTitle></CardHeader>
        <CardContent>
          {pk && pk.evolutionMensuelle.length > 0 ? (
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={pk.evolutionMensuelle}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border, #e5e7eb)" />
                <XAxis dataKey="mois" tickFormatter={labelMois} fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip labelFormatter={labelMois} />
                <Legend />
                <Line type="monotone" dataKey="traites" stroke="#0ea5e9" name="Dossiers traités" dot={false} />
                <Line type="monotone" dataKey="tauxRespect" stroke="#10b981" name="Respect des délais (%)" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Aucune activité enregistrée sur la période.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm font-medium">Mes dossiers nécessitant une attention particulière</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {perf.attention.length === 0 && <p className="text-sm text-muted-foreground">Aucun dossier proche ou au-delà de son délai cible.</p>}
          {perf.attention.map((a) => (
            <div key={a.dossierId} className="flex items-center justify-between text-sm border-b pb-1">
              <span className="font-medium">{a.numeroDossier}</span>
              <span className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">prise en charge il y a {fmtJours(a.joursEcoules)}</span>
                <Badge variant="outline" className={a.enRetard
                  ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'}>
                  {a.service} — {a.pourcentageObjectif} % de l&apos;objectif{a.enRetard ? ' (dépassé)' : ''}
                </Badge>
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
