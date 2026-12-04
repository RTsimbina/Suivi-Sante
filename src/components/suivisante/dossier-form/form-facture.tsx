'use client';

/**
 * Présentateur de la section « Facture prestataire » du formulaire de
 * création (flux 2 — Règlement Prestataire uniquement) : numéro TP,
 * numéro de facture, nombre de factures et date de réception.
 * La date de réception est préremplie à aujourd'hui par le hook mais reste
 * saisissable — c'est elle qui alimente Dossier.dateReception (référence des
 * fenêtres de consommation et de la période de responsabilité ACCUEIL).
 */
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface FormFactureProps {
  numeroTP: string;
  onNumeroTPChange: (valeur: string) => void;
  numeroFacture: string;
  onNumeroFactureChange: (valeur: string) => void;
  nombreFactures: string;
  onNombreFacturesChange: (valeur: string) => void;
  dateReception: string;
  onDateReceptionChange: (valeur: string) => void;
}

export default function FormFacture({
  numeroTP, onNumeroTPChange,
  numeroFacture, onNumeroFactureChange,
  nombreFactures, onNombreFacturesChange,
  dateReception, onDateReceptionChange,
}: FormFactureProps) {
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold text-foreground">Facture prestataire</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          <Label>Numéro TP</Label>
          <Input value={numeroTP} onChange={e => onNumeroTPChange(e.target.value)} placeholder="Numéro tiers payant" />
        </div>
        <div className="space-y-1.5">
          <Label>Numéro de facture</Label>
          <Input value={numeroFacture} onChange={e => onNumeroFactureChange(e.target.value)} placeholder="Référence de la facture" />
        </div>
        <div className="space-y-1.5">
          <Label>Nombre de factures</Label>
          <Input type="number" min="1" step="1" value={nombreFactures} onChange={e => onNombreFacturesChange(e.target.value)} placeholder="1" />
        </div>
        <div className="space-y-1.5">
          <Label>Date de réception *</Label>
          <Input type="date" value={dateReception} onChange={e => onDateReceptionChange(e.target.value)} required />
        </div>
      </div>
    </div>
  );
}
