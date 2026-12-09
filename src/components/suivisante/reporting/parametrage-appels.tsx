'use client';

import { useCallback, useEffect, useState, Fragment } from 'react';
import { SlidersHorizontal, ChevronDown, ChevronRight, Loader2, Pencil, CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { formatMontant, formatDate } from '../format';
import {
  LIBELLES_MODES,
  LIBELLES_PERIODICITES,
  DESCRIPTION_MODE,
} from '@/lib/appels-fonds-moteur';

// ─── Onglet « Paramétrage des appels de fonds » (Reporting > Reporting) ─────
// Un mode de calcul par société parmi les 5 couples canoniques :
//   1. Dépenses réelles / mensuelle        2. Fonds de roulement / trimestrielle
//   3. Budget annuel / semestrielle        4. Dépenses réelles / trimestrielle
//   5. Formule spécifique / mensuelle
// Chaque société affiche l'aperçu calculé de l'année (montant par période).

interface ParametresMode {
  fondsRoulement?: number;
  formule?: string;
  tauxPourcent?: number;
  masseSalarialeTrimestrielle?: number;
}

interface Parametrage {
  id?: string;
  mode: string;
  periodicite: string;
  parametres: ParametresMode;
  dateDebut: string | null;
  actif: boolean;
}

interface LigneApercu {
  index: number;
  libelle: string;
  debut: string;
  fin: string;
  montant: number;
  source: string;
  applicable: boolean;
  note?: string;
}

interface Apercu {
  lignes: LigneApercu[];
  totalAnnuel: number;
  nombreAppels: number;
  notes: string[];
}

interface EntreeSociete {
  societe: { id: string; nom: string };
  budgetAnnuelContratActif: number | null;
  parametrage: Parametrage | null;
  apercu: Apercu | null;
}

const MODES = Object.keys(LIBELLES_MODES) as Array<keyof typeof LIBELLES_MODES>;
const PERIODICITES = Object.keys(LIBELLES_PERIODICITES) as Array<keyof typeof LIBELLES_PERIODICITES>;

export default function ParametrageAppelsTab({ annee }: { annee: number }) {
  const [donnees, setDonnees] = useState<EntreeSociete[]>([]);
  const [loading, setLoading] = useState(true);
  const [deplie, setDeplie] = useState<string | null>(null);
  const [edition, setEdition] = useState<EntreeSociete | null>(null);
  const [saving, setSaving] = useState(false);

  // Formulaire d'édition
  const [formMode, setFormMode] = useState<keyof typeof LIBELLES_MODES>('DEPENSE_MENSUELLE');
  const [formPeriodicite, setFormPeriodicite] = useState<keyof typeof LIBELLES_PERIODICITES>('MENSUELLE');
  const [formFondsRoulement, setFormFondsRoulement] = useState('');
  const [formFormule, setFormFormule] = useState('');
  const [formTaux, setFormTaux] = useState('');
  const [formMasseSalariale, setFormMasseSalariale] = useState('');
  const [formDateDebut, setFormDateDebut] = useState('');
  const [formActif, setFormActif] = useState(true);

  const charger = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/appels-fonds/parametrage?annee=${annee}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setDonnees(Array.isArray(data?.societes) ? data.societes : []);
    } catch {
      toast.error('Erreur lors du chargement du paramétrage');
    } finally {
      setLoading(false);
    }
  }, [annee]);

  useEffect(() => { charger(); }, [charger]);

  function ouvrirEdition(entree: EntreeSociete) {
    const p = entree.parametrage;
    setFormMode((p?.mode as keyof typeof LIBELLES_MODES) ?? 'DEPENSE_MENSUELLE');
    setFormPeriodicite((p?.periodicite === 'PERSONNALISEE' ? 'MENSUELLE' : (p?.periodicite as keyof typeof LIBELLES_PERIODICITES)) ?? 'MENSUELLE');
    setFormFondsRoulement(p?.parametres.fondsRoulement != null ? String(p.parametres.fondsRoulement) : '');
    setFormFormule(p?.parametres.formule ?? '');
    setFormTaux(p?.parametres.tauxPourcent != null ? String(p.parametres.tauxPourcent) : '');
    setFormMasseSalariale(p?.parametres.masseSalarialeTrimestrielle != null ? String(p.parametres.masseSalarialeTrimestrielle) : '');
    setFormDateDebut(p?.dateDebut ?? '');
    setFormActif(p?.actif ?? true);
    setEdition(entree);
  }

  async function enregistrer() {
    if (!edition) return;
    const parametres: ParametresMode = {};
    if (formMode === 'FONDS_ROULEMENT') {
      parametres.fondsRoulement = formFondsRoulement === '' ? undefined : Number(formFondsRoulement);
    }
    if (formMode === 'FORMULE_SPECIFIQUE') {
      parametres.formule = formFormule.trim() || undefined;
      parametres.tauxPourcent = formTaux === '' ? undefined : Number(formTaux);
      parametres.masseSalarialeTrimestrielle = formMasseSalariale === '' ? undefined : Number(formMasseSalariale);
    }
    setSaving(true);
    try {
      const res = await fetch('/api/appels-fonds/parametrage', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          societeId: edition.societe.id,
          mode: formMode,
          periodicite: formPeriodicite,
          parametres,
          dateDebut: formDateDebut || null,
          actif: formActif,
          annee,
        }),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        toast.error(detail?.erreur ?? "Erreur lors de l'enregistrement");
        return;
      }
      toast.success('Paramétrage enregistré');
      setEdition(null);
      charger();
    } catch {
      toast.error("Erreur réseau lors de l'enregistrement");
    } finally {
      setSaving(false);
    }
  }

  const parametrees = donnees.filter((d) => d.parametrage);
  const totalAnnee = parametrees.reduce((s, d) => s + (d.apercu?.totalAnnuel ?? 0), 0);
  const totalAppels = parametrees.reduce((s, d) => s + (d.apercu?.nombreAppels ?? 0), 0);

  function libelleParametres(p: Parametrage): string {
    const vals: string[] = [];
    if (p.parametres.fondsRoulement != null) vals.push(`fonds : ${formatMontant(p.parametres.fondsRoulement)}/trimestre`);
    if (p.parametres.formule) vals.push(p.parametres.formule);
    if (p.parametres.tauxPourcent != null) vals.push(`${p.parametres.tauxPourcent} %`);
    if (p.parametres.masseSalarialeTrimestrielle != null) vals.push(`masse : ${formatMontant(p.parametres.masseSalarialeTrimestrielle)}/trimestre`);
    return vals.length ? vals.join(' · ') : '—';
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3"><p className="text-xs text-muted-foreground">Sociétés actives</p><p className="text-lg font-bold">{donnees.length}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">Sociétés paramétrées</p><p className="text-lg font-bold text-brand-600">{parametrees.length}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">Appels attendus {annee}</p><p className="text-lg font-bold">{totalAppels}</p></Card>
        <Card className="p-3"><p className="text-xs text-muted-foreground">Total des appels {annee}</p><p className="text-lg font-bold">{formatMontant(totalAnnee)}</p></Card>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Chargement du paramétrage…
          </div>
        ) : donnees.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">Aucune société active.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr className="text-left">
                  <th className="px-4 py-2.5 font-medium text-muted-foreground w-8"></th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground">Société</th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground">Mode de calcul</th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground">Périodicité</th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground">Paramètres</th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground text-center">Appels {annee}</th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground text-right">Total {annee}</th>
                  <th className="px-4 py-2.5 font-medium text-muted-foreground text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {donnees.map((d) => {
                  const p = d.parametrage;
                  const ouvert = deplie === d.societe.id;
                  return (
                    <Fragment key={d.societe.id}>
                      <tr className="border-t hover:bg-muted/30">
                        <td className="px-2 py-2.5">
                          {d.apercu ? (
                            <button onClick={() => setDeplie(ouvert ? null : d.societe.id)} className="text-muted-foreground hover:text-foreground" aria-label="Détail du calendrier">
                              {ouvert ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                            </button>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-medium">{d.societe.nom}</td>
                        <td className="px-4 py-2.5">
                          {p ? (
                            <Badge variant="outline" className={p.actif ? 'text-brand-700 border-brand-300 dark:border-brand-700' : 'text-muted-foreground'}>
                              <SlidersHorizontal className="size-3 mr-1" />{LIBELLES_MODES[p.mode as keyof typeof LIBELLES_MODES] ?? p.mode}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-xs">Non paramétré</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground">{p ? (LIBELLES_PERIODICITES[(p.periodicite === 'PERSONNALISEE' ? 'MENSUELLE' : p.periodicite) as keyof typeof LIBELLES_PERIODICITES] ?? p.periodicite) : '—'}</td>
                        <td className="px-4 py-2.5 text-xs text-muted-foreground max-w-64">{p ? libelleParametres(p) : '—'}</td>
                        <td className="px-4 py-2.5 text-center">{d.apercu ? d.apercu.nombreAppels : '—'}</td>
                        <td className="px-4 py-2.5 text-right font-medium">{d.apercu ? formatMontant(d.apercu.totalAnnuel) : '—'}</td>
                        <td className="px-4 py-2.5 text-right">
                          <Button size="sm" variant="outline" onClick={() => ouvrirEdition(d)} className="h-7 text-xs text-brand-600 border-brand-200 dark:border-brand-800">
                            <Pencil className="size-3 mr-1" />Paramétrer
                          </Button>
                        </td>
                      </tr>
                      {ouvert && d.apercu && (
                        <tr className="border-t bg-muted/20">
                          <td></td>
                          <td colSpan={7} className="px-4 py-3">
                            {d.apercu.notes.length > 0 && (
                              <p className="text-xs text-amber-600 mb-2">{d.apercu.notes.join(' — ')}</p>
                            )}
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="text-left text-muted-foreground">
                                    <th className="py-1 pr-4 font-medium">Période</th>
                                    <th className="py-1 pr-4 font-medium text-right">Montant de l&apos;appel</th>
                                    <th className="py-1 pr-4 font-medium">Calcul</th>
                                    <th className="py-1 font-medium">Note</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {d.apercu.lignes.map((l) => (
                                    <tr key={l.index} className={l.applicable ? '' : 'opacity-50'}>
                                      <td className="py-1 pr-4 whitespace-nowrap">{l.libelle}</td>
                                      <td className="py-1 pr-4 text-right font-medium">{formatMontant(l.montant)}</td>
                                      <td className="py-1 pr-4 text-muted-foreground">{l.source}</td>
                                      <td className="py-1 text-muted-foreground">{l.note ?? ''}</td>
                                    </tr>
                                  ))}
                                </tbody>
                                <tfoot>
                                  <tr className="border-t">
                                    <td className="py-1.5 pr-4 font-medium">{d.apercu.nombreAppels} appel(s)</td>
                                    <td className="py-1.5 pr-4 text-right font-bold">{formatMontant(d.apercu.totalAnnuel)}</td>
                                    <td colSpan={2}></td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Dialog open={!!edition} onOpenChange={(o) => !o && setEdition(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mode de calcul des appels de fonds{edition ? ` — ${edition.societe.nom}` : ''}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Mode de calcul *</Label>
                <select value={formMode} onChange={(e) => setFormMode(e.target.value as keyof typeof LIBELLES_MODES)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm">
                  {MODES.map((m) => <option key={m} value={m}>{LIBELLES_MODES[m]}</option>)}
                </select>
                <p className="text-xs text-muted-foreground">{DESCRIPTION_MODE[formMode]}</p>
              </div>
              <div className="space-y-1.5">
                <Label>Périodicité *</Label>
                <select value={formPeriodicite} onChange={(e) => setFormPeriodicite(e.target.value as keyof typeof LIBELLES_PERIODICITES)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm">
                  {PERIODICITES.map((pp) => <option key={pp} value={pp}>{LIBELLES_PERIODICITES[pp]}</option>)}
                </select>
              </div>
            </div>

            {formMode === 'FONDS_ROULEMENT' && (
              <div className="space-y-1.5">
                <Label>Fonds de roulement trimestriel (Ar) *</Label>
                <Input type="number" min="0" value={formFondsRoulement} onChange={(e) => setFormFondsRoulement(e.target.value)} placeholder="ex : 15000000" />
                <p className="text-xs text-muted-foreground">Montant appelé à chaque trimestre (ex : 15 000 000 Ar → 60 000 000 Ar/an).</p>
              </div>
            )}

            {formMode === 'FORMULE_SPECIFIQUE' && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Formule *</Label>
                  <Input value={formFormule} onChange={(e) => setFormFormule(e.target.value)} placeholder="ex : 2% masse salariale trimestrielle" />
                  <p className="text-xs text-muted-foreground">Le taux (% ) est extrait de la formule, ou saisi ci-dessous pour le forcer.</p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>Taux (%) — optionnel</Label>
                    <Input type="number" min="0" max="100" step="0.1" value={formTaux} onChange={(e) => setFormTaux(e.target.value)} placeholder="ex : 2" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Masse salariale trimestrielle (Ar)</Label>
                    <Input type="number" min="0" value={formMasseSalariale} onChange={(e) => setFormMasseSalariale(e.target.value)} placeholder="ex : 90000000" />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Appel mensuel = taux × masse salariale du trimestre ÷ 3.</p>
              </div>
            )}

            {formMode === 'BUDGET_ANNUEL' && edition && (
              <p className="text-xs text-muted-foreground">
                Budget de référence : contrat ACTIF — {edition.budgetAnnuelContratActif != null ? formatMontant(edition.budgetAnnuelContratActif) : 'aucun contrat actif'} → appel de {edition.budgetAnnuelContratActif != null ? formatMontant(edition.budgetAnnuelContratActif / 2) : '—'} en {LIBELLES_PERIODICITES[formPeriodicite] === 'Semestrielle' ? 'janvier et juillet' : 'chaque période'}.
              </p>
            )}

            {formMode === 'DEPENSE_MENSUELLE' && (
              <p className="text-xs text-muted-foreground">
                Montant = dépenses réellement payées sur la période ({formPeriodicite === 'MENSUELLE' ? '12 appels variables' : formPeriodicite === 'TRIMESTRIELLE' ? '4 appels — cumul du trimestre' : '2 appels — cumul du semestre'}).
              </p>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Début d&apos;application</Label>
                <Input type="date" value={formDateDebut} onChange={(e) => setFormDateDebut(e.target.value)} />
                <p className="text-xs text-muted-foreground flex items-center gap-1"><CalendarClock className="size-3" />Les périodes finies avant cette date ne génèrent pas d&apos;appel.</p>
              </div>
              <div className="space-y-1.5">
                <Label>Statut</Label>
                <label className="flex items-center gap-2 h-9 text-sm">
                  <input type="checkbox" checked={formActif} onChange={(e) => setFormActif(e.target.checked)} className="size-4" />
                  Paramétrage actif
                </label>
              </div>
            </div>

            <Button onClick={enregistrer} disabled={saving} className="w-full bg-brand-600">
              {saving ? 'Enregistrement...' : 'Enregistrer le paramétrage'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
