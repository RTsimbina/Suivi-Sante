'use client';

import { useState, useEffect, useCallback } from 'react';
import { Building2, DollarSign, Clock, CheckCircle2, Plus, FileBarChart, TrendingUp, Loader2, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { CONTRAT_STATUTS, APPEL_FONDS_STATUTS, APPEL_FONDS_STATUT_VALEURS } from '@/lib/statuts';
import { formatMontant, formatDate } from './format';
import { usePeriode } from '@/lib/periode-context';
import { useOngletUrl } from '@/lib/use-url-state';
import ParametrageAppelsTab from './reporting/parametrage-appels';

interface Contrat {
  id: string; reference: string; budgetAnnuel: number; budgetUtilise: number;
  dateDebut: string; dateFin: string; statut: string;
  societe: { id: string; nom: string };
  soldeDisponible: number; tauxUtilisation: number;
  _count: { appelsDeFonds: number };
}

interface AppelFonds {
  id: string; montant: number; dateAppel: string; datePaiement: string | null;
  reference: string | null; statut: string; observations: string | null;
  contrat: { id: string; reference: string; societe: { id: string; nom: string } };
}

// Badges statuts — délégués aux sources de vérité (statuts.ts)
// [imports en tête de fichier : CONTRAT_STATUTS, APPEL_FONDS_STATUTS, APPEL_FONDS_STATUT_VALEURS]
const CONTRAT_BADGE: Record<string, string> = Object.fromEntries(
  CONTRAT_STATUTS.map((s) => [s.valeur, s.badge])
);
const CONTRAT_LABEL: Record<string, string> = Object.fromEntries(
  CONTRAT_STATUTS.map((s) => [s.valeur, s.label])
);
const APPEL_BADGE: Record<string, string> = Object.fromEntries(
  APPEL_FONDS_STATUTS.map((s) => [s.valeur, s.badge])
);
const APPEL_LABEL: Record<string, string> = Object.fromEntries(
  APPEL_FONDS_STATUTS.map((s) => [s.valeur, s.label])
);
const STATUT_BADGE_LOOKUP: Record<string, string> = { ...CONTRAT_BADGE, ...APPEL_BADGE };
const STATUT_LABEL_LOOKUP: Record<string, string> = { ...CONTRAT_LABEL, ...APPEL_LABEL };

/** Onglets de la vue Reporting, adressables par URL : /?vue=reporting&onglet=<key> */
const ONGLETS_REPORTING = ['contrats', 'appels', 'parametrage', 'rapport'] as const;

// ─── Choix du mode de calcul à la création d'un appel (5 cas canoniques) ────
// Le montant proposé est calculé par /api/appels-fonds/parametrage/montant
// pour la période contenant la date d'appel ; il reste ajustable avant
// enregistrement. Le couple choisi et sa justification sont figés sur
// l'appel (AppelDeFonds.modeCalcul / sourceCalcul).
const CHOIX_MODE_CALCUL = [
  { couple: 'DEPENSE_MENSUELLE/MENSUELLE', label: 'Dépenses réelles du mois' },
  { couple: 'FONDS_ROULEMENT/TRIMESTRIELLE', label: 'Fonds de roulement (par trimestre)' },
  { couple: 'BUDGET_ANNUEL/SEMESTRIELLE', label: 'Budget annuel ÷ 2 (janv. + juil.)' },
  { couple: 'DEPENSE_MENSUELLE/TRIMESTRIELLE', label: 'Cumul des dépenses du trimestre' },
  { couple: 'FORMULE_SPECIFIQUE/MENSUELLE', label: 'Formule spécifique (% masse salariale ÷ 3)' },
];

export default function ReportingView() {
  const { queryString: qsPeriode, selection: selectionPeriode } = usePeriode();
  // L'onglet actif vit dans l'URL (contrats / appels de fonds / rapport) :
  // restauré après actualisation, partageable par lien.
  const [tab, setTab] = useOngletUrl(ONGLETS_REPORTING, 'contrats');
  const [contrats, setContrats] = useState<Contrat[]>([]);
  const [rapportMois, setRapportMois] = useState(new Date().getMonth() + 1);
  const [generatingRapport, setGeneratingRapport] = useState(false);

  const handleGenererRapport = async () => {
    setGeneratingRapport(true);
    try {
      // Année dérivée du filtre de période partagé (fini l'année codée en dur)
      const anneeRapport = selectionPeriode.annee;
      const res = await fetch(`/api/reporting/rapport?mois=${rapportMois}&annee=${anneeRapport}`);
      if (!res.ok) {
        toast.error('Erreur lors de la génération du rapport');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rapport-suivi-sante-${anneeRapport}-${String(rapportMois).padStart(2, '0')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Rapport PDF téléchargé avec succès');
    } catch {
      toast.error('Erreur réseau lors de la génération');
    } finally {
      setGeneratingRapport(false);
    }
  };
  const [appels, setAppels] = useState<AppelFonds[]>([]);
  const [filterStatut, setFilterStatut] = useState('TOUS');
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);

  // Formulaire appel de fonds
  const [formContratId, setFormContratId] = useState('');
  const [formMontant, setFormMontant] = useState('');
  const [formDate, setFormDate] = useState('');
  const [formObs, setFormObs] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // ─── Paramétrage du calcul : un des 5 couples canoniques (mode/périodicité) ─
  const [formMode, setFormMode] = useState(CHOIX_MODE_CALCUL[0].couple);
  const [formFondsRoulement, setFormFondsRoulement] = useState('');
  const [formTaux, setFormTaux] = useState('');
  const [formMasse, setFormMasse] = useState('');
  const [sourceCalcul, setSourceCalcul] = useState<string | null>(null);
  const [noteCalcul, setNoteCalcul] = useState<string | null>(null);
  const [calculEnCours, setCalculEnCours] = useState(false);
  // Paramétrage sauvegardé par société (préremplissage du choix)
  const [parametrages, setParametrages] = useState<Record<string, { mode: string; periodicite: string; parametres: { fondsRoulement?: number; tauxPourcent?: number; masseSalarialeTrimestrielle?: number; formule?: string } }>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      // Filtre de période partagé :
      //  - contrats  → date de référence : date de début du contrat
      //  - appels    → date de référence : date d'appel
      const suffixe = qsPeriode ? `?${qsPeriode}` : '';
      const [cRes, aRes] = await Promise.all([fetch(`/api/contrats${suffixe}`), fetch(`/api/appels-fonds${suffixe}`)]);
      const cData = await cRes.json();
      const aData = await aRes.json();
      setContrats(Array.isArray(cData) ? cData : []);
      setAppels(Array.isArray(aData) ? aData : []);
    } catch { /* silent */ }
    finally { setLoading(false); }
  }, [qsPeriode]);

  useEffect(() => { loadData(); }, [loadData]);

  // Société et paramétrage sauvegardé du contrat sélectionné
  const contratSelectionne = contrats.find(c => c.id === formContratId);
  const parametrageSauvegarde = contratSelectionne ? parametrages[contratSelectionne.societe.id] : undefined;
  const coupleSauvegarde = parametrageSauvegarde
    ? `${parametrageSauvegarde.mode}/${parametrageSauvegarde.periodicite === 'PERSONNALISEE' ? 'MENSUELLE' : parametrageSauvegarde.periodicite}`
    : null;
  // Les 5 cas canoniques +, si la société a un couple personnalisé hors
  // référentiel, son paramétrage sauvegardé en option supplémentaire.
  const optionsMode = coupleSauvegarde && !CHOIX_MODE_CALCUL.some(o => o.couple === coupleSauvegarde)
    ? [...CHOIX_MODE_CALCUL, { couple: coupleSauvegarde, label: 'Paramétrage de la société (personnalisé)' }]
    : CHOIX_MODE_CALCUL;

  // Paramétrages des sociétés — chargés à l'ouverture du dialogue (une fois)
  // pour préremplir le choix du mode avec le paramétrage sauvegardé.
  useEffect(() => {
    if (!dialogOpen || Object.keys(parametrages).length > 0) return;
    fetch('/api/appels-fonds/parametrage')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        const map: typeof parametrages = {};
        for (const e of data?.societes ?? []) {
          if (e.societe?.id && e.parametrage) map[e.societe.id] = e.parametrage;
        }
        setParametrages(map);
      })
      .catch(() => { /* silencieux : le choix reste manuel */ });
  }, [dialogOpen, parametrages]);

  // Préremplissage quand la société change : son paramétrage sauvegardé
  // (mode + fonds de roulement / taux / masse salariale éventuels).
  useEffect(() => {
    if (!dialogOpen || !parametrageSauvegarde) return;
    setFormMode(coupleSauvegarde ?? CHOIX_MODE_CALCUL[0].couple);
    const pm = parametrageSauvegarde.parametres;
    setFormFondsRoulement(pm.fondsRoulement != null ? String(pm.fondsRoulement) : '');
    setFormTaux(pm.tauxPourcent != null ? String(pm.tauxPourcent) : '');
    setFormMasse(pm.masseSalarialeTrimestrielle != null ? String(pm.masseSalarialeTrimestrielle) : '');
  }, [dialogOpen, formContratId, parametrageSauvegarde, coupleSauvegarde]);

  // Montant proposé : calculé par l'endpoint montant pour la période
  // contenant la date d'appel, selon le couple choisi. Le montant reste
  // ajustable manuellement (recalculé seulement si les entrées changent).
  useEffect(() => {
    const societeId = contratSelectionne?.societe.id;
    if (!dialogOpen || !societeId || !formDate) { setSourceCalcul(null); setNoteCalcul(null); return; }
    const [mode, periodicite] = formMode.split('/');
    const qs = new URLSearchParams({ societeId, dateAppel: formDate, mode, periodicite });
    if (formFondsRoulement !== '') qs.set('fondsRoulement', formFondsRoulement);
    if (formTaux !== '') qs.set('tauxPourcent', formTaux);
    if (formMasse !== '') qs.set('masseSalarialeTrimestrielle', formMasse);
    let annule = false;
    setCalculEnCours(true);
    fetch(`/api/appels-fonds/parametrage/montant?${qs.toString()}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (annule || !data) return;
        setFormMontant(data.montant != null ? String(data.montant) : '');
        setSourceCalcul(data.source ?? null);
        setNoteCalcul(data.note ?? null);
      })
      .catch(() => { /* silencieux : saisie manuelle possible */ })
      .finally(() => { if (!annule) setCalculEnCours(false); });
    return () => { annule = true; };
  }, [dialogOpen, formContratId, formDate, formMode, formFondsRoulement, formTaux, formMasse, contratSelectionne]);

  async function handleSubmitAppel() {
    if (!formContratId || !formMontant || !formDate) { toast.error('Champs obligatoires manquants'); return; }
    setSubmitting(true);
    try {
      const res = await fetch('/api/appels-fonds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contratId: formContratId, montant: formMontant, dateAppel: formDate, observations: formObs, modeCalcul: formMode, sourceCalcul: sourceCalcul ?? undefined }),
      });
      if (!res.ok) throw new Error();
      toast.success('Appel de fonds enregistré');
      setDialogOpen(false);
      setFormContratId(''); setFormMontant(''); setFormDate(''); setFormObs('');
      setFormMode(CHOIX_MODE_CALCUL[0].couple); setFormFondsRoulement(''); setFormTaux(''); setFormMasse(''); setSourceCalcul(null); setNoteCalcul(null);
      loadData();
    } catch { toast.error('Erreur lors de l\'enregistrement'); }
    finally { setSubmitting(false); }
  }

  async function marquerRegle(id: string) {
    try {
      const res = await fetch(`/api/appels-fonds/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statut: 'REGLE', datePaiement: new Date().toISOString().split('T')[0], reference: `PAIE-${Date.now()}` }) });
      if (res.ok) { toast.success('Appel marqué comme réglé'); loadData(); }
    } catch { toast.error('Erreur'); }
  }

  const totalBudget = contrats.reduce((s, c) => s + (c.budgetAnnuel || 0), 0);
  const totalUtilise = contrats.reduce((s, c) => s + (c.budgetUtilise || 0), 0);
  const totalAppels = appels.reduce((s, a) => s + a.montant, 0);
  const appelsEnAttente = appels.filter(a => a.statut === 'EN_ATTENTE');
  const filteredAppels = filterStatut === 'TOUS' ? appels : appels.filter(a => a.statut === filterStatut);

  return (
    <div className="space-y-6">
      {/* Tabs */}
      <div className="flex gap-1 border-b">
        {([['contrats', 'Suivi des Contrats', Building2], ['appels', 'Appels de Fonds', DollarSign], ['parametrage', 'Paramétrage des appels', SlidersHorizontal], ['rapport', 'Rapport Mensuel', FileBarChart]] as const).map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)} className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${tab === key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            <Icon className="size-4" />{label}
          </button>
        ))}
      </div>

      {/* Tab Contrats */}
      {tab === 'contrats' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3"><p className="text-xs text-muted-foreground">Budget total</p><p className="text-lg font-bold">{formatMontant(totalBudget)}</p></Card>
            <Card className="p-3"><p className="text-xs text-muted-foreground">Utilisé</p><p className="text-lg font-bold text-amber-600">{formatMontant(totalUtilise)}</p></Card>
            <Card className="p-3"><p className="text-xs text-muted-foreground">Solde disponible</p><p className="text-lg font-bold text-brand-600">{formatMontant(totalBudget - totalUtilise)}</p></Card>
            <Card className="p-3"><p className="text-xs text-muted-foreground">Taux d'utilisation</p><p className="text-lg font-bold">{totalBudget > 0 ? Math.round((totalUtilise / totalBudget) * 100) : 0}%</p></Card>
          </div>
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr className="text-left">
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Société</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Référence</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground text-right">Budget annuel</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Utilisation</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground text-right">Solde disponible</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground text-center">Statut</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Fin contrat</th>
                  </tr>
                </thead>
                <tbody>
                  {contrats.map(c => {
                    const utilise = c.budgetUtilise || 0;
                    const budget = c.budgetAnnuel || 0;
                    const taux = c.tauxUtilisation || (budget > 0 ? Math.round((utilise / budget) * 100) : 0);
                    const solde = c.soldeDisponible || (budget - utilise);
                    return (
                    <tr key={c.id} className="border-t hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-medium">{c.societe.nom}</td>
                      <td className="px-4 py-2.5 text-muted-foreground font-mono text-xs">{c.reference}</td>
                      <td className="px-4 py-2.5 text-right">{formatMontant(c.budgetAnnuel)}</td>
                      <td className="px-4 py-2.5 w-40">
                        <div className="flex items-center gap-2">
                          <Progress value={taux} className="h-2 flex-1" />
                          <span className="text-xs text-muted-foreground w-10 text-right">{taux}%</span>
                        </div>
                      </td>
                      <td className={`px-4 py-2.5 text-right font-medium ${solde < 0 ? 'text-red-600' : 'text-brand-600'}`}>{formatMontant(solde)}</td>
                      <td className="px-4 py-2.5 text-center"><Badge variant="outline" className={STATUT_BADGE_LOOKUP[c.statut] || ''}>{STATUT_LABEL_LOOKUP[c.statut] || c.statut}</Badge></td>
                      <td className="px-4 py-2.5 text-muted-foreground">{formatDate(c.dateFin)}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Tab Appels de Fonds */}
      {tab === 'appels' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1.5">
              {['TOUS', ...APPEL_FONDS_STATUT_VALEURS].map(s => (
                <Button key={s} variant={filterStatut === s ? 'default' : 'outline'} size="sm" className={filterStatut === s ? 'bg-brand-600' : ''} onClick={() => setFilterStatut(s)}>
                  {s === 'TOUS' ? 'Tous' : STATUT_LABEL_LOOKUP[s]}
                </Button>
              ))}
            </div>
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild><Button className="bg-brand-600 hover:bg-brand-700"><Plus className="size-4 mr-1" />Nouvel appel</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Nouvel appel de fonds</DialogTitle></DialogHeader>
                <div className="space-y-4 pt-2">
                  <div className="space-y-1.5"><Label>Contrat *</Label>
                    <select value={formContratId} onChange={e => setFormContratId(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm">
                      <option value="">Sélectionner...</option>
                      {contrats.filter(c => c.statut === 'ACTIF').map(c => <option key={c.id} value={c.id}>{c.societe.nom} ({c.reference})</option>)}
                    </select>
                  </div>
                  {/* ─── Paramétrage du calcul : un des 5 cas canoniques ─── */}
                  <div className="space-y-1.5">
                    <Label>Mode de calcul du montant *</Label>
                    <select value={formMode} onChange={e => setFormMode(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm">
                      {optionsMode.map(o => <option key={o.couple} value={o.couple}>{o.label}</option>)}
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {formMode === 'DEPENSE_MENSUELLE/MENSUELLE' && 'Montant = dépenses réellement payées sur le mois de la date d\'appel.'}
                      {formMode === 'FONDS_ROULEMENT/TRIMESTRIELLE' && 'Montant = fonds de roulement fixe appelé chaque trimestre.'}
                      {formMode === 'BUDGET_ANNUEL/SEMESTRIELLE' && 'Montant = budget annuel du contrat ÷ 2 (janvier et juillet).'}
                      {formMode === 'DEPENSE_MENSUELLE/TRIMESTRIELLE' && 'Montant = cumul des dépenses payées sur le trimestre de la date d\'appel.'}
                      {formMode === 'FORMULE_SPECIFIQUE/MENSUELLE' && 'Montant = taux % × masse salariale trimestrielle ÷ 3 (mois de la date d\'appel).'}
                      {formMode === coupleSauvegarde && !CHOIX_MODE_CALCUL.some(o => o.couple === coupleSauvegarde) && 'Couple issu du paramétrage sauvegardé de la société.'}
                    </p>
                  </div>
                  {formMode.startsWith('FONDS_ROULEMENT') && (
                    <div className="space-y-1.5">
                      <Label>Fonds de roulement trimestriel (Ar)</Label>
                      <Input type="number" min="0" value={formFondsRoulement} onChange={e => setFormFondsRoulement(e.target.value)} placeholder="ex : 15000000" />
                    </div>
                  )}
                  {formMode.startsWith('FORMULE_SPECIFIQUE') && (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label>Taux (%)</Label>
                        <Input type="number" min="0" max="100" step="0.1" value={formTaux} onChange={e => setFormTaux(e.target.value)} placeholder="ex : 2" />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Masse salariale trimestrielle (Ar)</Label>
                        <Input type="number" min="0" value={formMasse} onChange={e => setFormMasse(e.target.value)} placeholder="ex : 90000000" />
                      </div>
                    </div>
                  )}
                  {formMode === 'BUDGET_ANNUEL/SEMESTRIELLE' && (
                    <p className="text-xs text-muted-foreground">
                      Budget de référence : {contratSelectionne ? formatMontant(contratSelectionne.budgetAnnuel) : '—'} par an → appel de {contratSelectionne ? formatMontant(contratSelectionne.budgetAnnuel / 2) : '—'}.
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Montant (Ar) *</Label>
                      <Input type="number" value={formMontant} onChange={e => setFormMontant(e.target.value)} />
                      {calculEnCours && (
                        <p className="text-xs text-muted-foreground flex items-center gap-1">
                          <Loader2 className="size-3 animate-spin" />Calcul du montant…
                        </p>
                      )}
                      {!calculEnCours && sourceCalcul && (
                        <p className="text-xs text-muted-foreground">
                          {sourceCalcul}{noteCalcul ? ` — ${noteCalcul}` : ''}
                        </p>
                      )}
                    </div>
                    <div className="space-y-1.5"><Label>Date d'appel *</Label><Input type="date" value={formDate} onChange={e => setFormDate(e.target.value)} /></div>
                  </div>
                  <div className="space-y-1.5"><Label>Observations</Label><Input value={formObs} onChange={e => setFormObs(e.target.value)} placeholder="Optionnel" /></div>
                  <Button onClick={handleSubmitAppel} disabled={submitting} className="w-full bg-brand-600">
                    {submitting ? 'Enregistrement...' : 'Enregistrer l\'appel de fonds'}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3"><p className="text-xs text-muted-foreground">Total appels</p><p className="text-lg font-bold">{appels.length}</p></Card>
            <Card className="p-3"><p className="text-xs text-muted-foreground">Montant total</p><p className="text-lg font-bold">{formatMontant(totalAppels)}</p></Card>
            <Card className="p-3"><p className="text-xs text-muted-foreground">Réglés</p><p className="text-lg font-bold text-brand-600">{appels.filter(a => a.statut === 'REGLE').length}</p></Card>
            <Card className="p-3"><p className="text-xs text-muted-foreground">En attente</p><p className="text-lg font-bold text-amber-600">{appelsEnAttente.length}</p></Card>
          </div>
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr className="text-left">
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Société</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Contrat</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground text-right">Montant</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Date appel</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground">Date paiement</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground text-center">Statut</th>
                    <th className="px-4 py-2.5 font-medium text-muted-foreground text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAppels.map(a => (
                    <tr key={a.id} className="border-t hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-medium">{a.contrat.societe.nom}</td>
                      <td className="px-4 py-2.5 text-muted-foreground font-mono text-xs">{a.contrat.reference}</td>
                      <td className="px-4 py-2.5 text-right font-medium">{formatMontant(a.montant)}</td>
                      <td className="px-4 py-2.5">{formatDate(a.dateAppel)}</td>
                      <td className="px-4 py-2.5">{a.datePaiement ? formatDate(a.datePaiement) : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-4 py-2.5 text-center"><Badge variant="outline" className={STATUT_BADGE_LOOKUP[a.statut] || ''}>{STATUT_LABEL_LOOKUP[a.statut] || a.statut}</Badge></td>
                      <td className="px-4 py-2.5 text-right">
                        {a.statut === 'EN_ATTENTE' && (
                          <Button size="sm" variant="outline" onClick={() => marquerRegle(a.id)} className="text-xs h-7 text-brand-600 border-brand-200 dark:border-brand-800">
                            <CheckCircle2 className="size-3 mr-1" />Marquer réglé
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Tab Paramétrage des appels de fonds — mode de calcul par société */}
      {tab === 'parametrage' && <ParametrageAppelsTab annee={selectionPeriode.annee} />}

      {/* Tab Rapport Mensuel */}
      {tab === 'rapport' && (
        <div className="space-y-4">
          <Card className="p-6">
            <h3 className="text-base font-semibold mb-4 flex items-center gap-2">
              <FileBarChart className="size-5 text-brand-600" />
              Rapport mensuel automatique
            </h3>
            <p className="text-sm text-muted-foreground mb-4">
              Chaque mois, un rapport est automatiquement envoyé aux responsables RH ou Finance des entreprises clientes comprenant le détail des remboursements, les dépenses par salarié, les appels de fonds réglés et les fonds disponibles.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
              <div className="space-y-1.5"><Label>Mois</Label>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                  value={rapportMois}
                  onChange={e => setRapportMois(Number(e.target.value))}
                >
                  {['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'].map((m, i) => (
                    <option key={m} value={i + 1}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5"><Label>Entreprise</Label>
                <select className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm">
                  <option value="">Toutes les entreprises</option>
                  {contrats.map(c => <option key={c.id} value={c.id}>{c.societe.nom}</option>)}
                </select>
              </div>
            </div>
            <div className="rounded-lg border bg-muted/30 p-4 space-y-2 mb-4">
              <p className="text-sm font-medium">Contenu du rapport :</p>
              <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                <li>Détail des remboursements du mois</li>
                <li>Dépenses par salarié et par famille</li>
                <li>Appels de fonds réglés</li>
                <li>Montant des fonds disponibles</li>
              </ul>
            </div>
            <div className="flex gap-2">
              <Button className="bg-brand-600 hover:bg-brand-700" onClick={handleGenererRapport} disabled={generatingRapport}>
                {generatingRapport ? <Loader2 className="size-4 mr-1 animate-spin" /> : <TrendingUp className="size-4 mr-1" />}
                Télécharger le rapport PDF
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}