'use client';

/**
 * Dialog de création / rectification d'un barème (onglet Barèmes du détail
 * société) — habilité au service TECHNIQUE et à l'ADMINISTRATEUR.
 *
 * La soumission passe par POST /api/baremes qui gère le VERSIONNAGE daté :
 *   - barème inexistant → première version ;
 *   - taux/plafond inchangés → ajustement de la période de la version courante ;
 *   - taux ou plafond changés → clôture de la version courante + nouvelle
 *     version (rectification d'un barème ancien ou en cours) ;
 *   - période chevauchant une version existante → 409 motivé, aucune écriture.
 * Aucun écrasement : l'historique des versions reste justifiable.
 */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { getPrestationSelectOptions } from '@/lib/prestations';
import type { BaremeDetail } from './types';

interface BaremeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  societeId: string;
  /** Barème sélectionné (rectification) ou null (nouveau barème). */
  bareme: BaremeDetail | null;
  /** Rechargement du détail société après enregistrement. */
  onEnregistre: () => void;
}

export default function BaremeDialog({
  open, onOpenChange, societeId, bareme, onEnregistre,
}: BaremeDialogProps) {
  const [prestation, setPrestation] = useState('');
  const [taux, setTaux] = useState('');
  const [plafond, setPlafond] = useState('');
  const [valideDu, setValideDu] = useState('');
  const [valideAu, setValideAu] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  // Préremplissage à l'ouverture : rectification d'une version existante ou
  // création d'un nouveau barème (période vide = début immédiat côté API).
  useEffect(() => {
    if (!open) return;
    setPrestation(bareme?.prestation ?? '');
    setTaux(bareme ? String(bareme.tauxCouverture) : '');
    setPlafond(bareme ? String(bareme.plafond) : '');
    setValideDu('');
    setValideAu('');
    setDescription(bareme?.description ?? '');
  }, [open, bareme]);

  async function enregistrer() {
    const tauxNum = parseFloat(taux);
    const plafondNum = parseFloat(plafond);
    if (!prestation || Number.isNaN(tauxNum) || Number.isNaN(plafondNum) || plafondNum <= 0) {
      toast.error('Prestation, taux (0–100) et plafond (> 0) sont requis');
      return;
    }
    if (valideDu && valideAu && valideAu < valideDu) {
      toast.error('La fin de validité doit être postérieure ou égale au début');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/baremes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          societeId,
          prestation,
          tauxCouverture: tauxNum,
          plafond: plafondNum,
          ...(description ? { description } : {}),
          ...(valideDu ? { valideDu } : {}),
          ...(valideAu ? { valideAu } : {}),
          ...(bareme ? { motif: `Rectification du barème ${bareme.prestation} (v${bareme.version ?? '?'})` } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 409 && data?.versionsEnConflit?.length) {
        toast.error(
          `Période en conflit avec la version existante (${data.versionsEnConflit.length}) — ajustez les dates de validité.`,
          { duration: 6000 }
        );
        return;
      }
      if (res.status === 403) {
        toast.error('Accès refusé : seuls l\u2019administrateur et le service technique gèrent les barèmes.');
        return;
      }
      if (!res.ok) {
        toast.error(
          (data && typeof data.erreur === 'string' && data.erreur) ||
            `Erreur ${res.status} : impossible d\u2019enregistrer le barème`
        );
        return;
      }
      toast.success(bareme ? `Barème rectifié (version ${data?.bareme?.version ?? 'nouvelle'})` : 'Barème créé');
      onEnregistre();
      onOpenChange(false);
    } catch {
      toast.error('Erreur réseau : barème non enregistré');
    } finally {
      setSaving(false);
    }
  }

  const groupes = getPrestationSelectOptions();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {bareme ? `Rectifier le barème — ${bareme.prestation}${bareme.version ? ` (v${bareme.version})` : ''}` : 'Nouveau barème'}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {bareme
              ? 'Une modification du taux ou du plafond clôture la version courante et ouvre une nouvelle version — l\u2019historique reste justifiable.'
              : 'Crée la première version du barème pour cette prestation — l\u2019anti-chevauchement des périodes de validité est contrôlé par le serveur.'}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Prestation *</Label>
              <select
                value={prestation}
                onChange={(e) => setPrestation(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
              >
                <option value="">Sélectionner...</option>
                {groupes.map((g) => (
                  <optgroup key={g.group} label={g.group}>
                    {g.options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Taux de couverture (%) *</Label>
              <Input type="number" min="0" max="100" step="0.5" value={taux} onChange={(e) => setTaux(e.target.value)} placeholder="80" />
            </div>
            <div className="space-y-1.5">
              <Label>Plafond annuel (Ar) *</Label>
              <Input type="number" min="0" step="1000" value={plafond} onChange={(e) => setPlafond(e.target.value)} placeholder="1000000" />
            </div>
            <div className="space-y-1.5">
              <Label>Début de validité</Label>
              <Input type="date" value={valideDu} onChange={(e) => setValideDu(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Fin de validité</Label>
              <Input type="date" value={valideAu} onChange={(e) => setValideAu(e.target.value)} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Description</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex : barème hospitalisation convention 2026" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Annuler</Button>
          <Button onClick={enregistrer} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {bareme ? 'Rectifier' : 'Créer le barème'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
