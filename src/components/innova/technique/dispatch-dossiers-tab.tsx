'use client';

/**
 * DispatchDossiersTab — workflow REÇU 2026-12, Étape 4 : le service TECHNIQUE
 * (responsable ou collaborateur) dispose ici de sa FILE DE TRAVAIL :
 *   1. « À assigner » : dossiers VALIDÉS sans collaborateur — le responsable
 *      assigne individuellement chaque dossier à un collaborateur du service ;
 *   2. « Mes dossiers assignés » : le fil ?techniqueAssigneeId=moi est résolu
 *      côté serveur depuis le JWT ;
 *   3. « Retours en cours » : dossiers retournés au gestionnaire de
 *      portefeuille / au directeur médical, à traiter puis re-transmettre.
 * Décisions guidées : transmission à la COMPTABILITÉ (assistant administratif
 * notifié), retour avec destinataire + motif obligatoires (DialogRetour),
 * rejet définitif avec commentaire obligatoire (DialogRejet). Les gardes
 * réelles sont côté serveur (PATCH /api/dossiers/[id]) — l'UI reflète le
 * circuit, elle ne l'implémente pas.
 */

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Inbox, UserCheck, Undo2, ArrowRightCircle, RefreshCw, Ban,
} from 'lucide-react';
import { formatMontant, formatDate } from '../format';
import { DialogRejet, DialogRetour } from '../dossiers/dialogs-decision';
import { statutLabel } from '../format';

interface DossierListe {
  id: string;
  numeroDossier: string;
  beneficiaire: string;
  typeDossier: string;
  dateReception: string;
  statut: string;
  montantReclame: string | number;
  montantEligible?: string | number | null;
  societe?: { nom?: string } | null;
}

interface UtilisateurAnnuaire { id: string; nom: string; email: string; role: string }

interface FileState { dossiers: DossierListe[]; loading: boolean }

export default function DispatchDossiersTab() {
  const [aAssigner, setAAssigner] = useState<FileState>({ dossiers: [], loading: true });
  const [assignes, setAssignes] = useState<FileState>({ dossiers: [], loading: true });
  const [retours, setRetours] = useState<FileState>({ dossiers: [], loading: true });
  const [collaborateurs, setCollaborateurs] = useState<UtilisateurAnnuaire[]>([]);

  // Dialogs guidés (rejet / retour) — dossier concerné + cible de retour.
  const [dossierRejet, setDossierRejet] = useState<DossierListe | null>(null);
  const [dossierRetour, setDossierRetour] = useState<DossierListe | null>(null);
  const [retourCible, setRetourCible] = useState<'RETOURNE_GESTIONNAIRE' | 'RETOURNE_DIRECTEUR_MEDICAL'>('RETOURNE_GESTIONNAIRE');
  const [dialogAssignation, setDialogAssignation] = useState<DossierListe | null>(null);
  const [assignationChoisie, setAssignationChoisie] = useState('');

  const chargerFichier = useCallback(async (url: string, set: (s: FileState) => void) => {
    set({ dossiers: [], loading: true });
    try {
      const r = await fetch(url, { cache: 'no-store' });
      const d = await r.json();
      set({ dossiers: Array.isArray(d.dossiers) ? d.dossiers : [], loading: false });
    } catch {
      set({ dossiers: [], loading: false });
    }
  }, []);

  const toutCharger = useCallback(() => {
    chargerFichier('/api/dossiers?statut=VALIDE&aAssigner=1&limit=50', setAAssigner);
    chargerFichier('/api/dossiers?statut=VALIDE&techniqueAssigneeId=moi&limit=50', setAssignes);
    chargerFichier('/api/dossiers?statut=RETOURNE_GESTIONNAIRE,RETOURNE_DIRECTEUR_MEDICAL&limit=50', setRetours);
    fetch('/api/annuaire?role=TECHNIQUE')
      .then((r) => (r.ok ? r.json() : { utilisateurs: [] }))
      .then((d) => setCollaborateurs(Array.isArray(d.utilisateurs) ? d.utilisateurs : []))
      .catch(() => setCollaborateurs([]));
  }, [chargerFichier]);

  useEffect(() => { toutCharger(); }, [toutCharger]);

  const patch = useCallback(async (id: string, body: Record<string, unknown>, succes: string) => {
    const res = await fetch(`/api/dossiers/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      toast.success(succes);
      toutCharger();
    } else {
      const d = await res.json().catch(() => ({ erreur: undefined }));
      toast.error('Action refusée', { description: d?.erreur || `Erreur ${res.status}` });
    }
  }, [toutCharger]);

  const assigner = async () => {
    if (!dialogAssignation || !assignationChoisie) return;
    await patch(dialogAssignation.id, { techniqueAssigneeId: assignationChoisie }, 'Dossier assigné au collaborateur');
    setDialogAssignation(null);
    setAssignationChoisie('');
  };

  const carteDossier = (d: DossierListe, actions: React.ReactNode) => (
    <Card key={d.id} className="border-border">
      <CardContent className="p-3 flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm font-semibold text-brand-700 dark:text-brand-300">{d.numeroDossier}</span>
            <Badge variant="outline" className="text-[10px]">{statutLabel(d.statut)}</Badge>
            <span className="text-xs text-muted-foreground">{d.societe?.nom}</span>
          </div>
          <p className="text-sm mt-0.5">{d.beneficiaire} — {d.typeDossier}</p>
          <p className="text-xs text-muted-foreground">
            Reçu le {formatDate(d.dateReception)} · Demandé : {formatMontant(Number(d.montantReclame))} Ar
            {d.montantEligible != null ? ` · Éligible : ${formatMontant(Number(d.montantEligible))} Ar` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">{actions}</div>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">Workflow des dossiers — service Technique</h3>
          <p className="text-xs text-muted-foreground">
            Étape 4 du circuit : assignation aux collaborateurs, transmission à la comptabilité, retours et rejet.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={toutCharger}>
          <RefreshCw className="h-3.5 w-3.5 mr-1" /> Actualiser
        </Button>
      </div>

      {/* ─── File : à assigner ─── */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Inbox className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <h4 className="text-sm font-medium">À assigner ({aAssigner.dossiers.length})</h4>
          <span className="text-xs text-muted-foreground">— dossiers validés en attente d&apos;un collaborateur</span>
        </div>
        {aAssigner.loading ? (
          <Skeleton className="h-16 w-full" />
        ) : aAssigner.dossiers.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">Aucun dossier en attente d&apos;assignation.</p>
        ) : (
          <div className="space-y-2">
            {aAssigner.dossiers.map((d) => carteDossier(d, (
              <>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setDialogAssignation(d); setAssignationChoisie(''); }}>
                  <UserCheck className="h-3.5 w-3.5 mr-1" /> Assigner
                </Button>
                <Button size="sm" className="h-8 text-xs" onClick={() => patch(d.id, { statut: 'EN_COMPTABILITE' }, 'Dossier transmis à la comptabilité')}>
                  <ArrowRightCircle className="h-3.5 w-3.5 mr-1" /> Comptabilité
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setDossierRetour(d); setRetourCible('RETOURNE_GESTIONNAIRE'); }}>
                  <Undo2 className="h-3.5 w-3.5 mr-1" /> Retour GP
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setDossierRetour(d); setRetourCible('RETOURNE_DIRECTEUR_MEDICAL'); }}>
                  <Undo2 className="h-3.5 w-3.5 mr-1" /> Retour DM
                </Button>
                <Button size="sm" variant="destructive" className="h-8 text-xs" onClick={() => setDossierRejet(d)}>
                  <Ban className="h-3.5 w-3.5 mr-1" /> Rejeter
                </Button>
              </>
            )))}
          </div>
        )}
      </section>

      {/* ─── File : mes dossiers assignés ─── */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          <h4 className="text-sm font-medium">Mes dossiers assignés ({assignes.dossiers.length})</h4>
          <span className="text-xs text-muted-foreground">— résolu côté serveur depuis votre compte</span>
        </div>
        {assignes.loading ? (
          <Skeleton className="h-16 w-full" />
        ) : assignes.dossiers.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">Aucun dossier ne vous est assigné.</p>
        ) : (
          <div className="space-y-2">
            {assignes.dossiers.map((d) => carteDossier(d, (
              <>
                <Button size="sm" className="h-8 text-xs" onClick={() => patch(d.id, { statut: 'EN_COMPTABILITE' }, 'Dossier transmis à la comptabilité')}>
                  <ArrowRightCircle className="h-3.5 w-3.5 mr-1" /> Comptabilité
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setDossierRetour(d); setRetourCible('RETOURNE_GESTIONNAIRE'); }}>
                  <Undo2 className="h-3.5 w-3.5 mr-1" /> Retour GP
                </Button>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => { setDossierRetour(d); setRetourCible('RETOURNE_DIRECTEUR_MEDICAL'); }}>
                  <Undo2 className="h-3.5 w-3.5 mr-1" /> Retour DM
                </Button>
                <Button size="sm" variant="destructive" className="h-8 text-xs" onClick={() => setDossierRejet(d)}>
                  <Ban className="h-3.5 w-3.5 mr-1" /> Rejeter
                </Button>
              </>
            )))}
          </div>
        )}
      </section>

      {/* ─── File : retours à traiter ─── */}
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Undo2 className="h-4 w-4 text-violet-600" />
          <h4 className="text-sm font-medium">Retours en cours ({retours.dossiers.length})</h4>
          <span className="text-xs text-muted-foreground">— dossiers retournés, à traiter puis re-transmettre</span>
        </div>
        {retours.loading ? (
          <Skeleton className="h-16 w-full" />
        ) : retours.dossiers.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">Aucun dossier en retour.</p>
        ) : (
          <div className="space-y-2">
            {retours.dossiers.map((d) => carteDossier(d, (
              <Button size="sm" className="h-8 text-xs" onClick={() => patch(d.id, { statut: 'VALIDE' }, 'Dossier re-transmis au circuit')}>
                <ArrowRightCircle className="h-3.5 w-3.5 mr-1" /> Re-transmettre (VALIDE)
              </Button>
            )))}
          </div>
        )}
      </section>

      {/* ─── Dialogs guidés ─── */}
      <Dialog open={!!dialogAssignation} onOpenChange={(o) => !o && setDialogAssignation(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">Assigner à un collaborateur technique</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Dossier <span className="font-mono">{dialogAssignation?.numeroDossier}</span> — le collaborateur recevra une notification et retrouvera le dossier dans sa file « Mes dossiers assignés ».
          </p>
          <Select value={assignationChoisie} onValueChange={setAssignationChoisie}>
            <SelectTrigger className="h-9 text-xs" aria-label="Collaborateur technique">
              <SelectValue placeholder="Choisir un collaborateur…" />
            </SelectTrigger>
            <SelectContent>
              {collaborateurs.map((c) => (
                <SelectItem key={c.id} value={c.id} className="text-xs">{c.nom} — {c.email}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setDialogAssignation(null)}>Annuler</Button>
            <Button size="sm" disabled={!assignationChoisie} onClick={assigner}>Assigner</Button>
          </div>
        </DialogContent>
      </Dialog>

      <DialogRejet
        ouvert={!!dossierRejet}
        onClose={() => setDossierRejet(null)}
        onConfirm={(motif) => {
          const d = dossierRejet;
          setDossierRejet(null);
          if (d) patch(d.id, { statut: 'REJETE', motifRejet: motif }, 'Dossier rejeté définitivement');
        }}
      />
      <DialogRetour
        ouvert={!!dossierRetour}
        cible={retourCible}
        onClose={() => setDossierRetour(null)}
        onConfirm={(destinataireId, motif) => {
          const d = dossierRetour;
          setDossierRetour(null);
          if (d) patch(d.id, { statut: retourCible, retourDestinataireId: destinataireId, retourMotif: motif }, 'Dossier retourné — destinataire notifié');
        }}
      />
    </div>
  );
}
