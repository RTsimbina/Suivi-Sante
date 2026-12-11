// ─── Tests de non-régression — Statuts ──────────────────────────────────────
// Garantit la cohérence de la source de vérité : unicité, libellés, couleurs,
// transitions et rôles associés.

import { describe, it, expect } from 'vitest';
import {
  DOSSIER_STATUTS,
  DOSSIER_STATUT_VALEURS,
  DOSSIER_TRANSITIONS,
  DOSSIER_ROLE_TRANSITIONS,
  CONTRAT_STATUTS,
  CONTRAT_STATUT_VALEURS,
  APPEL_FONDS_STATUTS,
  APPEL_FONDS_STATUT_VALEURS,
  APPEL_FONDS_TRANSITIONS,
  dossierStatutLabel,
  dossierStatutBadge,
  transitionDossierAutorisee,
  roleAutoriseTransitionDossier,
  transitionAppelFondsAutorisee,
} from './statuts';

function assertReferentielStatutValide(liste: { valeur: string; label: string; badge: string; hex: string }[]) {
  const valeurs = liste.map((s) => s.valeur);
  // Unicité des valeurs techniques
  expect(new Set(valeurs).size).toBe(valeurs.length);
  for (const s of liste) {
    expect(s.valeur.length).toBeGreaterThan(0);
    expect(s.label.length).toBeGreaterThan(0);
    expect(s.badge).toMatch(/^bg-/); // classe Tailwind valide
    expect(s.hex).toMatch(/^#[0-9a-fA-F]{6}$/); // hex valide
  }
}

describe('Statuts — Dossier', () => {
  it('contient les 9 statuts du workflow dans l\'ordre (workflow REÇU 2026-12 : retours)', () => {
    expect(DOSSIER_STATUT_VALEURS).toEqual([
      'RECU', 'EN_ANALYSE', 'VALIDE',
      'RETOURNE_GESTIONNAIRE', 'RETOURNE_DIRECTEUR_MEDICAL',
      'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE', 'REJETE',
    ]);
  });

  it('valeurs uniques, libellés et couleurs définis', () => {
    assertReferentielStatutValide(DOSSIER_STATUTS);
  });

  it('chaque transition pointe vers un statut existant', () => {
    for (const [de, vers] of Object.entries(DOSSIER_TRANSITIONS)) {
      expect(DOSSIER_STATUT_VALEURS, `statut source inconnu: ${de}`).toContain(de);
      for (const v of vers) {
        expect(DOSSIER_STATUT_VALEURS, `statut cible inconnu: ${v}`).toContain(v);
      }
    }
  });

  it('chaque transition a une règle de rôle et réciproquement', () => {
    for (const [de, vers] of Object.entries(DOSSIER_TRANSITIONS)) {
      for (const v of vers) {
        expect(DOSSIER_ROLE_TRANSITIONS, `rôles manquants pour ${de}_${v}`).toHaveProperty(`${de}_${v}`);
      }
    }
    for (const key of Object.keys(DOSSIER_ROLE_TRANSITIONS)) {
      // Les statuts contiennent des _ : chercher le point de coupe où DE et VERS sont connus
      let parsed: { de: string; vers: string } | null = null;
      for (let i = 0; i < key.length; i++) {
        if (key[i] !== '_') continue;
        const de = key.slice(0, i);
        const vers = key.slice(i + 1);
        if (DOSSIER_STATUT_VALEURS.includes(de) && DOSSIER_STATUT_VALEURS.includes(vers)) {
          parsed = { de, vers };
          break;
        }
      }
      expect(parsed, `clé de transition non parsable: ${key}`).not.toBeNull();
      if (parsed) {
        expect(DOSSIER_TRANSITIONS[parsed.de], `transition orpheline: ${key}`).toContain(parsed.vers);
      }
    }
  });

  it('transitionDossierAutorisee applique la matrice', () => {
    expect(transitionDossierAutorisee('RECU', 'EN_ANALYSE')).toBe(true);
    expect(transitionDossierAutorisee('RECU', 'PAYE')).toBe(false);
    expect(transitionDossierAutorisee('PAYE', 'RECU')).toBe(false);
  });

  it('roleAutoriseTransitionDossier applique la matrice des rôles', () => {
    expect(roleAutoriseTransitionDossier('RECU', 'EN_ANALYSE', 'ACCUEIL')).toBe(true);
    expect(roleAutoriseTransitionDossier('RECU', 'EN_ANALYSE', 'COMPTABILITE')).toBe(false);
    // Transition sans règle de rôle → permis (comportement historique)
    expect(roleAutoriseTransitionDossier('RECU', 'EN_ANALYSE', undefined)).toBe(true);
  });

  it('rejet initial (RECU → REJETE) réservé à ADMINISTRATEUR et ACCUEIL ; décision médicale (EN_ANALYSE) au médecin conseil SANTE', () => {
    expect(roleAutoriseTransitionDossier('RECU', 'REJETE', 'ADMINISTRATEUR')).toBe(true);
    expect(roleAutoriseTransitionDossier('RECU', 'REJETE', 'ACCUEIL')).toBe(true);
    // Circuit cible : un dossier jamais traité est rejeté par l'ACCUEIL
    // (rejet administratif) ; l'EXCLUSION médicale est la décision du médecin
    // conseil (SANTE) depuis EN_ANALYSE — plus le service TECHNIQUE.
    expect(roleAutoriseTransitionDossier('RECU', 'REJETE', 'TECHNIQUE')).toBe(false);
    expect(roleAutoriseTransitionDossier('EN_ANALYSE', 'REJETE', 'SANTE')).toBe(true);
    expect(roleAutoriseTransitionDossier('EN_ANALYSE', 'VALIDE', 'SANTE')).toBe(true);
    expect(roleAutoriseTransitionDossier('EN_ANALYSE', 'REJETE', 'TECHNIQUE')).toBe(false);
    expect(roleAutoriseTransitionDossier('EN_ANALYSE', 'REJETE', 'COMPTABILITE')).toBe(false);
    // Workflow REÇU 2026-12 (Étape 4 Option D) : VALIDE → REJETE est de
    // nouveau possible — rejet DÉFINITIF par le responsable du service
    // TECHNIQUE (motif obligatoire, garde serveur dans le PATCH).
    expect(transitionDossierAutorisee('VALIDE', 'REJETE')).toBe(true);
    expect(roleAutoriseTransitionDossier('VALIDE', 'REJETE', 'TECHNIQUE')).toBe(true);
    expect(roleAutoriseTransitionDossier('VALIDE', 'REJETE', 'SANTE')).toBe(false);
    expect(roleAutoriseTransitionDossier('VALIDE', 'REJETE', 'ACCUEIL')).toBe(false);
    // La comptabilité ne rejette pas : plus de transitions → REJETE depuis
    // EN_COMPTABILITE / EN_PAIEMENT (matrice).
    expect(transitionDossierAutorisee('EN_COMPTABILITE', 'REJETE')).toBe(false);
    expect(transitionDossierAutorisee('EN_PAIEMENT', 'REJETE')).toBe(false);
  });

  it('libellés et badges avec fallback sûr pour valeur inconnue', () => {
    expect(dossierStatutLabel('RECU')).toBe('Reçu');
    expect(dossierStatutLabel('INCONNU')).toBe('INCONNU');
    expect(dossierStatutBadge('INCONNU')).toContain('bg-muted');
  });
});

describe('Statuts — Contrat', () => {
  it('contient les 3 statuts avec config complète', () => {
    expect(CONTRAT_STATUT_VALEURS).toEqual(['ACTIF', 'EXPIRE', 'SUSPENDU']);
    assertReferentielStatutValide(CONTRAT_STATUTS);
  });
});

describe('Statuts — Appel de fonds', () => {
  it('contient les 3 statuts avec config complète (ANNULE inclus)', () => {
    expect(APPEL_FONDS_STATUT_VALEURS).toEqual(['EN_ATTENTE', 'REGLE', 'ANNULE']);
    assertReferentielStatutValide(APPEL_FONDS_STATUTS);
  });

  it('transitions autorisées cohérentes', () => {
    expect(transitionAppelFondsAutorisee('EN_ATTENTE', 'REGLE')).toBe(true);
    expect(transitionAppelFondsAutorisee('EN_ATTENTE', 'ANNULE')).toBe(true);
    expect(transitionAppelFondsAutorisee('REGLE', 'EN_ATTENTE')).toBe(true); // correction
    expect(transitionAppelFondsAutorisee('PAYE', 'REGLE')).toBe(false);
    // Toute transition déclarée pointe vers un statut existant
    for (const [de, vers] of Object.entries(APPEL_FONDS_TRANSITIONS)) {
      expect(APPEL_FONDS_STATUT_VALEURS).toContain(de);
      for (const v of vers) expect(APPEL_FONDS_STATUT_VALEURS).toContain(v);
    }
  });
});
