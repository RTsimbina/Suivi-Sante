/**
 * P3 « Historique des dossiers en JSON non typé » — la garde Zod à l'écriture.
 *   - validerEntreeHistorique : refuse entrée incomplète, champ inconnu
 *     (schéma .strict()), types inattendus ;
 *   - parserHistorique : tolérant — entrées vénérables atypiques préservées
 *     (un PATCH qui réécrit l'historique ne doit jamais effacer l'ancien) ;
 *   - serialiserHistorique : refuse non-tableau / éléments non-objet.
 */

import { describe, it, expect } from 'vitest';
import {
  validerEntreeHistorique,
  parserHistorique,
  serialiserHistorique,
  HistoriqueInvalideError,
} from './historique-dossier';

describe('validerEntreeHistorique — garde Zod stricte à l écriture', () => {
  it('accepte l entrée canonique minimale {date, statut, commentaire}', () => {
    const entree = validerEntreeHistorique({
      date: '2026-12-01T10:00:00.000Z',
      statut: 'RECU',
      commentaire: 'Dossier créé manuellement',
    });
    expect(entree.statut).toBe('RECU');
  });

  it('accepte les champs connus du writer Kanban (statutPrecedent, userId)', () => {
    const entree = validerEntreeHistorique({
      date: '2026-12-01T10:00:00.000Z',
      statut: 'EN_ANALYSE',
      statutPrecedent: 'RECU',
      commentaire: 'Changement via Kanban',
      userId: 'u-1',
    });
    expect(entree.statutPrecedent).toBe('RECU');
    expect(entree.userId).toBe('u-1');
  });

  it('refuse un champ manquant (statut absent)', () => {
    expect(() =>
      validerEntreeHistorique({ date: '2026-12-01T10:00:00.000Z', commentaire: 'x' }),
    ).toThrow(HistoriqueInvalideError);
  });

  it('refuse un champ INCONNU (ancienne forme déviante {action, utilisateur, details})', () => {
    expect(() =>
      validerEntreeHistorique({
        date: '2026-12-01T10:00:00.000Z',
        action: 'IMPORT_SAGE',
        utilisateur: 'Import SAGE Comptabilité',
        details: 'MontantPaye: 100',
      }),
    ).toThrow(HistoriqueInvalideError);
  });
});

describe('parserHistorique — tolérance sur le vénérable', () => {
  it('retourne [] pour null, vide, JSON corrompu ou non-tableau', () => {
    expect(parserHistorique(null)).toEqual([]);
    expect(parserHistorique(undefined)).toEqual([]);
    expect(parserHistorique('')).toEqual([]);
    expect(parserHistorique('not json {')).toEqual([]);
    expect(parserHistorique('{"statut":"RECU"}')).toEqual([]);
  });

  it('PRÉSERVE les entrées vénérables atypiques (aucune perte au re-merge)', () => {
    const legacy = JSON.stringify([
      { date: '2026-06-01T00:00:00.000Z', action: 'IMPORT_SAGE', utilisateur: 'x', details: 'y' },
      { date: '2026-06-02T00:00:00.000Z', statut: 'RECU', commentaire: 'ok' },
    ]);
    const parsed = parserHistorique(legacy);
    expect(parsed).toHaveLength(2); // les deux entrées restent présentes
    expect(parsed[0]).toHaveProperty('action', 'IMPORT_SAGE');
  });
});

describe('serialiserHistorique — sérialisation structurée', () => {
  it('sérialise un tableau d objets (entrées déjà validées)', () => {
    const json = serialiserHistorique([
      validerEntreeHistorique({ date: '2026-12-01T10:00:00.000Z', statut: 'RECU', commentaire: 'a' }),
    ]);
    expect(JSON.parse(json)).toHaveLength(1);
  });

  it('refuse non-tableau et éléments non-objet', () => {
    expect(() => serialiserHistorique('RECU' as unknown as unknown[])).toThrow(HistoriqueInvalideError);
    expect(() => serialiserHistorique([42] as unknown as unknown[])).toThrow(HistoriqueInvalideError);
    expect(() => serialiserHistorique([null] as unknown as unknown[])).toThrow(HistoriqueInvalideError);
  });
});
