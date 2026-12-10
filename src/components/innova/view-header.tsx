'use client';

/**
 * En-tête de vue partagé : titre + descriptif métier en tête de chaque module.
 *
 * Prise en main : seule la vue Accueil (import-view) se présentait à
 * l'utilisateur — les autres vues démarraient directement sur leurs statistiques
 * ou leurs outils, sans contexte. Ce composant homogénéise l'entrée de chaque
 * vue (même gabarit que l'en-tête existant d'import-view) en expliquant le
 * rôle du module en une phrase.
 *
 * Identité graphique : bandeau « .bandeau-innova » (image de marque sous un
 * voile bleu institutionnel — globals.css), le même que les barres d'en-tête
 * de la coque interne et des portails. Texte blanc garanti lisible par le
 * voile ; l'image garde ses proportions (cover + recadrage adaptatif).
 */
export default function ViewHeader({ titre, description }: { titre: string; description: string }) {
  return (
    <div className="bandeau-innova rounded-xl border px-4 py-3 shadow-sm">
      <h2 className="text-lg font-semibold text-white">{titre}</h2>
      <p className="text-sm text-white/75">{description}</p>
    </div>
  );
}
