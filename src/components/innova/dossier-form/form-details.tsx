'use client';

/**
 * Présentateur de la section « Détails du dossier » du formulaire de création
 * (refactoring P2 — extrait du monolithe dossier-form.tsx) : type de soins
 * (options groupées par prestation), catégorie, montant réclamé et moyen de
 * paiement.
 */
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getPrestationSelectOptions } from '@/lib/prestations';
import Controle from './controle';
import { CATEGORIES, MOYENS } from './types';

interface FormDetailsProps {
  typeDossier: string;
  onTypeDossierChange: (valeur: string) => void;
  categorieDossier: string;
  onCategorieChange: (valeur: string) => void;
  montantReclame: string;
  onMontantChange: (valeur: string) => void;
  moyenPaiement: string;
  onMoyenPaiementChange: (valeur: string) => void;
  // Cartographie RD : nombre de pièces justificatives déclarées par l'assuré
  // (concordance contrôlée avec les pièces réellement enregistrées).
  nombrePiecesDeclare: string;
  onNombrePiecesChange: (valeur: string) => void;
  // Cartographie RD : référence principale de la demande (miroir du numéro
  // TP) — les pièces justificatives sont déposées sous ce numéro.
  numeroDemande: string;
  onNumeroDemandeChange: (valeur: string) => void;
  // Cartographie RD : « Date de demande » — date de dépôt de la demande de
  // remboursement (le même état sert de « Date de réception » au flux TP).
  dateReception: string;
  onDateReceptionChange: (valeur: string) => void;
}

export default function FormDetails({
  typeDossier, onTypeDossierChange,
  categorieDossier, onCategorieChange,
  montantReclame, onMontantChange,
  moyenPaiement, onMoyenPaiementChange,
  nombrePiecesDeclare, onNombrePiecesChange,
  numeroDemande, onNumeroDemandeChange,
  dateReception, onDateReceptionChange,
}: FormDetailsProps) {
  // Flux Règlement Prestataire : libellés métier « factures » — le montant
  // global EST la somme des factures individuelles saisies dans la section TP
  // (calcul automatique, champ en lecture seule).
  const estReglement = categorieDossier === 'REGLEMENT_PRESTATAIRE';
  const estRemboursement = categorieDossier === 'REMBOURSEMENT_ASSURE';
  // « Vérifier la validité de la date » : une date future est refusée
  // (garde serveur en doublon) — le sélecteur borne la saisie à aujourd'hui.
  const aujourdhui = new Date().toISOString().split('T')[0];
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold text-foreground">Détails du dossier</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          <Label>{estReglement ? 'Type de dossier *' : 'Type de soins *'}</Label>
          <select value={typeDossier} onChange={e => onTypeDossierChange(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors" required>
            <option value="">Sélectionner...</option>
            {getPrestationSelectOptions().map(group => (
              <optgroup key={group.group} label={group.group}>
                {group.options.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          {/* Cartographie : le choix du flux détermine le formulaire (TP =
              Règlement prestataire ; RD = Remboursement assuré). */}
          <Label>Flux de réception (TP ou RD)</Label>
          <select value={categorieDossier} onChange={e => onCategorieChange(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors">
            <option value="">Sélectionner...</option>
            {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label>{estReglement ? 'Montant global facture (Ar) *' : 'Montant réclamé (Ar) *'}</Label>
          {estReglement ? (
            <Input
              type="number"
              step="0.01"
              value={montantReclame}
              readOnly
              aria-readonly="true"
              title="Somme automatique des factures individuelles du numéro TP (section Réception TP)"
              placeholder="0.00"
              required
            />
          ) : (
            <Input type="number" step="0.01" value={montantReclame} onChange={e => onMontantChange(e.target.value)} placeholder="0.00" required />
          )}
          <Controle texte={estReglement
            ? 'Vérifier la cohérence du montant et son format.'
            : 'Vérifier la cohérence du montant avec les justificatifs.'} />
        </div>
        {/* Cartographie RD : référence principale de la demande — les pièces
            justificatives sont regroupées sous ce numéro (miroir du numéro
            TP du flux Règlement Prestataire). */}
        {estRemboursement && (
          <div className="space-y-1.5">
            <Label>Numéro de demande *</Label>
            <Input
              value={numeroDemande}
              onChange={e => onNumeroDemandeChange(e.target.value)}
              placeholder="Référence de la demande déposée par l'assuré"
              required
              aria-label="Numéro de demande déclaré par l'assuré"
              title="Référence principale du flux RD — les pièces justificatives sont regroupées sous ce numéro"
            />
            <Controle texte={'Vérifier l\u2019unicité du numéro.'} />
          </div>
        )}
        {/* Cartographie RD : « Date de demande — vérifier la validité de la
            date » (spécification RD, 1er champ) — le même état sert de
            « Date de réception » au flux TP (section Réception TP). */}
        {estRemboursement && (
          <div className="space-y-1.5">
            <Label>Date de demande *</Label>
            <Input
              type="date"
              value={dateReception}
              max={aujourdhui}
              onChange={e => onDateReceptionChange(e.target.value)}
              required
              aria-label="Date de dépôt de la demande de remboursement"
              title="Date à laquelle l'assuré a déposé sa demande de remboursement — ne peut pas être dans le futur"
            />
            <Controle texte="Vérifier la validité de la date." />
          </div>
        )}
        {/* Cartographie RD : « Nombre pièce — concordance avec les pièces
            enregistrées » (écart signalé dans le détail du dossier). */}
        {estRemboursement && (
          <div className="space-y-1.5">
            <Label>Nombre de pièces</Label>
            <Input
              type="number"
              min="0"
              step="1"
              value={nombrePiecesDeclare}
              onChange={e => onNombrePiecesChange(e.target.value)}
              placeholder="0"
              aria-label="Nombre de pièces justificatives déclarées"
              title="Nombre de pièces déclarées par l'assuré — vérifier la concordance avec les pièces enregistrées"
            />
            <Controle texte="Vérifier la concordance avec les pièces enregistrées." />
          </div>
        )}
        <div className="space-y-1.5">
          <Label>Moyen de paiement</Label>
          <select value={moyenPaiement} onChange={e => onMoyenPaiementChange(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors">
            <option value="">Sélectionner...</option>
            {MOYENS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}
