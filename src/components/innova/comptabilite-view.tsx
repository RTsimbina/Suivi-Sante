'use client';

/**
 * Vue Outils Comptabilité — page d'assemblage (refactoring P2 : le monolithe
 * de 386 lignes est découpé dans le dossier `comptabilite/`).
 *
 * Refonte des espaces de travail (cahier des charges 2026-12) :
 *  - le tableau de bord secondaire (KPI cards, Top 10 sociétés, résumé
 *    financier) est SUPPRIMÉ : les mêmes informations existent dans « Mon
 *    tableau de bord » (espace de travail) et la vue Direction ;
 *  - la file de traitement comptable vit dans « Mon tableau de bord » ;
 *  - restent ici les fonctionnalités RÉELLEMENT DISTINCTES (cahier §5) :
 *    Suivi Excel / SAGE (imports comptables) et rapprochement ISA ×
 *    Comptabilité (liste de contrôle du circuit cible §1).
 */
import ImportSection from './comptabilite/import-section';
import RapprochementSection from './comptabilite/rapprochement-section';

export default function ComptabiliteView() {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Outils métier de la comptabilité. Les dossiers à traiter (prise en
        charge, rapprochement conforme, paiement) se trouvent désormais dans
        « Mon tableau de bord ».
      </p>

      {/* Section Import Comptabilité (Suivi Excel + SAGE) */}
      <ImportSection />

      {/* Circuit cible §1 — rapprochement ISA × Comptabilité (liste de contrôle) */}
      <RapprochementSection />
    </div>
  );
}
