'use client';

/**
 * Aide contextuelle « Contrôle à effectuer » — la troisième colonne de la
 * spécification des formulaires de réception TP/RD est affichée sous chaque
 * champ concerné. Chaque contrôle listé est réellement appliqué (côté client
 * pour guider la saisie, côté serveur pour faire respecter la règle).
 */
export default function Controle({ texte }: { texte: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      Contrôle&nbsp;: <span className="text-foreground/70">{texte}</span>
    </p>
  );
}
