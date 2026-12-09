import { describe, it, expect } from 'vitest';
import {
  calculerCalendrierAppels,
  periodesPourAnnee,
  extraireTauxPourcent,
  indexPeriodeDepuisMois,
  ligneAppelPourDate,
  type ParametresAppelFonds,
} from './appels-fonds-moteur';

// Les 5 couples canoniques de la table de paramétrage « Appels de fonds » :
// montant attendu de l'appel en 2026 pour chaque cas.
const DEPENSES_MENSUELLES_2026 = [
  2_400_000, 1_850_000, 2_100_000, 2_320_000, 1_980_000, 2_450_000,
  2_600_000, 2_150_000, 2_050_000, 2_300_000, 2_200_000, 2_500_000,
];

describe('periodesPourAnnee', () => {
  it('découpe 2026 en 12 mois / 4 trimestres / 2 semestres', () => {
    expect(periodesPourAnnee(2026, 'MENSUELLE')).toHaveLength(12);
    expect(periodesPourAnnee(2026, 'TRIMESTRIELLE')).toHaveLength(4);
    expect(periodesPourAnnee(2026, 'SEMESTRIELLE')).toHaveLength(2);
    const s1 = periodesPourAnnee(2026, 'SEMESTRIELLE')[0];
    const s2 = periodesPourAnnee(2026, 'SEMESTRIELLE')[1];
    expect(s1.debut).toBe('2026-01-01');
    expect(s1.fin).toBe('2026-06-30');
    expect(s2.debut).toBe('2026-07-01');
    expect(s2.fin).toBe('2026-12-31');
  });

  it('place l\'index de période depuis un mois (cas 4 : cumul trimestre)', () => {
    expect(indexPeriodeDepuisMois(0, 'TRIMESTRIELLE')).toBe(0);
    expect(indexPeriodeDepuisMois(2, 'TRIMESTRIELLE')).toBe(0);
    expect(indexPeriodeDepuisMois(3, 'TRIMESTRIELLE')).toBe(1);
    expect(indexPeriodeDepuisMois(6, 'SEMESTRIELLE')).toBe(1);
  });
});

describe('extraireTauxPourcent', () => {
  it('extrait le taux d\'une formule libre', () => {
    expect(extraireTauxPourcent('2% masse salariale trimestrielle')).toBe(2);
    expect(extraireTauxPourcent('2 % masse salariale trimestrielle')).toBe(2);
    expect(extraireTauxPourcent('1,5 % de la masse salariale')).toBe(1.5);
    expect(extraireTauxPourcent('aucun pourcentage')).toBeNull();
    expect(extraireTauxPourcent(undefined)).toBeNull();
  });
});

describe('calculerCalendrierAppels — les 5 cas canoniques (2026)', () => {
  it('cas 1 : DEPENSE_MENSUELLE + MENSUELLE → 12 appels variables (dépenses réelles du mois)', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'DEPENSE_MENSUELLE',
      periodicite: 'MENSUELLE',
      parametres: {},
      annee: 2026,
      depensesParPeriode: DEPENSES_MENSUELLES_2026,
    });
    expect(calendrier.nombreAppels).toBe(12);
    expect(calendrier.lignes[0].montant).toBe(2_400_000);
    expect(calendrier.lignes[11].montant).toBe(2_500_000);
    expect(calendrier.lignes[0].source).toContain('Dépenses réelles');
    expect(calendrier.totalAnnuel).toBe(DEPENSES_MENSUELLES_2026.reduce((s, v) => s + v, 0));
  });

  it('cas 2 : FONDS_ROULEMENT + TRIMESTRIELLE (15 000 000 Ar) → 4 × 15 M = 60 000 000 Ar/an', () => {
    const parametres: ParametresAppelFonds = { fondsRoulement: 15_000_000 };
    const calendrier = calculerCalendrierAppels({
      mode: 'FONDS_ROULEMENT',
      periodicite: 'TRIMESTRIELLE',
      parametres,
      annee: 2026,
    });
    expect(calendrier.nombreAppels).toBe(4);
    for (const ligne of calendrier.lignes) {
      expect(ligne.montant).toBe(15_000_000);
      expect(ligne.source).toContain('15 000 000');
    }
    expect(calendrier.totalAnnuel).toBe(60_000_000);
  });

  it('cas 3 : BUDGET_ANNUEL + SEMESTRIELLE → budget ÷ 2 (janv. + juil.)', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'BUDGET_ANNUEL',
      periodicite: 'SEMESTRIELLE',
      parametres: {},
      annee: 2026,
      budgetAnnuel: 40_000_000,
    });
    expect(calendrier.nombreAppels).toBe(2);
    const [s1, s2] = calendrier.lignes;
    expect(s1.montant).toBe(20_000_000);
    expect(s1.debut).toBe('2026-01-01'); // janv.
    expect(s2.montant).toBe(20_000_000);
    expect(s2.debut).toBe('2026-07-01'); // juil.
    expect(calendrier.totalAnnuel).toBe(40_000_000);
  });

  it('cas 4 : DEPENSE_MENSUELLE + TRIMESTRIELLE → cumul des dépenses du trimestre (4 appels)', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'DEPENSE_MENSUELLE',
      periodicite: 'TRIMESTRIELLE',
      parametres: {},
      annee: 2026,
      depensesParPeriode: [
        DEPENSES_MENSUELLES_2026.slice(0, 3).reduce((s, v) => s + v, 0),
        DEPENSES_MENSUELLES_2026.slice(3, 6).reduce((s, v) => s + v, 0),
        DEPENSES_MENSUELLES_2026.slice(6, 9).reduce((s, v) => s + v, 0),
        DEPENSES_MENSUELLES_2026.slice(9, 12).reduce((s, v) => s + v, 0),
      ],
    });
    expect(calendrier.nombreAppels).toBe(4);
    expect(calendrier.lignes[0].montant).toBe(2_400_000 + 1_850_000 + 2_100_000);
    expect(calendrier.lignes[1].montant).toBe(2_320_000 + 1_980_000 + 2_450_000);
    expect(calendrier.lignes[0].source).toContain('cumul trimestre');
    expect(calendrier.totalAnnuel).toBe(DEPENSES_MENSUELLES_2026.reduce((s, v) => s + v, 0));
  });

  it('cas 5 : FORMULE_SPECIFIQUE + MENSUELLE (« 2 % masse salariale trimestrielle ») → 2 % × masse ÷ 3 par mois', () => {
    const MASSES_TRIMESTRIELLES = 90_000_000; // 90 M Ar par trimestre
    const calendrier = calculerCalendrierAppels({
      mode: 'FORMULE_SPECIFIQUE',
      periodicite: 'MENSUELLE',
      parametres: { formule: '2% masse salariale trimestrielle', masseSalarialeTrimestrielle: MASSES_TRIMESTRIELLES },
      annee: 2026,
    });
    // 2 % × 90 000 000 = 1 800 000 Ar/trimestre ÷ 3 = 600 000 Ar/mois
    expect(calendrier.nombreAppels).toBe(12);
    for (const ligne of calendrier.lignes) expect(ligne.montant).toBe(600_000);
    expect(calendrier.totalAnnuel).toBe(7_200_000);
    expect(calendrier.lignes[0].source).toContain('2 % × masse salariale trimestrielle');
  });
});

describe('calculerCalendrierAppels — cas limites', () => {
  it('dateDebut : les périodes finies avant ne génèrent pas d\'appel', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'FONDS_ROULEMENT',
      periodicite: 'TRIMESTRIELLE',
      parametres: { fondsRoulement: 15_000_000 },
      annee: 2026,
      dateDebut: '2026-04-05', // T1 (fin 31/03) exclu, T2 (fin 30/06) inclus
    });
    expect(calendrier.lignes[0].applicable).toBe(false);
    expect(calendrier.lignes[0].note).toContain('avant activation');
    expect(calendrier.lignes[1].applicable).toBe(true);
    expect(calendrier.nombreAppels).toBe(3);
    expect(calendrier.totalAnnuel).toBe(45_000_000);
  });

  it('paramétrage inactif → aucun appel', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'BUDGET_ANNUEL',
      periodicite: 'SEMESTRIELLE',
      parametres: {},
      annee: 2026,
      budgetAnnuel: 40_000_000,
      actif: false,
    });
    expect(calendrier.nombreAppels).toBe(0);
    expect(calendrier.totalAnnuel).toBe(0);
    expect(calendrier.lignes.every((l) => l.note === 'paramétrage inactif')).toBe(true);
  });

  it('fondsRoulement manquant → appels à 0 + note explicite', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'FONDS_ROULEMENT',
      periodicite: 'TRIMESTRIELLE',
      parametres: {},
      annee: 2026,
    });
    expect(calendrier.totalAnnuel).toBe(0);
    expect(calendrier.notes.join(' ')).toContain('fondsRoulement non renseigné');
  });

  it('formule sans taux (ni tauxPourcent) → 0 + note ; masse salariale manquante → 0 + note', () => {
    const sansTaux = calculerCalendrierAppels({
      mode: 'FORMULE_SPECIFIQUE',
      periodicite: 'MENSUELLE',
      parametres: { formule: 'participation annuelle' },
      annee: 2026,
    });
    expect(sansTaux.totalAnnuel).toBe(0);
    expect(sansTaux.notes.join(' ')).toContain('taux introuvable');

    const sansMasse = calculerCalendrierAppels({
      mode: 'FORMULE_SPECIFIQUE',
      periodicite: 'MENSUELLE',
      parametres: { formule: '2 % masse salariale trimestrielle' },
      annee: 2026,
    });
    expect(sansMasse.totalAnnuel).toBe(0);
    expect(sansMasse.notes.join(' ')).toContain('masseSalarialeTrimestrielle non renseignée');
  });

  it('aucun contrat ACTIF (budget manquant) en BUDGET_ANNUEL → 0 + note', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'BUDGET_ANNUEL',
      periodicite: 'SEMESTRIELLE',
      parametres: {},
      annee: 2026,
    });
    expect(calendrier.totalAnnuel).toBe(0);
    expect(calendrier.notes.join(' ')).toContain('aucun contrat ACTIF');
  });

  it('tauxPourcent explicite prime sur la formule', () => {
    const calendrier = calculerCalendrierAppels({
      mode: 'FORMULE_SPECIFIQUE',
      periodicite: 'MENSUELLE',
      parametres: { formule: '2% masse salariale trimestrielle', tauxPourcent: 3, masseSalarialeTrimestrielle: 90_000_000 },
      annee: 2026,
    });
    // 3 % × 90 000 000 / 3 = 900 000 Ar/mois
    expect(calendrier.lignes[0].montant).toBe(900_000);
  });
});

describe('ligneAppelPourDate — montant proposé à la création d\'un appel', () => {
  it('cas 1 : mars + DEPENSE_MENSUELLE/MENSUELLE → dépenses réelles du mois', () => {
    const ligne = ligneAppelPourDate({
      mode: 'DEPENSE_MENSUELLE',
      periodicite: 'MENSUELLE',
      parametres: {},
      annee: 2026,
      depensesParPeriode: [2_400_000, 1_850_000, 2_100_000, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    }, '2026-03-15');
    expect(ligne?.libelle).toBe('Mars 2026');
    expect(ligne?.montant).toBe(2_100_000);
    expect(ligne?.source).toContain('Dépenses réelles');
  });

  it('cas 2 : mai + FONDS_ROULEMENT/TRIMESTRIELLE (15 M) → 15 000 000 Ar pour T2', () => {
    const ligne = ligneAppelPourDate({
      mode: 'FONDS_ROULEMENT',
      periodicite: 'TRIMESTRIELLE',
      parametres: { fondsRoulement: 15_000_000 },
      annee: 2026,
    }, '2026-05-20');
    expect(ligne?.libelle).toContain('T2 2026');
    expect(ligne?.debut).toBe('2026-04-01');
    expect(ligne?.fin).toBe('2026-06-30');
    expect(ligne?.montant).toBe(15_000_000);
  });

  it('cas 3 : juillet + BUDGET_ANNUEL/SEMESTRIELLE → budget ÷ 2 (S2)', () => {
    const ligne = ligneAppelPourDate({
      mode: 'BUDGET_ANNUEL',
      periodicite: 'SEMESTRIELLE',
      parametres: {},
      annee: 2026,
      budgetAnnuel: 40_000_000,
    }, '2026-07-10');
    expect(ligne?.debut).toBe('2026-07-01');
    expect(ligne?.montant).toBe(20_000_000);
  });

  it('cas 4 : février + DEPENSE_MENSUELLE/TRIMESTRIELLE → cumul des dépenses de T1', () => {
    const ligne = ligneAppelPourDate({
      mode: 'DEPENSE_MENSUELLE',
      periodicite: 'TRIMESTRIELLE',
      parametres: {},
      annee: 2026,
      depensesParPeriode: [6_350_000, 0, 0, 0],
    }, '2026-02-08');
    expect(ligne?.libelle).toContain('T1 2026');
    expect(ligne?.montant).toBe(6_350_000);
    expect(ligne?.source).toContain('cumul trimestre');
  });

  it('cas 5 : avril + FORMULE_SPECIFIQUE/MENSUELLE (« 2 % masse salariale ») → 600 000 Ar', () => {
    const ligne = ligneAppelPourDate({
      mode: 'FORMULE_SPECIFIQUE',
      periodicite: 'MENSUELLE',
      parametres: { formule: '2% masse salariale trimestrielle', masseSalarialeTrimestrielle: 90_000_000 },
      annee: 2026,
    }, '2026-04-25');
    expect(ligne?.montant).toBe(600_000);
    expect(ligne?.source).toContain('2 % × masse salariale trimestrielle');
  });

  it('date hors du calendrier → null ; période avant activation → non applicable', () => {
    expect(ligneAppelPourDate(
      { mode: 'FONDS_ROULEMENT', periodicite: 'TRIMESTRIELLE', parametres: { fondsRoulement: 15_000_000 }, annee: 2026 },
      '2025-05-20'
    )).toBeNull();
    const avant = ligneAppelPourDate(
      {
        mode: 'FONDS_ROULEMENT',
        periodicite: 'TRIMESTRIELLE',
        parametres: { fondsRoulement: 15_000_000 },
        annee: 2026,
        dateDebut: '2026-04-05',
      },
      '2026-03-15'
    );
    expect(avant?.applicable).toBe(false);
    expect(avant?.montant).toBe(0);
    expect(avant?.note).toContain('avant activation');
  });
});
