'use client';

/**
 * Confirmation de suppression UNIFORME (chantier UX/prise en main) : jusqu'ici
 * chaque vue réinventait sa confirmation — Dialog ad hoc (sociétés),
 * inline 2-temps (utilisateurs, assurés, liens prestataires, messages bots)
 * et les ayants droit étaient supprimés SANS confirmation du tout.
 *
 * Ce gabarit s'appuie sur AlertDialog Radix (déjà présent dans ui/, jamais
 * câblé) : focus piégé, fermeture par Échap, rôle "alertdialog" pour les
 * lecteurs d'écran. Le bouton « Oui, supprimer » est destructif ; « Annuler »
 * ne fait rien. Le composant reste présentateur : l'état (id à supprimer)
 * appartient à la vue appelante.
 */
import { AlertTriangle } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface ConfirmationSuppressionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titre: string;
  description: string;
  /** Appelé au clic sur « Oui, supprimer » — le dialogue se ferme automatiquement. */
  onConfirmer: () => void;
  /** true pendant l'appel réseau : le bouton de confirmation est désactivé. */
  enCours?: boolean;
}

export default function ConfirmationSuppression({
  open,
  onOpenChange,
  titre,
  description,
  onConfirmer,
  enCours,
}: ConfirmationSuppressionProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-red-600">
            <AlertTriangle className="h-5 w-5" />
            {titre}
          </AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Annuler</AlertDialogCancel>
          <AlertDialogAction
            className="bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600"
            onClick={onConfirmer}
            disabled={enCours}
          >
            {enCours ? 'Suppression…' : 'Oui, supprimer'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
