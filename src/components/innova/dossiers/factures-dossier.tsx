'use client';

/**
 * Cartographie réception TP — factures individuelles regroupées sous le
 * numéro TP d'un dossier (présentateur de l'onglet Informations du détail).
 *
 * Règle de gestion : un numéro TP peut contenir une ou plusieurs factures ;
 * chaque facture possède son propre numéro, son montant et son statut de
 * traitement. Le montant total du dossier TP correspond à la somme de ses
 * factures. La validation et le règlement sont suivis facture par facture.
 */
import { Badge } from '@/components/ui/badge';
import { Receipt } from 'lucide-react';
import { formatMontant } from '../format';
import { factureStatutLabel, factureStatutBadge } from '@/lib/statuts';
import type { FactureDossierDetail } from './types';

export default function FacturesDossier({ factures }: { factures: FactureDossierDetail[] }) {
  if (!factures?.length) return null;
  const total = factures.reduce((somme, f) => somme + Number(f.montant), 0);
  return (
    <div data-testid="factures-tp" className="space-y-2">
      <div className="flex items-center gap-2">
        <Receipt className="h-4 w-4 text-muted-foreground" />
        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          Factures individuelles ({factures.length})
        </h4>
      </div>
      <p className="text-xs text-muted-foreground">
        Factures regroupées sous ce numéro TP — validation et règlement suivis
        facture par facture.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="pb-1.5 pr-4 font-medium text-xs">N° facture</th>
              <th className="pb-1.5 pr-4 font-medium text-xs text-right">Montant</th>
              <th className="pb-1.5 font-medium text-xs">Statut de traitement</th>
            </tr>
          </thead>
          <tbody>
            {factures.map((f) => (
              <tr key={f.id} className="border-b last:border-0">
                <td className="py-1.5 pr-4 font-mono text-xs font-medium">{f.numeroFacture}</td>
                <td className="py-1.5 pr-4 text-xs text-right">{formatMontant(Number(f.montant))}</td>
                <td className="py-1.5">
                  <Badge variant="outline" className={`text-[10px] ${factureStatutBadge(f.statut)}`}>
                    {factureStatutLabel(f.statut)}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="pt-2 pr-4 text-xs font-medium">Total du numéro TP</td>
              <td className="pt-2 pr-4 text-xs text-right font-semibold text-brand-700 dark:text-brand-300">
                {formatMontant(total)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
