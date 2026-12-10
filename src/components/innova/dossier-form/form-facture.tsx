'use client';

/**
 * Présentateur de la section TP du formulaire de réception (cartographie :
 * « Formulaire de réception – TP (Tiers payant / Règlement prestataire) ») —
 * règlement DIRECT du prestataire.
 *
 * Structure de gestion (règle métier) : un même numéro TP peut regrouper
 * PLUSIEURS factures individuelles — le numéro TP représente le dossier
 * (regroupement), chaque facture conserve sa propre identification et son
 * propre montant. Le montant global du dossier est la SOMME des factures
 * (calculée automatiquement et contrôlée par le serveur).
 */
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Plus, Trash2 } from 'lucide-react';
import { formatAr } from './types';
import Controle from './controle';

export interface LigneFacture {
  numeroFacture: string;
  montant: string;
}

interface FormFactureProps {
  numeroTP: string;
  onNumeroTPChange: (valeur: string) => void;
  dateReception: string;
  onDateReceptionChange: (valeur: string) => void;
  factures: LigneFacture[];
  onAjouterFacture: () => void;
  onSupprimerFacture: (index: number) => void;
  onMajFacture: (index: number, champ: 'numeroFacture' | 'montant', valeur: string) => void;
  totalFactures: number;
}

export default function FormFacture({
  numeroTP, onNumeroTPChange,
  dateReception, onDateReceptionChange,
  factures, onAjouterFacture, onSupprimerFacture, onMajFacture,
  totalFactures,
}: FormFactureProps) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold text-foreground">
        Réception TP — Factures du prestataire
      </h4>
      <p className="text-xs text-muted-foreground">
        Structure de gestion recommandée : le modèle permet d&apos;enregistrer
        plusieurs factures sous un même numéro TP — chaque facture garde son
        numéro et son montant, et le montant global du dossier est la somme
        automatique de ses factures.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label>Numéro TP *</Label>
          <Input
            value={numeroTP}
            onChange={e => onNumeroTPChange(e.target.value)}
            placeholder="Référence du dossier de tiers payant"
            required
            title="Référence principale du flux TP — les factures individuelles sont regroupées sous ce numéro"
          />
          <Controle texte={'Vérifier l\u2019existence du numéro TP et éviter les doublons.'} />
        </div>
        <div className="space-y-1.5">
          <Label>Date réception *</Label>
          <Input
            type="date"
            value={dateReception}
            max={new Date().toISOString().split('T')[0]}
            onChange={e => onDateReceptionChange(e.target.value)}
            required
            title="Date à laquelle la facture ou le dossier est reçu — ne peut pas être dans le futur"
          />
          <Controle texte="Vérifier la validité de la date." />
        </div>
      </div>

      {/* Factures individuelles regroupées sous ce numéro TP */}
      <div className="rounded-md border overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr className="text-left text-muted-foreground">
              <th className="px-3 py-2 font-medium text-xs">N° facture individuel</th>
              <th className="px-3 py-2 font-medium text-xs text-right">Montant facture (Ar)</th>
              <th className="px-3 py-2 w-10"><span className="sr-only">Supprimer</span></th>
            </tr>
          </thead>
          <tbody>
            {factures.map((ligne, i) => (
              <tr key={i} className="border-t">
                <td className="px-3 py-1.5">
                  <Input
                    value={ligne.numeroFacture}
                    onChange={e => onMajFacture(i, 'numeroFacture', e.target.value)}
                    placeholder={`FAC-00${i + 1}`}
                    aria-label={`Numéro de la facture ${i + 1}`}
                    className="h-8"
                  />
                </td>
                <td className="px-3 py-1.5">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={ligne.montant}
                    onChange={e => onMajFacture(i, 'montant', e.target.value)}
                    placeholder="0.00"
                    aria-label={`Montant de la facture ${i + 1}`}
                    className="h-8 text-right"
                  />
                </td>
                <td className="px-3 py-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Supprimer la facture ${i + 1}`}
                    onClick={() => onSupprimerFacture(i)}
                    title="Retirer cette facture du numéro TP"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/50">
              <td className="px-3 py-2 text-xs font-medium" colSpan={2}>
                Montant global du numéro TP (somme des factures) :{' '}
                <span className="font-semibold text-foreground" data-testid="total-factures">
                  {formatAr(totalFactures)}
                </span>
              </td>
              <td className="px-3 py-2 text-right">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={onAjouterFacture}
                  title="Ajouter une facture individuelle sous ce numéro TP"
                >
                  <Plus className="h-3 w-3 mr-1" />Ajouter une facture
                </Button>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {/* Cartographie TP : contrôles de la spécification sur les factures
          individuelles (unicité par prestataire) et le montant global. */}
      <Controle texte={'Vérifier l\u2019unicité de la facture pour le prestataire concerné — le montant global facture correspond à la somme des factures (contrôlé côté serveur).'} />
    </div>
  );
}
