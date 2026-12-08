'use client';

/**
 * Bandeau d'erreur partagé des tableaux de bord (Direction, Technique,
 * Comptabilité). Le shell (src/app/page.tsx) tente /api/kpis au montage :
 * sans cet état dédié, un échec HTTP ou réseau laissait la vue bloquée en
 * squelette à l'infini (le squelette est rendu pour `loading || !kpis`,
 * et kpis restait null). Modèle : état d'erreur A-01 de dossiers-view.
 */
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';

export default function ErreurKpis({ onReessayer }: { onReessayer?: () => void }) {
  return (
    <div className="py-12 text-center" role="alert">
      <p className="text-sm text-destructive">
        Impossible de charger les indicateurs (erreur réseau ou serveur).
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Les tableaux de bord sont indisponibles pour le moment.
      </p>
      {onReessayer && (
        <Button variant="outline" size="sm" className="mt-3" onClick={onReessayer}>
          <RefreshCw className="h-4 w-4 mr-1" />Réessayer
        </Button>
      )}
    </div>
  );
}
