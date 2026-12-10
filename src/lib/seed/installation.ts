/**
 * ARC-01 — Procédure d'installation (SEED uniquement, aucun DDL runtime).
 *
 * Extrait de l'ancienne route /api/setup (996 lignes) : le DDL inline
 * (CREATE_TABLES_SQL, FOREIGN_KEYS_SQL, ALTER TABLE de rattrapage) est
 * SUPPRIMÉ — le schéma a une source unique, les migrations Prisma
 * (`prisma migrate deploy`). Les colonnes anti brute-force (failedAttempts,
 * lockoutUntil) sont présentes dans la migration baseline.
 *
 * Ce module ne conserve que :
 *   - la migration de DONNÉES idempotente du budgetUtilise (recalcul depuis
 *     les appels de fonds — correction de désynchronisation antérieure à P2,
 *     à ne pas confondre avec une modification structurelle) ;
 *   - la migration des emails vers SEED_EMAIL_DOMAIN (défaut @innova.mg ;
 *     précédents @smartflow.mg puis @suivisante.mg — procédure :
 *     docs/migration-domaine-emails.md) ;
 *   - le seed de démonstration des référentiels et données SANS compte
 *     (sociétés, barèmes, prestataires, assurés, gestionnaires, contrats,
 *     appels de fonds).
 *
 * P0 « Retirer les comptes de démonstration de l'endpoint setup » : ce
 * module ne crée JAMAIS de compte utilisateur — aucun mot de passe connu ne
 * peut naître d'un appel de l'endpoint. Les dossiers et commentaires de
 * démonstration, qui exigent un créateur (clé étrangère Utilisateur), sont
 * créés uniquement par les outils d'exploitation gardiennés
 * (prisma/seed-demo.ts avec SEED_DEMO=OUI, scripts/reset_seed.mjs avec
 * confirmation PURGE) après création individualisée des comptes.
 *
 * Idempotent : si des utilisateurs existent déjà, le seed est sauté (les
 * mots de passe ne sont JAMAIS réinitialisés) et la réponse indique une
 * base déjà initialisée.
 */

import { db } from '@/lib/db';
import {
  BAREMES_DATA,
  GESTIONNAIRES_DATA,
  NOMS_MALAGASY,
  PRENOMS_MALAGASY,
  PRESTATAIRES_DATA,
  PRESTATAIRES_EXTRA_DATA,
  SOCIETES_DATA,
  generateNSS,
  randomDate,
  randomFloat,
  randomInt,
  randomItem,
} from './donnees-demo';

export interface ReponseInstallation {
  success: boolean;
  message?: string;
  error?: string;
  users?: number;
  migrated?: number;
  details: string[];
}

export async function executerInstallation(): Promise<ReponseInstallation> {
  const log: string[] = [];

  try {
    // ── Migration de DONNÉES : rattrapage budgetUtilise ──
    // Idempotente et purement data (aucun DDL) : recalcule le champ cache
    // depuis les appels de fonds réels. P2 « source de vérité unique » :
    // même règle que budget-contrats.ts — seuls les appels NON annulés
    // consomment le budget (BIZ-6).
    try {
      await db.$executeRaw`
        UPDATE "Contrat" c
        SET "budgetUtilise" = COALESCE(
          (SELECT SUM(a."montant") FROM "AppelDeFonds" a WHERE a."contratId" = c.id AND a."statut" != 'ANNULE'),
          0
        )
        WHERE c."budgetUtilise" IS NULL
           OR c."budgetUtilise" != COALESCE(
             (SELECT SUM(a."montant") FROM "AppelDeFonds" a WHERE a."contratId" = c.id AND a."statut" != 'ANNULE'),
             0
           )
      `;
      log.push('Migration budgetUtilise : valeurs recalculées depuis les appels de fonds (hors annulés)');
    } catch (e: unknown) {
      console.warn(`[SETUP] Migration budgetUtilise (non bloquant): ${e instanceof Error ? e.message.slice(0, 120) : e}`);
    }

    // ── Migration des emails (démo) ──
    // Domaine cible paramétrable via SEED_EMAIL_DOMAIN (défaut : innova.mg
    // depuis la bascule des identifiants de décembre 2026). Une bascule de
    // domaine exige au préalable que le nouveau domaine soit vérifié chez le
    // fournisseur d'emails (Resend) — procédure complète :
    // docs/migration-domaine-emails.md.
    const newDomain = process.env.SEED_EMAIL_DOMAIN?.trim() || 'innova.mg';
    // Domaines source connus : les anciens smartflow.mg (ARC-01) et
    // suivisante.mg (bascule décembre 2026) — sauf si le domaine cible EST
    // l'un d'eux (retour arrière explicite). Idempotence : ré-exécuter avec
    // le même domaine ne réécrit rien — les emails déjà au domaine cible
    // sont ignorés.
    const anciensDomaines =
      newDomain === 'suivisante.mg' ? ['smartflow.mg'] : ['smartflow.mg', 'suivisante.mg'];
    let emailsMigrés = 0;
    for (const ancien of anciensDomaines) {
      const oldUsers = await db.utilisateur.findMany({
        where: { email: { endsWith: `@${ancien}` } },
      });
      for (const u of oldUsers) {
        // Remplacement du seul suffixe @ancien — sûr même pour une donnée
        // incohérente : si le suffixe ne correspond pas, l'email est ignoré.
        const newEmail = u.email.replace(new RegExp(`@${ancien}$`), `@${newDomain}`);
        if (newEmail === u.email) continue;
        await db.utilisateur.update({ where: { id: u.id }, data: { email: newEmail } });
        log.push(`Email migré: ${u.email} → ${newEmail}`);
        emailsMigrés += 1;
      }
    }

    // Si des utilisateurs existent déjà, on ne touche PAS aux mots de passe.
    // Le setup ne doit réinitialiser les mdp qu'à la création initiale.
    const existingUsers = await db.utilisateur.count();
    if (existingUsers > 0) {
      return {
        success: true,
        message: 'Base de données déjà initialisée — données conservées',
        users: existingUsers,
        migrated: emailsMigrés,
        details: log,
      };
    }

    // P0 : AUCUN compte utilisateur n'est créé ici — voir l'en-tête du
    // module (création individualisée exigée ; aucun mot de passe connu).

    // 1. Sociétés
    const societes: Record<string, string> = {};
    for (const nom of SOCIETES_DATA) {
      const s = await db.societe.create({ data: { nom } });
      societes[nom] = s.id;
    }
    log.push(`${SOCIETES_DATA.length} sociétés créées`);

    // 2. Barèmes
    let baremeCount = 0;
    for (const societeId of Object.values(societes)) {
      for (const b of BAREMES_DATA) {
        const tauxVariation = b.tauxCouverture + randomInt(-10, 10);
        const plafondVariation = Math.round(b.plafond * (0.8 + Math.random() * 0.4));
        await db.bareme.create({
          data: {
            societeId,
            prestation: b.prestation,
            tauxCouverture: Math.max(30, Math.min(100, tauxVariation)),
            plafond: plafondVariation,
            description: b.description,
            active: true,
          },
        });
        baremeCount++;
      }
    }
    log.push(`${baremeCount} barèmes créés`);

    // 3. Prestataires
    const prestatairesMap: Record<string, string> = {};
    for (const p of PRESTATAIRES_DATA) {
      const created = await db.prestataire.create({ data: p });
      prestatairesMap[p.nom] = created.id;
    }
    for (const p of PRESTATAIRES_EXTRA_DATA) {
      const created = await db.prestataire.create({ data: p });
      prestatairesMap[p.nom] = created.id;
    }
    log.push(`${PRESTATAIRES_DATA.length + PRESTATAIRES_EXTRA_DATA.length} prestataires créés`);

    // 4. Assurés
    const assuresBySociete: Record<string, string[]> = {};
    let assureCount = 0;
    for (const [nomSociete, societeId] of Object.entries(societes)) {
      const nbAssures = randomInt(3, 6);
      assuresBySociete[societeId] = [];
      for (let a = 0; a < nbAssures; a++) {
        const nss = generateNSS();
        const prenom = randomItem(NOMS_MALAGASY);
        const nomFamille = randomItem(PRENOMS_MALAGASY);
        const assure = await db.assure.create({
          data: {
            societeId,
            nom: nomFamille,
            prenom,
            nSS: nss,
            dateNaissance: randomDate(new Date('1960-01-01'), new Date('2000-12-31')),
            sexe: Math.random() > 0.5 ? 'M' : 'F',
            telephone: `034 ${randomInt(10, 99)} ${randomInt(100, 999)} ${randomInt(10, 99)}`,
            email: `${prenom.toLowerCase()}.${nomFamille.toLowerCase().slice(0, 6)}@${nomSociete.toLowerCase().replace(/[^a-z]/g, '').slice(0, 8)}.mg`,
            adresse: 'Antananarivo, Madagascar',
            actif: true,
          },
        });
        assuresBySociete[societeId].push(assure.id);
        assureCount++;
      }
    }
    log.push(`${assureCount} assurés créés`);

    // 5. Gestionnaires
    const gestionnaires: Record<string, { id: string; service: string }> = {};
    for (const g of GESTIONNAIRES_DATA) {
      const created = await db.gestionnaire.create({ data: g });
      gestionnaires[g.nom] = { id: created.id, service: g.service };
    }
    log.push(`${GESTIONNAIRES_DATA.length} gestionnaires créés`);

    // 6. Contrats
    const contrats: string[] = [];
    for (const [nom, societeId] of Object.entries(societes)) {
      const budget = randomFloat(50_000_000, 500_000_000);
      const contrat = await db.contrat.create({
        data: {
          societeId,
          reference: `CTR-${nom.slice(0, 4).toUpperCase().replace(/[^A-Z]/g, '')}-2026`,
          budgetAnnuel: budget,
          budgetUtilise: randomFloat(budget * 0.1, budget * 0.7),
          dateDebut: new Date('2026-01-01'),
          dateFin: new Date('2026-12-31'),
          statut: 'ACTIF',
        },
      });
      contrats.push(contrat.id);
    }
    log.push(`${contrats.length} contrats créés`);

    // 7. Appels de fonds
    let appelCount = 0;
    for (const contratId of contrats.slice(0, 8)) {
      const nbAppels = randomInt(1, 4);
      for (let i = 0; i < nbAppels; i++) {
        const estRegle = Math.random() > 0.3;
        await db.appelDeFonds.create({
          data: {
            contratId,
            montant: randomFloat(2_000_000, 30_000_000),
            dateAppel: randomDate(new Date('2026-01-15'), new Date('2026-06-15')),
            datePaiement: estRegle ? randomDate(new Date('2026-02-01'), new Date('2026-06-25')) : null,
            reference: estRegle ? `PAIE-${randomInt(1000, 9999)}` : null,
            statut: estRegle ? 'REGLE' : 'EN_ATTENTE',
            observations: Math.random() > 0.7 ? 'Appel urgent pour renflouement' : null,
          },
        });
        appelCount++;
      }
    }
    log.push(`${appelCount} appels de fonds créés`);

    // P0 : les dossiers et commentaires de démonstration EXIGEANT un créateur
    // (clé étrangère Utilisateur) et le setup ne créant aucun compte, ils ne
    // relèvent pas de l'installation : ils sont fournis par les outils
    // d'exploitation gardiennés après création individualisée des comptes
    // (prisma/seed-demo.ts — SEED_DEMO=OUI ; scripts/reset_seed.mjs — PURGE).
    log.push(
      'Dossiers et commentaires de démonstration ignorés — création individualisée des comptes exigée',
    );

    return {
      success: true,
      message: 'Référentiels et données de démonstration créés — aucun compte par défaut (création individualisée exigée)',
      details: log,
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Erreur lors de l\'initialisation';
    console.error('[SETUP] Erreur:', error);
    return {
      success: false,
      error: msg,
      details: log,
    };
  }
}
