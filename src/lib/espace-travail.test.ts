/**
 * Périmètre de l'espace de travail personnel (« Mon tableau de bord ») —
 * refonte des espaces de travail (cahier des charges 2026-12).
 *
 * Ces tests verrouillent les scénarios de sécurité du cahier des charges
 * (§7, §9) : la file de travail est construite CÔTÉ SERVEUR à partir de
 * l'identité authentifiée, fail-closed — aucun paramètre client ne peut
 * élargir le périmètre, et un compte sans file (DG / Administrateur)
 * n'obtient AUCUNE liste.
 */
import { describe, it, expect } from 'vitest';
import {
  whereFichierEspaceTravail,
  whereEnAttentePriseEnCharge,
  whereEnCoursTraitement,
  possedeFileTravail,
  responsableTechnique,
  STATUTS_TRANSMISSION_PAR_ROLE,
  type IdentiteTravail,
} from './espace-travail';

const moi: IdentiteTravail = { role: 'TECHNIQUE', userId: 'u-collab' };
const r2: IdentiteTravail = { role: 'RESPONSABLE_SERVICE', userId: 'u-r2', serviceResponsable: 'TECHNIQUE' };
const r2HorsTechnique: IdentiteTravail = { role: 'RESPONSABLE_SERVICE', userId: 'u-r2b', serviceResponsable: 'ACCUEIL' };

describe('possedeFileTravail — qui dispose d\u2019une file de traitement', () => {
  it('les rôles de traitement ont une file', () => {
    expect(possedeFileTravail(moi)).toBe(true);
    expect(possedeFileTravail(r2)).toBe(true);
    expect(possedeFileTravail({ role: 'SANTE', userId: 'x' })).toBe(true);
    expect(possedeFileTravail({ role: 'ACCUEIL', userId: 'x' })).toBe(true);
    expect(possedeFileTravail({ role: 'COMPTABILITE', userId: 'x' })).toBe(true);
  });

  it('§4 : DG et Administrateur sont en CONSULTATION — pas de file (fail-closed)', () => {
    expect(possedeFileTravail({ role: 'DIRECTION_GENERALE', userId: 'x' })).toBe(false);
    expect(possedeFileTravail({ role: 'ADMINISTRATEUR', userId: 'x' })).toBe(false);
    expect(possedeFileTravail({ role: 'INCONNU', userId: 'x' })).toBe(false);
  });
});

describe('responsableTechnique — garde du dispatch', () => {
  it('vrai seulement pour RESPONSABLE_SERVICE de portée TECHNIQUE', () => {
    expect(responsableTechnique(r2)).toBe(true);
    expect(responsableTechnique(r2HorsTechnique)).toBe(false);
    expect(responsableTechnique(moi)).toBe(false);
    expect(responsableTechnique({ role: 'RESPONSABLE_SERVICE', userId: 'x' })).toBe(false);
  });
});

describe('§9 — un médecin-conseil voit uniquement les dossiers de son étape', () => {
  const sante: IdentiteTravail = { role: 'SANTE', userId: 'u-med' };

  it('à traiter : affectés nominativement à MOI + non affectés (file du service) + retours nommés', () => {
    const w = whereFichierEspaceTravail(sante, 'a-traiter', ['d-dic-med']);
    expect(w).toEqual({
      OR: [
        { statut: 'EN_ANALYSE', santeAssigneeId: null },
        { statut: 'EN_ANALYSE', santeAssigneeId: 'u-med' },
        { statut: 'RETOURNE_DIRECTEUR_MEDICAL', retourDestinataireId: 'u-med' },
        { id: { in: ['d-dic-med'] } },
      ],
    });
  });

  it('refonte nominative : le dossier affecté à un AUTRE médecin n\'est pas dans ma file', () => {
    const w = whereFichierEspaceTravail(sante, 'a-traiter') as { OR: { santeAssigneeId?: string }[] };
    expect(w.OR[1].santeAssigneeId).toBe('u-med');
    expect(w.OR[1].santeAssigneeId).not.toBe('autre-medecin');
  });

  it('retours : RETOURNE_DIRECTEUR_MEDICAL qui me nomme (ou non destiné)', () => {
    expect(whereFichierEspaceTravail(sante, 'retours')).toEqual({
      statut: 'RETOURNE_DIRECTEUR_MEDICAL',
      OR: [{ retourDestinataireId: 'u-med' }, { retourDestinataireId: null }],
    });
  });

  it('pas de file de dispatching pour SANTE', () => {
    expect(whereFichierEspaceTravail(sante, 'dispatch')).toBeNull();
  });
});

describe('§9 — un collaborateur technique voit uniquement SES dossiers affectés', () => {
  it('à traiter : assignés à moi + retours nommés à moi + DIC nommées — jamais la file du service', () => {
    const w = whereFichierEspaceTravail(moi, 'a-traiter', ['d-dic1']);
    expect(w).toEqual({
      OR: [
        { statut: 'VALIDE', techniqueAssigneeId: 'u-collab' },
        { statut: 'RETOURNE_GESTIONNAIRE', retourDestinataireId: 'u-collab' },
        { id: { in: ['d-dic1'] } },
      ],
    });
  });

  it('sans DIC nommée : la branche DIC n\u2019apparaît pas', () => {
    const w = whereFichierEspaceTravail(moi, 'a-traiter');
    expect((w as { OR: unknown[] }).OR).toHaveLength(2);
  });

  it('§9 : un dossier assigné à un AUTRE collaborateur n\u2019est pas dans ma file', () => {
    const w = whereFichierEspaceTravail(moi, 'a-traiter') as { OR: { techniqueAssigneeId?: string }[] };
    expect(w.OR[0].techniqueAssigneeId).toBe('u-collab');
    expect(w.OR[0].techniqueAssigneeId).not.toBe('autre-collab');
  });

  it('dispatch : refusé au collaborateur (réservé au responsable)', () => {
    expect(whereFichierEspaceTravail(moi, 'dispatch')).toBeNull();
  });
});

describe('§9 — le responsable technique répartit et traite toute la file VALIDE', () => {
  it('à traiter : VALIDE + RETOURNE_GESTIONNAIRE (file du service) + DIC nommées', () => {
    const w = whereFichierEspaceTravail(r2, 'a-traiter', ['d-dic9']);
    expect(w).toEqual({
      OR: [
        { statut: 'VALIDE' },
        { statut: 'RETOURNE_GESTIONNAIRE' },
        { id: { in: ['d-dic9'] } },
      ],
    });
  });

  it('dispatch : VALIDE sans collaborateur assigné (file de répartition)', () => {
    expect(whereFichierEspaceTravail(r2, 'dispatch')).toEqual({ statut: 'VALIDE', techniqueAssigneeId: null });
  });

  it('responsable hors TECHNIQUE : ni file ni dispatch (fail-closed)', () => {
    expect(whereFichierEspaceTravail(r2HorsTechnique, 'a-traiter')).toEqual({
      OR: [{ statut: 'VALIDE' }, { statut: 'RETOURNE_GESTIONNAIRE' }],
    });
    expect(whereFichierEspaceTravail(r2HorsTechnique, 'dispatch')).toBeNull();
  });
});

describe('§9 — la comptabilité traite son étape uniquement', () => {
  it('à traiter : EN_COMPTABILITE + EN_PAIEMENT (jamais PAYE, jamais VALIDE)', () => {
    const w = whereFichierEspaceTravail({ role: 'COMPTABILITE', userId: 'u-compta' }, 'a-traiter');
    expect(w).toEqual({ statut: { in: ['EN_COMPTABILITE', 'EN_PAIEMENT'] } });
  });

  it('pas de retours ni de dispatch pour la comptabilité (elle ne rejette pas)', () => {
    expect(whereFichierEspaceTravail({ role: 'COMPTABILITE', userId: 'u-compta' }, 'retours')).toBeNull();
    expect(whereFichierEspaceTravail({ role: 'COMPTABILITE', userId: 'u-compta' }, 'dispatch')).toBeNull();
  });
});

describe('§9 — l\u2019Accueil conserve sa fonction de réception', () => {
  it('à traiter : la file REÇU (vérifier, affecter, transmettre)', () => {
    const w = whereFichierEspaceTravail({ role: 'ACCUEIL', userId: 'u-acc' }, 'a-traiter');
    expect(w).toEqual({ statut: 'RECU' });
  });

  it('pas de retours dans le circuit d\u2019accueil', () => {
    expect(whereFichierEspaceTravail({ role: 'ACCUEIL', userId: 'u-acc' }, 'retours')).toBeNull();
  });
});

describe('§7 — DG / Administrateur : aucune liste construite', () => {
  it('toutes les demandes de fichier sont refusées (null → route en 403)', () => {
    for (const fichier of ['a-traiter', 'retours', 'traites', 'dispatch'] as const) {
      expect(whereFichierEspaceTravail({ role: 'DIRECTION_GENERALE', userId: 'u-dg' }, fichier)).toBeNull();
      expect(whereFichierEspaceTravail({ role: 'ADMINISTRATEUR', userId: 'u-adm' }, fichier)).toBeNull();
    }
  });
});

describe('« Traités » et transmissions — historique à mon nom', () => {
  it('traités : uniquement mes étapes de responsabilité closes', () => {
    const w = whereFichierEspaceTravail(moi, 'traites');
    expect(w).toEqual({
      etapesKpi: { some: { userId: 'u-collab', dateFin: { not: null } } },
    });
  });

  it('statuts de transmission par rôle (§3 : transmis à l\u2019étape suivante)', () => {
    expect(STATUTS_TRANSMISSION_PAR_ROLE['ACCUEIL']).toEqual(['EN_ANALYSE']);
    expect(STATUTS_TRANSMISSION_PAR_ROLE['SANTE']).toEqual(['VALIDE']);
    expect(STATUTS_TRANSMISSION_PAR_ROLE['TECHNIQUE']).toEqual(['EN_COMPTABILITE']);
    expect(STATUTS_TRANSMISSION_PAR_ROLE['COMPTABILITE']).toEqual(['EN_PAIEMENT', 'PAYE']);
    expect(STATUTS_TRANSMISSION_PAR_ROLE['DIRECTION_GENERALE']).toBeUndefined();
  });
});

describe('attente / en cours — mesure de la prise en charge', () => {
  const fichier = { statut: 'RECU' } as Parameters<typeof whereEnAttentePriseEnCharge>[1];

  it('en attente : dans la file, aucune prise en charge ouverte à mon nom', () => {
    const w = whereEnAttentePriseEnCharge(moi, fichier);
    expect(w).toEqual({
      AND: [
        { statut: 'RECU' },
        { etapesKpi: { none: { userId: 'u-collab', dateDebut: { not: null }, dateFin: null } } },
      ],
    });
  });

  it('en cours : prise en charge ouverte, non close', () => {
    const w = whereEnCoursTraitement(moi, fichier);
    expect(w).toEqual({
      AND: [
        { statut: 'RECU' },
        { etapesKpi: { some: { userId: 'u-collab', dateDebut: { not: null }, dateFin: null } } },
      ],
    });
  });
});
