'use client';

/**
 * Circuit visuel du dossier — progression dans le circuit cible (cartographie
 * fonctionnelle §1 et §5 : « Réception → Analyse médicale → Validation →
 * Comptabilité → Paiement → Payé », branche « Rejeté »).
 *
 * Présentateur pur dérivé du seul statut courant (source de vérité :
 * lib/statuts.ts — ordre et libellés de DOSSIER_STATUTS, transitions de
 * DOSSIER_TRANSITIONS). L'exclusion et les DIC ont leur espace dédié
 * (onglets DIC / Traitement) : ce repère montre OÙ le dossier se trouve.
 */
import { Check, HelpCircle, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DOSSIER_STATUTS, dossierStatutLabel } from '@/lib/statuts';

/** Étapes ordonnées du circuit (REJETE exclu : c'est une branche terminale). */
const ETAPES_CIRCUIT = DOSSIER_STATUTS.filter((s) => s.valeur !== 'REJETE');

interface CircuitDossierProps {
  statut: string;
  /** Nombre de demandes d'informations complémentaires (DIC) en attente. */
  dicEnAttente?: number;
}

export default function CircuitDossier({ statut, dicEnAttente }: CircuitDossierProps) {
  const idx = ETAPES_CIRCUIT.findIndex((s) => s.valeur === statut);
  const rejete = statut === 'REJETE';
  const inconnu = idx === -1 && !rejete;

  return (
    <ol
      aria-label="Circuit de traitement du dossier"
      className="mt-3 flex items-center gap-0 flex-wrap"
    >
      {ETAPES_CIRCUIT.map((etape, i) => {
        const fait = !rejete && idx > i;
        const courant = !rejete && !inconnu && idx === i;
        const aVenir = rejete || inconnu || idx < i;
        return (
          <li
            key={etape.valeur}
            aria-current={courant ? 'step' : undefined}
            className={cn(
              'flex items-center gap-1.5 pr-1',
              courant ? 'font-medium text-brand-700 dark:text-brand-300' : 'text-muted-foreground',
            )}
          >
            {i > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  'mr-1.5 inline-block w-4 border-t-2',
                  fait ? 'border-brand-500' : 'border-border',
                )}
              />
            )}
            <span
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px]',
                fait && 'border-brand-600 bg-brand-600 text-white',
                courant && 'border-brand-600 bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 ring-2 ring-brand-600/30',
                aVenir && 'border-border bg-muted text-muted-foreground',
              )}
            >
              {fait ? <Check className="h-3 w-3" aria-hidden="true" /> : i + 1}
            </span>
            <span className={cn('text-xs', courant ? 'font-medium' : 'hidden md:inline')}>
              {dossierStatutLabel(etape.valeur)}
            </span>
          </li>
        );
      })}
      {/* Branche terminale : exclusion médicale totale / rejet administratif */}
      {rejete && (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="mr-1.5 inline-block w-4 border-t-2 border-red-400" />
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-red-500 bg-red-500 text-white">
            <X className="h-3 w-3" aria-hidden="true" />
          </span>
          <span className="text-xs font-medium text-red-600 dark:text-red-400">
            {dossierStatutLabel('REJETE')}
          </span>
        </li>
      )}
      {/* Cartographie (cas particulier DIC) : le dossier ne doit pas être
          considéré comme prêt au paiement tant que les informations
          complémentaires requises ne sont pas obtenues et examinées. */}
      {typeof dicEnAttente === 'number' && dicEnAttente > 0 && (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="mr-1.5 inline-block w-4 border-t-2 border-dashed border-amber-400" />
          <span
            className="flex items-center gap-1 rounded-full border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300"
            title="Des informations complémentaires sont attendues : le dossier ne peut pas être considéré comme prêt au paiement tant qu'elles ne sont pas obtenues et examinées."
          >
            <HelpCircle className="h-3 w-3" aria-hidden="true" />
            DIC en attente ({dicEnAttente})
          </span>
        </li>
      )}
    </ol>
  );
}
