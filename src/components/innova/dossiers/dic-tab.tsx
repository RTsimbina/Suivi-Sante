'use client';

/**
 * Circuit cible §2 + §4 — Onglet DIC et EXCLUSION du détail dossier.
 *
 * DIC : le médecin conseil (SANTE) crée une demande d'informations
 * complémentaires vers l'un des trois destinataires ; le destinataire répond
 * DANS le dossier (append-only) ; la réponse remonte automatiquement au
 * médecin initiateur (le dossier reste EN_ANALYSE — aucune validation
 * automatique).
 *
 * Exclusion médicale : SANTE décide d'une exclusion PARTIELLE (montant exclu <
 * montant demandé — le montant restant éligible est calculé côté serveur) ou
 * TOTALE (dossier REJETE, montant restant éligible = 0).
 *
 * Les droits réels sont vérifiés CÔTÉ SERVEUR (roles par route) — l'interface
 * affiche les formulaires dès que l'état du dossier le permet et transmet le
 * message d'erreur exact de l'API en cas de refus de rôle.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { RefreshCw, Send, ShieldAlert, MessageSquarePlus, Paperclip } from 'lucide-react';
import { toast } from 'sonner';
import { formatDate } from '../format';
import { DESTINATAIRES_DIC } from '@/lib/statuts';

interface DicEchange {
  id: string;
  type: string;
  auteurNom?: string | null;
  contenu: string;
  observation?: string | null;
  documentUrl?: string | null;
  // Workflow REÇU 2026-12 (Étape 3) : décision tranchée + pièces jointes
  decision?: string | null;
  pieces?: Array<{ url: string; nom: string }> | null;
  date: string;
}

interface DicDemande {
  id: string;
  numero: number;
  destinataireService: string;
  destinataireUserId?: string | null;
  destinataire?: { nom: string; email: string } | null;
  motif: string;
  informationsAttendues: string;
  piecesDemandees?: string | null;
  statut: string;
  creeeLe: string;
  reponduLe?: string | null;
  echanges: DicEchange[];
}

interface DicTabProps {
  dossierId: string;
  statut: string;
  montantReclame: number;
  /** Rafraîchit le détail du dossier (après exclusion — montants changés). */
  onDossierChange: () => void;
}

const LABELS_DESTINATAIRES = new Map(DESTINATAIRES_DIC.map((d) => [d.valeur, d.label]));

export default function DicTab({ dossierId, statut, montantReclame, onDossierChange }: DicTabProps) {
  const [dicDemandes, setDicDemandes] = useState<DicDemande[]>([]);
  const [loading, setLoading] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);

  // ─── Création DIC ───────────────────────────────────────────────────────────
  const [destinataireService, setDestinataireService] = useState<string>('SERVICE_MEDICAL');
  const [destinataireEmail, setDestinataireEmail] = useState('');
  const [motif, setMotif] = useState('');
  const [informationsAttendues, setInformationsAttendues] = useState('');
  const [piecesDemandees, setPiecesDemandees] = useState('');
  const [envoiDic, setEnvoiDic] = useState(false);
  const [messageDic, setMessageDic] = useState<string | null>(null);

  // ─── Réponse DIC ────────────────────────────────────────────────────────────
  const [dicReponseId, setDicReponseId] = useState<string | null>(null);
  const [contenuReponse, setContenuReponse] = useState('');
  const [observationReponse, setObservationReponse] = useState('');
  const [documentUrlReponse, setDocumentUrlReponse] = useState('');
  const [envoiReponse, setEnvoiReponse] = useState(false);
  const [messageReponse, setMessageReponse] = useState<string | null>(null);
  // Workflow REÇU 2026-12 (Étape 3) : décision tranchée + pièces jointes
  // (chacune déposée via /api/upload → Justificatif du dossier, référencée).
  const [decisionReponse, setDecisionReponse] = useState<'' | 'APPROBEE' | 'REJETEE'>('');
  const [piecesReponse, setPiecesReponse] = useState<Array<{ url: string; nom: string }>>([]);
  const [chargementPiece, setChargementPiece] = useState(false);

  // ─── Exclusion médicale ─────────────────────────────────────────────────────
  const [montantExclu, setMontantExclu] = useState('');
  const [motifExclusion, setMotifExclusion] = useState('');
  const [envoiExclusion, setEnvoiExclusion] = useState(false);
  const [messageExclusion, setMessageExclusion] = useState<string | null>(null);

  const charger = useCallback(async () => {
    setLoading(true);
    setErreur(null);
    try {
      const res = await fetch(`/api/dic?dossierId=${encodeURIComponent(dossierId)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.erreur ?? `Erreur ${res.status}`);
      }
      const data = await res.json();
      setDicDemandes(data.dicDemandes || []);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setLoading(false);
    }
  }, [dossierId]);

  useEffect(() => { charger(); }, [charger]);

  const creerDic = async () => {
    setEnvoiDic(true);
    setMessageDic(null);
    try {
      const body: Record<string, unknown> = {
        dossierId,
        destinataireService,
        motif,
        informationsAttendues,
      };
      if (destinataireEmail.trim()) body.destinataireEmail = destinataireEmail.trim();
      if (piecesDemandees.trim()) body.piecesDemandees = piecesDemandees.trim();
      const res = await fetch('/api/dic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur ?? `Erreur ${res.status}`);
      setMessageDic(`DIC #${data.numero} créée — en attente de réponse.`);
      setMotif('');
      setInformationsAttendues('');
      setPiecesDemandees('');
      setDestinataireEmail('');
      charger();
    } catch (e) {
      setMessageDic(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setEnvoiDic(false);
    }
  };

  const repondreDic = async () => {
    if (!dicReponseId) return;
    setEnvoiReponse(true);
    setMessageReponse(null);
    try {
      const body: Record<string, unknown> = { contenu: contenuReponse };
      if (observationReponse.trim()) body.observation = observationReponse.trim();
      if (documentUrlReponse.trim()) body.documentUrl = documentUrlReponse.trim();
      if (decisionReponse) body.decision = decisionReponse;
      if (piecesReponse.length > 0) body.pieces = piecesReponse;
      const res = await fetch(`/api/dic/${dicReponseId}/reponse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur ?? `Erreur ${res.status}`);
      setMessageReponse(
        decisionReponse === 'APPROBEE'
          ? 'Décision APPROBÉE enregistrée — le dossier est validé et transmis au service Technique (responsable notifié).'
          : decisionReponse === 'REJETEE'
            ? 'Décision REJETÉE enregistrée — le dossier est clôturé, historique conservé (médecin notifié).'
            : 'Réponse transmise — la demande est de retour dans la file du médecin conseil.',
      );
      setDicReponseId(null);
      setContenuReponse('');
      setObservationReponse('');
      setDocumentUrlReponse('');
      setDecisionReponse('');
      setPiecesReponse([]);
      charger();
      onDossierChange();
    } catch (e) {
      setMessageReponse(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setEnvoiReponse(false);
    }
  };

  // Workflow REÇU 2026-12 : dépôt d'une pièce jointe sur le dossier
  // (Justificatif type AUTRE) — l'URL interne est référencée dans la réponse.
  const deposerPiece = async (file: File) => {
    setChargementPiece(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('dossierId', dossierId);
      fd.append('type', 'AUTRE');
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur ?? `Erreur ${res.status}`);
      setPiecesReponse((prev) => [...prev, { url: `/api/upload?id=${data.id}`, nom: data.nomFichier ?? file.name }]);
      toast.success('Pièce déposée', { description: file.name });
    } catch (e) {
      setMessageReponse(e instanceof Error ? e.message : 'Erreur lors du dépôt de la pièce');
    } finally {
      setChargementPiece(false);
    }
  };

  const deciderExclusion = async () => {
    setEnvoiExclusion(true);
    setMessageExclusion(null);
    try {
      const res = await fetch(`/api/dossiers/${dossierId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ montantExclu: Number(montantExclu), motifExclusion }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.erreur ?? `Erreur ${res.status}`);
      const totale = Number(montantExclu) >= montantReclame;
      setMessageExclusion(
        totale
          ? 'Exclusion TOTALE enregistrée — le dossier passe REJETE (non payable).'
          : 'Exclusion PARTIELLE enregistrée — le montant restant éligible est enregistré côté serveur.',
      );
      setMontantExclu('');
      setMotifExclusion('');
      onDossierChange();
    } catch (e) {
      setMessageExclusion(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setEnvoiExclusion(false);
    }
  };

  const dicPossible = statut === 'EN_ANALYSE';

  return (
    <div className="space-y-4">
      {/* ─── Exclusion médicale (partielle / totale) ─────────────────────────── */}
      {dicPossible && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-600" />Exclusion médicale (partielle ou totale)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Montant restant éligible = montant initial demandé ({montantReclame.toLocaleString('fr-FR')} Ar)
              − montant exclu. Une exclusion TOTALE (montant exclu = montant demandé) rejette le dossier.
              Le montant initial n&apos;est jamais écrasé.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Montant exclu (Ar)</Label>
                <Input
                  type="number" min={0} max={montantReclame} value={montantExclu}
                  onChange={(e) => setMontantExclu(e.target.value)}
                  placeholder="ex. 200000"
                  className="text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Motif de l&apos;exclusion (obligatoire)</Label>
                <Input
                  value={motifExclusion}
                  onChange={(e) => setMotifExclusion(e.target.value)}
                  placeholder="Motif détaillé"
                  className="text-sm"
                />
              </div>
            </div>
            <Button
              size="sm" className="text-xs" disabled={envoiExclusion || !montantExclu || !motifExclusion.trim()}
              onClick={deciderExclusion}
            >
              <Send className="h-3.5 w-3.5 mr-1" />
              {Number(montantExclu) >= montantReclame ? 'Exclure TOTALEMENT' : 'Exclure PARTIELLEMENT'}
            </Button>
            {messageExclusion && <p className="text-xs text-muted-foreground">{messageExclusion}</p>}
          </CardContent>
        </Card>
      )}

      {/* ─── Création DIC (médecin conseil) ──────────────────────────────────── */}
      {dicPossible && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <MessageSquarePlus className="h-4 w-4 text-brand-600" />Nouvelle DIC — demande d&apos;informations complémentaires
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Destinataire (obligatoire)</Label>
                <Select value={destinataireService} onValueChange={setDestinataireService}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DESTINATAIRES_DIC.map((d) => (
                      <SelectItem key={d.valeur} value={d.valeur} className="text-xs">{d.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">
                  E-mail du destinataire nommé {destinataireService === 'GESTIONNAIRE_PORTEFEUILLE' ? '(obligatoire — membre TECHNIQUE)' : '(optionnel)'}
                </Label>
                <Input
                  value={destinataireEmail}
                  onChange={(e) => setDestinataireEmail(e.target.value)}
                  placeholder="prenom.nom@innova.mg"
                  className="text-sm"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Motif de la demande (obligatoire)</Label>
              <Input value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="ex. Compte rendu opératoire manquant" className="text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Informations attendues (obligatoires)</Label>
              <Textarea
                value={informationsAttendues}
                onChange={(e) => setInformationsAttendues(e.target.value)}
                placeholder="Liste précise des informations ou documents attendus"
                className="text-sm min-h-[60px]"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Pièces / justificatifs demandés (optionnel)</Label>
              <Input value={piecesDemandees} onChange={(e) => setPiecesDemandees(e.target.value)} className="text-sm" />
            </div>
            <Button
              size="sm" className="text-xs"
              disabled={envoiDic || !motif.trim() || !informationsAttendues.trim()
                || (destinataireService === 'GESTIONNAIRE_PORTEFEUILLE' && !destinataireEmail.trim())}
              onClick={creerDic}
            >
              <Send className="h-3.5 w-3.5 mr-1" />Transmettre la DIC
            </Button>
            {messageDic && <p className="text-xs text-muted-foreground">{messageDic}</p>}
          </CardContent>
        </Card>
      )}

      {/* ─── Demandes DIC existantes ─────────────────────────────────────────── */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-medium">Demandes DIC ({dicDemandes.length})</CardTitle>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={charger}>
              <RefreshCw className="h-3.5 w-3.5 mr-1" />Actualiser
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-xs text-muted-foreground">Chargement…</p>
          ) : erreur ? (
            <div className="text-center py-4">
              <p className="text-xs text-destructive">{erreur}</p>
              <Button variant="outline" size="sm" className="mt-2 h-7 text-xs" onClick={charger}>
                <RefreshCw className="h-3 w-3 mr-1" />Réessayer
              </Button>
            </div>
          ) : dicDemandes.length === 0 ? (
            <p className="text-xs text-muted-foreground">Aucune demande d&apos;informations complémentaires.</p>
          ) : (
            <div className="space-y-4">
              {dicDemandes.map((dic) => (
                <div key={dic.id} className="border rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="text-sm font-medium">
                      DIC #{dic.numero} — {LABELS_DESTINATAIRES.get(dic.destinataireService) ?? dic.destinataireService}
                      {dic.destinataire ? ` (${dic.destinataire.nom})` : ''}
                    </div>
                    <Badge variant="outline" className={
                      dic.statut === 'EN_ATTENTE'
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                        : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    }>
                      {dic.statut === 'EN_ATTENTE' ? 'En attente de réponse' : 'Réponse transmise'}
                    </Badge>
                  </div>
                  <p className="text-xs"><span className="font-medium">Motif :</span> {dic.motif}</p>
                  <p className="text-xs"><span className="font-medium">Informations attendues :</span> {dic.informationsAttendues}</p>
                  {dic.piecesDemandees && (
                    <p className="text-xs"><span className="font-medium">Pièces demandées :</span> {dic.piecesDemandees}</p>
                  )}
                  <p className="text-xs text-muted-foreground">Envoyée le {formatDate(dic.creeeLe)}</p>

                  {/* Échanges — append-only, aucun échange n'écrase un précédent */}
                  <div className="space-y-2 border-l-2 border-muted pl-3">
                    {dic.echanges.map((echange) => (
                      <div key={echange.id} className="text-xs">
                        <span className="font-medium">
                          {echange.type === 'DEMANDE' ? 'Demande' : echange.type === 'REPONSE' ? 'Réponse' : 'Décision'}
                        </span>
                        {echange.auteurNom ? ` — ${echange.auteurNom}` : ''}
                        <span className="text-muted-foreground"> ({formatDate(echange.date)})</span>
                        {echange.decision && (
                          <Badge variant="outline" className={
                            echange.decision === 'APPROBEE'
                              ? 'ml-1.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'ml-1.5 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                          }>
                            {echange.decision === 'APPROBEE' ? 'APPROBÉE' : 'REJETÉE'}
                          </Badge>
                        )}
                        <p className="mt-0.5">{echange.contenu}</p>
                        {echange.observation && <p className="text-muted-foreground mt-0.5">Observation : {echange.observation}</p>}
                        {echange.documentUrl && <p className="text-brand-600 mt-0.5">Document : {echange.documentUrl}</p>}
                        {echange.pieces && Array.isArray(echange.pieces) && echange.pieces.length > 0 && (
                          <div className="mt-1 space-y-0.5">
                            <span className="text-muted-foreground">Pièces jointes :</span>
                            {echange.pieces.map((piece, idx) => (
                              <a key={idx} href={piece.url} target="_blank" rel="noreferrer" className="block text-brand-600 hover:underline">
                                <Paperclip className="h-3 w-3 inline mr-1" />{piece.nom}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Réponse — si la demande est en attente */}
                  {dic.statut === 'EN_ATTENTE' && (
                    dicReponseId === dic.id ? (
                      <div className="space-y-2 pt-2 border-t">
                        {/* Workflow REÇU 2026-12 (Étape 3) : avis simple OU décision */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-medium">Nature de la réponse :</span>
                          {[
                            { v: '', label: 'Avis simple (retour au médecin)' },
                            { v: 'APPROBEE', label: 'APPROUVER la demande' },
                            { v: 'REJETEE', label: 'REJETER la demande' },
                          ].map((opt) => (
                            <button
                              key={opt.v || 'avis'}
                              type="button"
                              onClick={() => setDecisionReponse(opt.v as '' | 'APPROBEE' | 'REJETEE')}
                              className={`px-2 py-1 rounded text-xs border transition-colors ${
                                decisionReponse === opt.v
                                  ? 'bg-brand-600 text-white border-brand-600'
                                  : 'bg-background text-muted-foreground border-border hover:bg-muted/50'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <Textarea
                          value={contenuReponse}
                          onChange={(e) => setContenuReponse(e.target.value)}
                          placeholder={decisionReponse === 'REJETEE'
                            ? 'Commentaire justifiant le rejet (OBLIGATOIRE — 10 caractères minimum ; le dossier sera clôturé)'
                            : decisionReponse === 'APPROBEE'
                              ? 'Commentaire d\'approbation (le dossier sera validé — barèmes et plafonds re-vérifiés)'
                              : 'Réponse (obligatoire)'}
                          className="text-sm min-h-[60px]"
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Input
                            value={observationReponse}
                            onChange={(e) => setObservationReponse(e.target.value)}
                            placeholder="Observation (optionnelle)"
                            className="text-sm"
                          />
                          <Input
                            value={documentUrlReponse}
                            onChange={(e) => setDocumentUrlReponse(e.target.value)}
                            placeholder="Référence du document complémentaire (optionnel)"
                            className="text-sm"
                          />
                        </div>
                        {/* Pièces jointes — déposées sur le dossier puis référencées */}
                        <div className="flex items-center gap-2 flex-wrap">
                          <label className="inline-flex items-center gap-1.5 text-xs border rounded px-2 py-1.5 cursor-pointer hover:bg-muted/50">
                            <Paperclip className="h-3.5 w-3.5" />
                            {chargementPiece ? 'Dépôt…' : 'Joindre une pièce'}
                            <input
                              type="file"
                              className="hidden"
                              disabled={chargementPiece}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) deposerPiece(f);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {piecesReponse.map((piece, idx) => (
                            <span key={idx} className="text-xs text-muted-foreground border rounded px-1.5 py-0.5">
                              {piece.nom}
                              <button type="button" className="ml-1 text-destructive" onClick={() => setPiecesReponse((prev) => prev.filter((_, i) => i !== idx))}>×</button>
                            </span>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <Button size="sm" className="text-xs"
                            disabled={envoiReponse || !contenuReponse.trim() || (decisionReponse === 'REJETEE' && contenuReponse.trim().length < 10)}
                            onClick={repondreDic}>
                            <Send className="h-3.5 w-3.5 mr-1" />
                            {decisionReponse === 'APPROBEE' ? 'Approuver la demande' : decisionReponse === 'REJETEE' ? 'Rejeter la demande' : 'Transmettre la réponse au médecin conseil'}
                          </Button>
                          <Button variant="outline" size="sm" className="text-xs" onClick={() => setDicReponseId(null)}>Annuler</Button>
                        </div>
                        {messageReponse && <p className="text-xs text-muted-foreground">{messageReponse}</p>}
                      </div>
                    ) : (
                      <Button variant="outline" size="sm" className="text-xs h-7" onClick={() => { setDicReponseId(dic.id); setMessageReponse(null); }}>
                        <MessageSquarePlus className="h-3 w-3 mr-1" />Répondre à cette DIC
                      </Button>
                    )
                  )}
                  {dic.statut !== 'EN_ATTENTE' && dic.reponduLe && (
                    <p className="text-xs text-muted-foreground">Réponse transmise le {formatDate(dic.reponduLe)} — le médecin conseil reprend l&apos;analyse (valider, exclure, ou nouvelle DIC).</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
