'use client';

/**
 * Circuit cible §1 — Rapprochement ISA × Comptabilité (vue Comptabilité).
 *
 * Liste de contrôle des lignes de rapprochement : CORRESPONDANCE confirmée
 * (passage EN_PAIEMENT automatique), PARTIELLE (anomalies — vérification puis
 * confirmation manuelle avec justification), AUCUNE. Les lignes CONFIRME sont
 * immuables ; la transition EN_PAIEMENT du dossier reste contrôlée serveur.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { RefreshCw, GitCompareArrows, ShieldCheck } from 'lucide-react';
import { statutLabel } from '../format';

interface LigneRapprochement {
  id: string;
  correspondance: string;
  anomalies: string;
  montantISA?: number | string | null;
  montantCompta?: number | string | null;
  ecart?: number | string | null;
  referenceISA?: string | null;
  referenceCompta?: string | null;
  statutRapprochement: string;
  determinePar: string;
  justificationConfirmation?: string | null;
  date: string;
  dossier: {
    id: string;
    numeroDossier: string;
    beneficiaire: string;
    statut: string;
    priorite?: string;
    montantReclame?: number | string | null;
    societe?: { nom: string } | null;
  };
}

function parseAnomalies(anomalies: string): string[] {
  try {
    const parsed = JSON.parse(anomalies);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function montant(v: number | string | null | undefined): string {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && !isNaN(n) ? n.toLocaleString('fr-FR') + ' Ar' : '—';
}

export default function RapprochementSection() {
  const [lignes, setLignes] = useState<LigneRapprochement[]>([]);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [lance, setLance] = useState(false);
  const [confirmationId, setConfirmationId] = useState<string | null>(null);
  const [justification, setJustification] = useState('');
  const [envoiConfirmation, setEnvoiConfirmation] = useState(false);

  const charger = useCallback(async () => {
    setLoading(true);
    setErreur(null);
    try {
      const res = await fetch('/api/comptabilite/rapprochement');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status}`);
      }
      const data = await res.json();
      setLignes(data.lignes || []);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { charger(); }, [charger]);

  const lancerRapprochement = async () => {
    setLance(true);
    setMessage(null);
    try {
      const res = await fetch('/api/comptabilite/rapprochement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur ?? `Erreur ${res.status}`);
      setMessage(
        `Rapprochement terminé : ${data.correspondances} correspondance(s), ` +
        `${data.partielles} partielle(s), ${data.aucune} sans correspondance — ` +
        `${data.passageEnPaiement} dossier(s) passé(s) EN_PAIEMENT automatiquement.`,
      );
      charger();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setLance(false);
    }
  };

  const confirmer = async (ligneId: string) => {
    setEnvoiConfirmation(true);
    try {
      const res = await fetch(`/api/comptabilite/rapprochement/${ligneId}/confirmer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ justification }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur ?? `Erreur ${res.status}`);
      setMessage(data.message ?? 'Rapprochement confirmé.');
      setConfirmationId(null);
      setJustification('');
      charger();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setEnvoiConfirmation(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-brand-600" />
            Rapprochement ISA × Comptabilité — liste de contrôle ({lignes.length})
          </CardTitle>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={charger}>
              <RefreshCw className="h-3 w-3 mr-1" />Actualiser
            </Button>
            <Button size="sm" className="h-7 text-xs" disabled={lance} onClick={lancerRapprochement}>
              <GitCompareArrows className="h-3 w-3 mr-1" />
              {lance ? 'Rapprochement…' : 'Lancer le rapprochement'}
            </Button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          EN_PAIEMENT exige un rapprochement CONFIRMÉ des deux sources (ISA + Comptabilité) —
          jamais un simple import ni une affectation. Un rapprochement partiel doit être vérifié
          puis confirmé avec justification écrite.
        </p>
      </CardHeader>
      <CardContent>
        {message && <p className="text-xs text-brand-700 dark:text-brand-300 mb-3">{message}</p>}
        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}
          </div>
        ) : erreur ? (
          <div className="py-6 text-center">
            <p className="text-sm text-destructive">{erreur}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={charger}>
              <RefreshCw className="h-4 w-4 mr-1" />Réessayer
            </Button>
          </div>
        ) : lignes.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4">
            Aucune ligne de rapprochement — lancez le rapprochement après les imports ISA et Comptabilité.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[860px] space-y-2">
              {lignes.map((ligne) => {
                const anomalies = parseAnomalies(ligne.anomalies);
                const conforme = ligne.correspondance === 'CORRESPONDANCE' && anomalies.length === 0;
                return (
                  <div key={ligne.id} className="border rounded-lg p-3 space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="text-sm font-medium">
                        <span className="font-mono text-brand-600">{ligne.dossier.numeroDossier}</span>
                        <span className="mx-2 text-muted-foreground">—</span>
                        {ligne.dossier.beneficiaire}
                        <span className="text-xs text-muted-foreground"> ({ligne.dossier.societe?.nom})</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className={
                          conforme
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 text-xs'
                            : ligne.correspondance === 'PARTIELLE'
                              ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800 text-xs'
                              : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800 text-xs'
                        }>
                          {ligne.correspondance}
                        </Badge>
                        <Badge variant="outline" className={
                          ligne.statutRapprochement === 'CONFIRME'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 text-xs'
                            : 'bg-muted text-muted-foreground border-border text-xs'
                        }>
                          {ligne.statutRapprochement}
                        </Badge>
                        <Badge variant="outline" className="text-xs">{statutLabel(ligne.dossier.statut)}</Badge>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <span>ISA : <span className="font-medium">{montant(ligne.montantISA)}</span></span>
                      <span>Compta : <span className="font-medium">{montant(ligne.montantCompta)}</span></span>
                      <span>Écart : <span className="font-medium">{montant(ligne.ecart)}</span></span>
                      <span>Dossier : <span className="font-medium">{montant(ligne.dossier.montantReclame)}</span></span>
                      {(ligne.referenceISA || ligne.referenceCompta) && (
                        <>
                          <span>Réf ISA : {ligne.referenceISA || '—'}</span>
                          <span>Réf compta : {ligne.referenceCompta || '—'}</span>
                        </>
                      )}
                    </div>
                    {anomalies.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {anomalies.map((a) => (
                          <Badge key={a} variant="outline" className="bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 text-[10px]">
                            {a}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {ligne.statutRapprochement === 'CONFIRME' && ligne.justificationConfirmation && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <ShieldCheck className="h-3 w-3" />
                        Confirmé avec justification : « {ligne.justificationConfirmation} »
                      </p>
                    )}
                    {ligne.statutRapprochement === 'PROPOSE' && (
                      confirmationId === ligne.id ? (
                        <div className="space-y-2 pt-2 border-t">
                          <Input
                            value={justification}
                            onChange={(e) => setJustification(e.target.value)}
                            placeholder="Justification écrite (obligatoire, ≥ 5 caractères)"
                            className="text-sm"
                          />
                          <div className="flex gap-2">
                            <Button size="sm" className="text-xs h-7" disabled={envoiConfirmation || justification.trim().length < 5} onClick={() => confirmer(ligne.id)}>
                              Confirmer le rapprochement
                            </Button>
                            <Button variant="outline" size="sm" className="text-xs h-7" onClick={() => setConfirmationId(null)}>Annuler</Button>
                          </div>
                        </div>
                      ) : (
                        !conforme && (
                          <Button variant="outline" size="sm" className="text-xs h-7" onClick={() => { setConfirmationId(ligne.id); setMessage(null); }}>
                            <ShieldCheck className="h-3 w-3 mr-1" />Vérifié — confirmer (justification obligatoire)
                          </Button>
                        )
                      )
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
