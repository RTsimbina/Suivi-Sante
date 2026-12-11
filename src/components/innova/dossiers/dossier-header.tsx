'use client';

/**
 * Présentateur de l'en-tête du détail dossier (refactoring P2 — extrait du
 * monolithe dossier-detail.tsx) : titre, métadonnées société/date/statut,
 * sélection du statut et barre d'onglets avec compteurs.
 * Workflow REÇU 2026-12 : les décisions sensibles (REJET, RETOUR au
 * gestionnaire de portefeuille / au directeur médical) ouvrent des dialogs
 * GUIDÉS — commentaire obligatoire, destinataire nommé — alignés sur les
 * gardes serveur du PATCH (aucun rejet sans motif, aucun retour sans
 * destinataire), et toute transition simple s'applique directement.
 */
import { useState } from 'react';
import {
  Dialog, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  FileText, Building2, Calendar, Clock, MessageSquare, Paperclip, Brain, Timer, AlertTriangle, HelpCircle,
} from 'lucide-react';
import { formatDate, statutLabel, statutColor } from '../format';
import { cn } from '@/lib/utils';
import { DOSSIER_STATUT_VALEURS, DOSSIER_TRANSITIONS } from '@/lib/statuts';
import { categorieDossierUi } from './categorie-dossier';
import { DialogAffectationSante, DialogRejet, DialogRetour } from './dialogs-decision';
import type { DossierDetail } from './types';
import CircuitDossier from './circuit-dossier';

export type OngletDossier = 'info' | 'dic' | 'ia' | 'historique' | 'commentaires' | 'justificatifs' | 'traitement';

interface DossierHeaderProps {
  dossier: DossierDetail;
  nbAlertesIa: number;
  ongletActif: OngletDossier;
  onOngletChange: (onglet: OngletDossier) => void;
  onStatutChange: (
    statut: string,
    extras?: { motifRejet?: string; retourDestinataireId?: string; retourMotif?: string; santeAssigneeId?: string | null },
  ) => void;
}

const STATUTS = DOSSIER_STATUT_VALEURS;

export default function DossierHeader({
  dossier,
  nbAlertesIa,
  ongletActif,
  onOngletChange,
  onStatutChange,
}: DossierHeaderProps) {
  // Cartographie §5 : l'UI ne propose que le statut courant et les
  // transitions autorisées par la matrice du circuit cible — le serveur
  // (PATCH /api/dossiers/[id]) refuse de toute façon les autres.
  const statutsProposes = [dossier.statut, ...(DOSSIER_TRANSITIONS[dossier.statut] || [])];

  // Workflow REÇU 2026-12 : dialog ouvert pour la décision en cours
  // (rejet / retour) — null = aucune dialog, transitions simples directes.
  const [decisionOuverte, setDecisionOuverte] = useState<
    'REJETE' | 'RETOURNE_GESTIONNAIRE' | 'RETOURNE_DIRECTEUR_MEDICAL' | 'EN_ANALYSE' | null
  >(null);

  const onglets: { key: OngletDossier; label: string; icon: typeof FileText }[] = [
    { key: 'info', label: 'Informations', icon: FileText },
    { key: 'dic', label: 'DIC', icon: HelpCircle },
    { key: 'ia', label: `IA (${nbAlertesIa})`, icon: Brain },
    { key: 'historique', label: `Historique (${dossier.historiqueParsed?.length || 0})`, icon: Clock },
    { key: 'commentaires', label: `Commentaires (${dossier.commentaires?.length || 0})`, icon: MessageSquare },
    { key: 'justificatifs', label: `Pièces (${dossier.justificatifs?.length || 0})`, icon: Paperclip },
    { key: 'traitement', label: 'Traitement', icon: Timer },
  ];

  return (
    <div className="px-6 pt-6 pb-4 border-b shrink-0">
      <DialogHeader>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <DialogTitle className="text-lg">
              <span className="font-mono text-brand-600">{dossier.numeroDossier}</span>
              <span className="mx-2 text-muted-foreground">—</span>
              {dossier.beneficiaire}
            </DialogTitle>
            <DialogDescription className="mt-1 flex items-center gap-3 flex-wrap">
              <span className="flex items-center gap-1 text-xs">
                <Building2 className="h-3 w-3" />
                {dossier.societe?.nom}
              </span>
              <span className="flex items-center gap-1 text-xs">
                <Calendar className="h-3 w-3" />
                {formatDate(dossier.dateReception)}
              </span>
              <Badge variant="outline" className={cn('text-xs', statutColor(dossier.statut))}>
                {statutLabel(dossier.statut)}
              </Badge>
              {/* Cartographie : TP = MCI Care règle le prestataire, RD = l'assuré
                  est remboursé — distinction décisive pour le circuit de paiement. */}
              {categorieDossierUi(dossier.categorieDossier) && (
                <Badge
                  variant="outline"
                  className={cn('text-xs', categorieDossierUi(dossier.categorieDossier)?.badge)}
                  title={categorieDossierUi(dossier.categorieDossier)?.title}
                >
                  {categorieDossierUi(dossier.categorieDossier)?.label}
                  {' '}({categorieDossierUi(dossier.categorieDossier)?.code})
                </Badge>
              )}
              {/* Circuit cible §3 : la priorité est visible dans le détail —
                  URGENT est une priorité transversale TP/RD, pas un type. */}
              {dossier.priorite === 'URGENTE' && (
                <Badge variant="outline" className="bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 text-xs">
                  <AlertTriangle className="h-3 w-3 mr-1" />Urgente
                </Badge>
              )}
            </DialogDescription>
          </div>
          <Select
            value={dossier.statut}
            onValueChange={(v) => {
              if (v === dossier.statut) return;
              // Décisions guidées : rejet (commentaire obligatoire) et
              // retours (destinataire nommé + commentaire) passent par les
              // dialogs — le serveur applique les mêmes gardes.
              if (v === 'REJETE' || v === 'RETOURNE_GESTIONNAIRE' || v === 'RETOURNE_DIRECTEUR_MEDICAL') {
                setDecisionOuverte(v);
              } else if (v === 'EN_ANALYSE' && dossier.statut === 'RECU') {
                // Transmission au contrôle médical : l'accueil NOMME le
                // médecin-conseil (ou transmet à toute l'équipe) — le serveur
                // applique les mêmes gardes (rôle + transition + compte actif).
                setDecisionOuverte('EN_ANALYSE');
              } else {
                onStatutChange(v);
              }
            }}
          >
            <SelectTrigger className="h-9 w-40 text-xs" aria-label="Changer le statut du dossier">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {statutsProposes
                .filter((s) => STATUTS.includes(s))
                .map((s) => (
                  <SelectItem key={s} value={s} className="text-xs">
                    {statutLabel(s)}
                    {s === dossier.statut ? ' (actuel)' : ''}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      </DialogHeader>

      {/* Dialogs de décision guidés (workflow REÇU 2026-12) */}
      <DialogRejet
        ouvert={decisionOuverte === 'REJETE'}
        onClose={() => setDecisionOuverte(null)}
        onConfirm={(motif) => {
          setDecisionOuverte(null);
          onStatutChange('REJETE', { motifRejet: motif });
        }}
      />
      <DialogAffectationSante
        ouvert={decisionOuverte === 'EN_ANALYSE' && dossier.statut === 'RECU'}
        onClose={() => setDecisionOuverte(null)}
        onConfirm={(santeAssigneeId) => {
          setDecisionOuverte(null);
          onStatutChange('EN_ANALYSE', { santeAssigneeId });
        }}
      />
      <DialogRetour
        ouvert={decisionOuverte === 'RETOURNE_GESTIONNAIRE' || decisionOuverte === 'RETOURNE_DIRECTEUR_MEDICAL'}
        cible={decisionOuverte === 'RETOURNE_DIRECTEUR_MEDICAL' ? 'RETOURNE_DIRECTEUR_MEDICAL' : 'RETOURNE_GESTIONNAIRE'}
        onClose={() => setDecisionOuverte(null)}
        onConfirm={(destinataireId, motif) => {
          const cible = decisionOuverte;
          setDecisionOuverte(null);
          if (cible && cible !== 'REJETE') {
            onStatutChange(cible, { retourDestinataireId: destinataireId, retourMotif: motif });
          }
        }}
      />

      {/* Circuit cible : où en est le dossier (cartographie §1 / §5) —
          pastille ambre tant qu'une demande d'informations complémentaires (DIC) attend */}
      <CircuitDossier statut={dossier.statut} dicEnAttente={dossier.dicEnAttente} />

      {/* Onglets */}
      <div className="flex gap-1 mt-4 border-b -mb-px">
        {onglets.map((onglet) => {
          const Icon = onglet.icon;
          return (
            <button
              key={onglet.key}
              type="button"
              onClick={() => onOngletChange(onglet.key)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors',
                ongletActif === onglet.key
                  ? 'border-brand-600 text-brand-700 dark:text-brand-300'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {onglet.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
