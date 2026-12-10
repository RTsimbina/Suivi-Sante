/**
 * Tests de filtres-dossiers-url — persistance des filtres de la Table des
 * Dossiers dans l'URL (restauration après F5, URL propre, fail-safe).
 */
import { describe, it, expect } from 'vitest';
import {
  paramsVersFiltresDossiers,
  filtresDossiersVersParams,
  urlAvecFiltresDossiers,
  FILTRES_DOSSIERS_DEFAUT,
} from './filtres-dossiers-url';

describe('paramsVersFiltresDossiers — lecture depuis l\'URL', () => {
  it('URL sans paramètre : défauts (tous les dossiers, page 1)', () => {
    const f = paramsVersFiltresDossiers(new URLSearchParams('?vue=dossiers'));
    expect(f).toEqual(FILTRES_DOSSIERS_DEFAUT);
  });

  it('filtres complets : tous les champs sont lus', () => {
    const f = paramsVersFiltresDossiers(new URLSearchParams(
      '?vue=dossiers&statut=PAYE&urgents=1&categorie=REMBOURSEMENT_ASSURE&q=rakoto&page=3',
    ));
    expect(f).toEqual({
      recherche: 'rakoto',
      statut: 'PAYE',
      urgentsSeuls: true,
      categorie: 'REMBOURSEMENT_ASSURE',
      page: 3,
    });
  });

  it('statut hors référentiel : retombe sur « tous » (fail-safe)', () => {
    const f = paramsVersFiltresDossiers(new URLSearchParams('?statut=PIRATE'));
    expect(f.statut).toBe('');
  });

  it('categorie inconnue : retombe sur « toutes »', () => {
    const f = paramsVersFiltresDossiers(new URLSearchParams('?categorie=AUTRE'));
    expect(f.categorie).toBe('');
  });

  it('urgents : seul « 1 » active le filtre (jamais true/oui)', () => {
    expect(paramsVersFiltresDossiers(new URLSearchParams('?urgents=1')).urgentsSeuls).toBe(true);
    expect(paramsVersFiltresDossiers(new URLSearchParams('?urgents=true')).urgentsSeuls).toBe(false);
    expect(paramsVersFiltresDossiers(new URLSearchParams('?urgents=0')).urgentsSeuls).toBe(false);
  });

  it('page invalide (non numérique, 0, négative, énorme) : page 1', () => {
    expect(paramsVersFiltresDossiers(new URLSearchParams('?page=abc')).page).toBe(1);
    expect(paramsVersFiltresDossiers(new URLSearchParams('?page=0')).page).toBe(1);
    expect(paramsVersFiltresDossiers(new URLSearchParams('?page=-4')).page).toBe(1);
    expect(paramsVersFiltresDossiers(new URLSearchParams('?page=999999')).page).toBe(1);
    expect(paramsVersFiltresDossiers(new URLSearchParams('?page=25')).page).toBe(25);
  });
});

describe('filtresDossiersVersParams — sérialisation URL propre', () => {
  it('défauts : aucune paire écrite (URL propre)', () => {
    expect(filtresDossiersVersParams(FILTRES_DOSSIERS_DEFAUT)).toEqual([]);
  });

  it('filtres actifs : paires stables, page omise si 1', () => {
    expect(filtresDossiersVersParams({
      recherche: 'rakoto', statut: 'PAYE', urgentsSeuls: true,
      categorie: 'REGLEMENT_PRESTATAIRE', page: 1,
    })).toEqual([
      ['q', 'rakoto'], ['statut', 'PAYE'], ['urgents', '1'],
      ['categorie', 'REGLEMENT_PRESTATAIRE'],
    ]);
    expect(filtresDossiersVersParams({ ...FILTRES_DOSSIERS_DEFAUT, page: 2 }))
      .toEqual([['page', '2']]);
  });
});

describe('urlAvecFiltresDossiers — composition conservant les autres paramètres', () => {
  it('écrit les filtres en conservant vue et période', () => {
    const url = urlAvecFiltresDossiers(
      new URLSearchParams('?vue=dossiers&periodeMode=MENSUEL&periodeAnnee=2026'),
      { ...FILTRES_DOSSIERS_DEFAUT, statut: 'PAYE' },
      '/',
    );
    expect(url).toBe('/?vue=dossiers&periodeMode=MENSUEL&periodeAnnee=2026&statut=PAYE');
  });

  it('remplace les anciennes valeurs du module sans les dupliquer', () => {
    const url = urlAvecFiltresDossiers(
      new URLSearchParams('?vue=dossiers&q=ancien&statut=RECU&page=4'),
      { ...FILTRES_DOSSIERS_DEFAUT, recherche: 'nouveau' },
      '/',
    );
    expect(url).toBe('/?vue=dossiers&q=nouveau');
    expect(url).not.toContain('statut');
    expect(url).not.toContain('page');
  });

  it('retour au tout-défaut : URL sans aucun paramètre du module', () => {
    const url = urlAvecFiltresDossiers(
      new URLSearchParams('?vue=dossiers&q=x&urgents=1&page=2'),
      FILTRES_DOSSIERS_DEFAUT,
      '/',
    );
    expect(url).toBe('/?vue=dossiers');
  });

  it('aucun autre paramètre : pathname nu', () => {
    const url = urlAvecFiltresDossiers(new URLSearchParams(''), FILTRES_DOSSIERS_DEFAUT, '/');
    expect(url).toBe('/');
  });
});
