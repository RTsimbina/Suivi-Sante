'use client';

/**
 * Dialogs de décision du circuit (workflow REÇU 2026-12) — guidés par le
 * serveur : le rejet et les retours exigent un commentaire (≥ 10 caractères,
 * garde backend identique), le retour exige un destinataire NOMMé (annuaire
 * des comptes actifs du service cible). Toute erreur serveur est affichée
 * telle quelle (messages explicites — §8 du cahier).
 */

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Ban, Undo2, Stethoscope } from 'lucide-react';

interface UtilisateurAnnuaire { id: string; nom: string; email: string; role: string }

/** Dialogue REJET — commentaire justificatif obligatoire. */
export function DialogRejet({
  ouvert, onClose, onConfirm,
}: {
  ouvert: boolean;
  onClose: () => void;
  onConfirm: (motif: string) => void;
}) {
  const [motif, setMotif] = useState('');
  const valide = motif.trim().length >= 10;

  useEffect(() => { if (ouvert) setMotif(''); }, [ouvert]);

  return (
    <Dialog open={ouvert} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Ban className="h-4 w-4 text-red-600" />
            Rejet définitif du dossier
          </DialogTitle>
          <DialogDescription>
            Le dossier sera clôturé : plus aucune poursuite du circuit ne sera possible.
            L&apos;historique complet est conservé. Un commentaire justifiant le rejet est
            obligatoire (10 caractères minimum).
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={motif}
          onChange={(e) => setMotif(e.target.value)}
          placeholder="Motif du rejet (ex : pièces incomplètes, prestation non couverte…)"
          rows={4}
          aria-label="Motif du rejet"
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={!valide}
            onClick={() => onConfirm(motif.trim())}
          >
            Rejeter définitivement
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Dialogue RETOUR — destinataire nommé (annuaire) + motif obligatoire. */
export function DialogRetour({
  ouvert, cible, onClose, onConfirm,
}: {
  ouvert: boolean;
  /** 'RETOURNE_GESTIONNAIRE' (annuaire TECHNIQUE) | 'RETOURNE_DIRECTEUR_MEDICAL' (annuaire SANTE). */
  cible: 'RETOURNE_GESTIONNAIRE' | 'RETOURNE_DIRECTEUR_MEDICAL';
  onClose: () => void;
  onConfirm: (destinataireId: string, motif: string) => void;
}) {
  const [destinataireId, setDestinataireId] = useState('');
  const [motif, setMotif] = useState('');
  const [utilisateurs, setUtilisateurs] = useState<UtilisateurAnnuaire[]>([]);
  const [chargement, setChargement] = useState(false);
  const valide = !!destinataireId && motif.trim().length >= 10;

  useEffect(() => {
    if (!ouvert) return;
    setDestinataireId('');
    setMotif('');
    setChargement(true);
    fetch(`/api/annuaire?role=${cible === 'RETOURNE_GESTIONNAIRE' ? 'TECHNIQUE' : 'SANTE'}`)
      .then((r) => (r.ok ? r.json() : { utilisateurs: [] }))
      .then((d) => setUtilisateurs(Array.isArray(d.utilisateurs) ? d.utilisateurs : []))
      .catch(() => toast.error('Annuaire indisponible', { description: 'Impossible de charger les destinataires.' }))
      .finally(() => setChargement(false));
  }, [ouvert, cible]);

  const estGestionnaire = cible === 'RETOURNE_GESTIONNAIRE';

  return (
    <Dialog open={ouvert} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Undo2 className="h-4 w-4 text-violet-600" />
            Retour {estGestionnaire ? 'au gestionnaire de portefeuille' : 'au directeur médical'}
          </DialogTitle>
          <DialogDescription>
            {estGestionnaire
              ? 'Le dossier revient au gestionnaire de portefeuille nommé (service Technique) pour correction ou informations complémentaires.'
              : 'Le dossier revient au directeur médical nommé (service Contrôle médical) pour avis ou décision complémentaire.'}{' '}
            Commentaire et destinataire sont obligatoires ; une notification lui est envoyée.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Select value={destinataireId} onValueChange={setDestinataireId} disabled={chargement}>
            <SelectTrigger className="h-9 text-xs" aria-label="Destinataire du retour">
              <SelectValue placeholder={chargement ? 'Chargement…' : 'Destinataire du retour'} />
            </SelectTrigger>
            <SelectContent>
              {utilisateurs.map((u) => (
                <SelectItem key={u.id} value={u.id} className="text-xs">
                  {u.nom} — {u.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Textarea
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            placeholder="Corrections attendues / informations complémentaires (10 caractères minimum)"
            rows={4}
            aria-label="Motif du retour"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button
            size="sm"
            disabled={!valide}
            onClick={() => onConfirm(destinataireId, motif.trim())}
          >
            Retourner le dossier
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Valeur sentinelle : transmission à TOUTE l'équipe médicale (sans affectation nominative). */
const SERVICE_SANTE = '__service__';

/**
 * Dialogue AFFECTATION MÉDECIN-CONSEIL (refonte espaces de travail) — ouvert à
 * la transmission d'un dossier RECU vers l'analyse : l'accueil nomme le
 * médecin-conseil responsable du dossier (notification nominative) ou le
 * transmet à toute l'équipe (file du service, comportement historique des
 * dossiers non affectés). Gardes serveur identiques (rôle + transition).
 */
export function DialogAffectationSante({
  ouvert, onClose, onConfirm,
}: {
  ouvert: boolean;
  onClose: () => void;
  onConfirm: (santeAssigneeId: string | null) => void;
}) {
  const [medecinId, setMedecinId] = useState<string>(SERVICE_SANTE);
  const [utilisateurs, setUtilisateurs] = useState<UtilisateurAnnuaire[]>([]);
  const [chargement, setChargement] = useState(false);

  useEffect(() => {
    if (!ouvert) return;
    setMedecinId(SERVICE_SANTE);
    setChargement(true);
    fetch('/api/annuaire?role=SANTE')
      .then((r) => (r.ok ? r.json() : { utilisateurs: [] }))
      .then((d) => setUtilisateurs(Array.isArray(d.utilisateurs) ? d.utilisateurs : []))
      .catch(() => toast.error('Annuaire indisponible', { description: 'Impossible de charger les médecins-conseils.' }))
      .finally(() => setChargement(false));
  }, [ouvert]);

  return (
    <Dialog open={ouvert} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Stethoscope className="h-4 w-4 text-sky-600" />
            Transmettre à l&apos;analyse médicale
          </DialogTitle>
          <DialogDescription>
            Nommez le médecin-conseil responsable du dossier : il seul le verra
            dans son espace de travail et recevra une notification d&apos;affectation.
            Sans affectation nominative, le dossier rejoint la file de toute
            l&apos;équipe médicale.
          </DialogDescription>
        </DialogHeader>
        <Select value={medecinId} onValueChange={setMedecinId} disabled={chargement}>
          <SelectTrigger className="h-9 text-xs" aria-label="Médecin-conseil affecté">
            <SelectValue placeholder={chargement ? 'Chargement…' : 'Médecin-conseil'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SERVICE_SANTE} className="text-xs">
              Toute l&apos;équipe médicale (sans affectation nominative)
            </SelectItem>
            {utilisateurs.map((u) => (
              <SelectItem key={u.id} value={u.id} className="text-xs">
                {u.nom} — {u.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Annuler</Button>
          <Button
            size="sm"
            onClick={() => onConfirm(medecinId === SERVICE_SANTE ? null : medecinId)}
          >
            Transmettre le dossier
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
