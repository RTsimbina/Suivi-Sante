'use client';

/**
 * En-tête de vue partagé : titre + descriptif métier en tête de chaque module.
 *
 * Prise en main : seule la vue Accueil (import-view) se présentait à
 * l'utilisateur — les autres vues démarraient directement sur leurs statistiques
 * ou leurs outils, sans contexte. Ce composant homogénéise l'entrée de chaque
 * vue (même gabarit que l'en-tête existant d'import-view) en expliquant le
 * rôle du module en une phrase.
 */
export default function ViewHeader({ titre, description }: { titre: string; description: string }) {
  return (
    <div>
      <h2 className="text-lg font-semibold text-foreground">{titre}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}
