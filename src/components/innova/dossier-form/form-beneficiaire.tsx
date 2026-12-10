'use client';

/**
 * Présentateur de la section « Informations du bénéficiaire » du formulaire
 * de création de dossier (refactoring P2 — extrait du monolithe
 * dossier-form.tsx) : bénéficiaire, assuré (préremplit N° SS et société via
 * le hook), entreprise cliente, date des soins, prestataire médical.
 */
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import Controle from './controle';
import type { Societe, AssureOption, PrestataireOption } from './types';

interface FormBeneficiaireProps {
  beneficiaire: string;
  onBeneficiaireChange: (valeur: string) => void;
  assure: string;
  onAssureChange: (valeur: string) => void;
  assuresList: AssureOption[];
  societeId: string;
  nSS: string;
  onNSSChange: (valeur: string) => void;
  onSocieteChange: (valeur: string) => void;
  dateSoins: string;
  onDateSoinsChange: (valeur: string) => void;
  prestataire: string;
  onPrestataireChange: (valeur: string) => void;
  prestatairesList: PrestataireOption[];
  societes: Societe[];
  categorieDossier?: string;
}

export default function FormBeneficiaire({
  beneficiaire, onBeneficiaireChange,
  assure, onAssureChange, assuresList, societeId,
  nSS, onNSSChange,
  onSocieteChange,
  dateSoins, onDateSoinsChange,
  prestataire, onPrestataireChange, prestatairesList,
  societes,
  categorieDossier,
}: FormBeneficiaireProps) {
  // Flux Règlement Prestataire : le prestataire est l'émetteur de la facture.
  const estReglement = categorieDossier === 'REGLEMENT_PRESTATAIRE';
  const estRemboursement = categorieDossier === 'REMBOURSEMENT_ASSURE';
  // Cartographie RD : matricule du patient sélectionné (assuré principal ou
  // bénéficiaire rattaché) — dérivé de la sélection, jamais saisi à la main.
  const matriculePatient = assuresList.find(a => a.id === assure)?.matricule ?? '';
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold text-foreground">Informations du bénéficiaire</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          {/* Cartographie TP : le bénéficiaire du règlement EST le prestataire —
              dérivé de la sélection du référentiel (jamais recopié à la main).
              RD : le bénéficiaire des soins (patient) reste saisi librement. */}
          <Label>{estReglement ? 'Bénéficiaire du paiement (prestataire) *' : 'Bénéficiaire *'}</Label>
          <Input
            value={beneficiaire}
            onChange={e => onBeneficiaireChange(e.target.value)}
            placeholder="Nom complet"
            required
            readOnly={estReglement}
            aria-readonly={estReglement ? true : undefined}
            title={estReglement
              ? "Dérivé automatiquement du prestataire sélectionné — c'est lui le bénéficiaire du règlement"
              : undefined}
          />
        </div>
        <div className="space-y-1.5">
          {/* Cartographie RD : « Identification assuré — vérifier son
              existence et son affiliation » (spécification RD). */}
          <Label>{estRemboursement ? 'Identification assuré' : 'Assuré'}</Label>
          <select value={assure} onChange={e => onAssureChange(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors">
            <option value="">Sélectionner...</option>
            {assuresList.filter(a => !societeId || a.societeId === societeId).map(a => (
              <option key={a.id} value={a.id}>{a.prenom ? `${a.prenom} ${a.nom}` : a.nom}{a.matricule ? ` [${a.matricule}]` : ''}{a.nSS ? ` (${a.nSS})` : ''}</option>
            ))}
          </select>
          <Controle texte="Vérifier son existence et son affiliation." />
          {/* Cartographie RD : identification secondaire — le matricule patient
              est dérivé de l'assuré sélectionné (assuré principal ou
              bénéficiaire rattaché), pas de saisie libre ; droits vérifiés
              côté serveur (assuré actif, rattaché au souscripteur). */}
          {matriculePatient && (
            <p className="text-xs text-muted-foreground">
              Matricule patient : <span className="font-medium text-foreground">{matriculePatient}</span> — assuré principal ou bénéficiaire rattaché ; contrôle : rattachement à l&apos;assuré et droits actifs vérifiés
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label>N° Sécurité Sociale</Label>
          <Input value={nSS} onChange={e => onNSSChange(e.target.value)} placeholder="SS-XXXXXX" />
        </div>
        <div className="space-y-1.5">
          {/* Cartographie : libellé du souscripteur selon le flux — TP :
              « Nom Société » (entreprise cliente du tiers payant) ; RD :
              « Souscripteur » (entreprise ou personne ayant souscrit le
              contrat, rattachement vérifié par l'affiliation du patient). */}
          <Label>
            {estReglement
              ? 'Nom Société *'
              : estRemboursement
                ? 'Souscripteur *'
                : 'Entreprise cliente *'}
          </Label>
          <select value={societeId} onChange={e => onSocieteChange(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors" required>
            <option value="">Sélectionner...</option>
            {societes.map(s => <option key={s.id} value={s.id}>{s.nom}</option>)}
          </select>
          <Controle texte={estRemboursement
            ? 'Vérifier le rattachement au contrat concerné.'
            : 'Vérifier la cohérence du rattachement.'} />
        </div>
        <div className="space-y-1.5">
          <Label>Date des soins</Label>
          <Input type="date" value={dateSoins} onChange={e => onDateSoinsChange(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          {/* Cartographie TP : « Nom prestataire — vérifier que le prestataire
              existe dans le référentiel » (spécification TP). */}
          <Label>{estReglement ? 'Nom prestataire *' : 'Prestataire médical'}</Label>
          <select
            value={prestataire}
            onChange={e => onPrestataireChange(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors"
            title="Clinique, pharmacie, laboratoire… — vérifié dans le référentiel des prestataires"
          >
            <option value="">Sélectionner...</option>
            {prestatairesList.filter(p => p.actif !== false).map(p => (
              <option key={p.id} value={p.id}>{p.nom} ({p.type})</option>
            ))}
          </select>
          <Controle texte="Vérifier que le prestataire existe dans le référentiel." />
        </div>
      </div>
    </div>
  );
}
