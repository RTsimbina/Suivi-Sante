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
 * Identité graphique : bandeau « .bandeau-innova » (globals.css) — photo de
 * marque visible ENTIÈRE à droite (identifiable), voile clair côté texte,
 * texte bleu marine hérité du bandeau. Le bandeau est FIGÉ (sticky) : il
 * reste en tête de la vue pendant le défilement — le décalage négatif
 * (-top-4/md:-top-6) compense exactement le padding haut de <main>
 * (p-4/md:p-6) pour que la bande affleure sous la barre d'outils au lieu de
 * laisser un liseré de contenu défiler au-dessus ; le contenu qui passe
 * dessous est adouci par le flou d'arrière-plan du bandeau.
 */
export default function ViewHeader({ titre, description }: { titre: string; description: string }) {
  return (
    <div className="bandeau-innova sticky -top-4 md:-top-6 z-20 rounded-xl border px-4 py-3 shadow-sm">
      <h2 className="text-lg font-semibold">{titre}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  );
}
