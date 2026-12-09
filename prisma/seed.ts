import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { PARENT_TYPES, ALL_SOUS_TYPES } from '../src/lib/prestations';
import { statutFacture, repartir } from './lib-seed-demo';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

const TYPES_DOSSIER = [...ALL_SOUS_TYPES];
const STATUTS = ['RECU', 'EN_ANALYSE', 'VALIDE', 'EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE', 'REJETE'];
const MOYENS_PAIEMENT = ['VIREMENT', 'CHEQUE', 'ESPECES'];
const OBSERVATIONS = [
  'Urgence prise en charge', 'Dossier prioritaire', 'A vérifier avec la mutuelle',
  'Réclamation client en cours', 'Deuxième avis médical requis', '',
  '', '', '', '', '',
];
const NOMS_MALAGASY = [
  'Rakoto', 'Rasoa', 'Andry', 'Faly', 'Naina', 'Hery', 'Tiana', 'Mialy',
  'Jean', 'Marie', 'Pierre', 'Aline', 'Claude', 'Nirina', 'Haingo',
  'Tahiry', 'Sitraka', 'Lova', 'Fenitra', 'Ony',
];
const PRENOMS_MALAGASY = [
  'Rakotonirina', 'Rasoanaivo', 'Andrianjaka', 'Randriamanalina', 'Rakotomanga',
  'Andriamananjara', 'Rasolofomanana', 'Rakotobe', 'Andrianarisoa', 'Ramiandrisoa',
];

// Prestataires médicaux structurés
const PRESTATAIRES_DATA = [
  { nom: 'Clinique Sainte Marie', type: 'CLINIQUE', telephone: '032 12 345 67', email: 'contact@clinique-saintemarie.mg', adresse: 'Lot VJ 34 Antanimena, Antananarivo', nif: '4001234567', stat: '6512 311 2002 02345', statutJuridique: 'SARL' },
  { nom: 'Hôpital Principal', type: 'HOPITAL', telephone: '020 22 345 67', email: 'info@hopital-principal.mg', adresse: 'Avenue de l\'Indépendance, Antananarivo', nif: '4002345678', stat: '6512 311 2001 01234', statutJuridique: 'SA' },
  { nom: 'Centre Médical Albert', type: 'CABINET_MEDICAL', telephone: '034 56 789 01', email: 'rdv@cm-albert.mg', adresse: 'Anosy, Antananarivo', nif: '4003456789', stat: '6512 311 2006 06789', statutJuridique: 'SARL' },
  { nom: 'Pharmacie Centrale', type: 'PHARMACIE', telephone: '020 22 456 78', email: 'commande@pharmacie-centrale.mg', adresse: 'Place Behorizy, Antananarivo', nif: '4004567890', stat: '6512 311 2003 03456', statutJuridique: 'SARL' },
  { nom: 'Cabinet Dentaire Blanc', type: 'DENTAIRE', telephone: '033 67 890 12', email: 'blanc.dental@gmail.com', adresse: 'Analakely, Antananarivo', nif: '4005678901', stat: '6512 311 2005 05678', statutJuridique: 'EI' },
  { nom: 'Laboratoire BioMad', type: 'LABORATOIRE', telephone: '020 22 567 89', email: 'lab@biomad.mg', adresse: 'Isotry, Antananarivo', nif: '4006789012', stat: '6512 311 2004 04567', statutJuridique: 'SUARL' },
  { nom: 'Centre Optique Vision Plus', type: 'OPTICIEN', telephone: '034 78 901 23', email: 'visionplus@optique.mg', adresse: 'Tana Water Front, Antananarivo', nif: '4007890123', stat: '6512 311 2007 07890', statutJuridique: 'SARL' },
  { nom: 'Maternité Fleur de Vie', type: 'CLINIQUE', telephone: '020 24 678 90', email: 'maternite@fleurdevie.mg', adresse: 'Ampefiloha, Antananarivo', nif: '4008901234', stat: '6512 311 2008 08901', statutJuridique: 'ONG' },
  { nom: 'Hôpital Militaire', type: 'HOPITAL', telephone: '020 22 789 01', email: 'admin@hopital-militaire.mg', adresse: 'Soarano, Antananarivo', nif: '4009012345', stat: '6512 311 2009 09012', statutJuridique: 'Établissement public' },
  { nom: 'Policlinique du Nord', type: 'CLINIQUE', telephone: '032 89 012 34', email: 'contact@policlinique-nord.mg', adresse: 'Antsahamarina, Antananarivo', nif: '4010123456', stat: '6512 311 2010 10123', statutJuridique: 'SARL' },
];

// Barèmes par prestation (taux et plafonds) — uses parent types
const BAREMES_DATA = [
  { prestation: 'HOSPITALISATION', tauxCouverture: 80, plafond: 5_000_000, description: 'Prise en charge hospitalisation complète' },
  { prestation: 'CONSULTATION', tauxCouverture: 70, plafond: 100_000, description: 'Consultation médicale générale ou spécialisée' },
  { prestation: 'EXAMEN', tauxCouverture: 75, plafond: 500_000, description: 'Examens de laboratoire et imagerie' },
  { prestation: 'ACCOUCHEMENT', tauxCouverture: 85, plafond: 3_000_000, description: 'Suivi de grossesse et accouchement' },
  { prestation: 'IMAGERIE', tauxCouverture: 70, plafond: 400_000, description: 'Imagerie médicale' },
  { prestation: 'OPTIQUE', tauxCouverture: 50, plafond: 250_000, description: 'Lunettes et lentilles correctrices' },
  { prestation: 'PHARMACIE', tauxCouverture: 60, plafond: 200_000, description: 'Médicaments sur ordonnance' },
  { prestation: 'DENTAIRES', tauxCouverture: 60, plafond: 300_000, description: 'Soins dentaires courants et prothèses' },
];

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randomFloat(min: number, max: number) {
  return Math.round((Math.random() * (max - min) + min) * 100) / 100;
}

function randomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomDate(start: Date, end: Date): Date {
  return new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime()));
}

function generateNumeroDossier(index: number): string {
  return `DOS-2026-${String(index).padStart(6, '0')}`;
}

function generateNSS(): string {
  return `SS-${randomInt(100000, 999999)}`;
}

async function main() {
  console.log('🌱 Début du seeding Suivi Santé...');
  // IDEMPOTENCE : chaque bloc vérifie l'existence AVANT de créer — le seed
  // peut être relancé sans dupliquer les données ni violer les contraintes
  // uniques (sociétés/prestataires nomNormalise, NSS, numeroDossier,
  // (societeId, prestation, version)). Les données existantes ne sont jamais
  // supprimées ni écrasées.

  // ── 1. Utilisateurs démo ──
  const passwordHash = await hash('SuiviSante@2026', 10);
  const utilisateursData = [
    { email: 'admin@suivisante.mg', nom: 'Administrateur Système', password: passwordHash, role: 'ADMINISTRATEUR' },
    { email: 'accueil@suivisante.mg', nom: 'Ravao Andrianjaka', password: passwordHash, role: 'ACCUEIL' },
    { email: 'technique@suivisante.mg', nom: 'Jean-Pierre Rakoto', password: passwordHash, role: 'TECHNIQUE' },
    { email: 'compta@suivisante.mg', nom: 'Marie Rasoa', password: passwordHash, role: 'COMPTABILITE' },
    { email: 'utilisateur@suivisante.mg', nom: 'Andry Faly', password: passwordHash, role: 'SANTE' },
    { email: 'sante@suivisante.mg', nom: 'Dr. Nahitra Raza', password: passwordHash, role: 'SANTE' },
    // Portail Prestataire : l'e-mail du compte = e-mail de la fiche Prestataire
    // « Clinique Sainte Marie » (liaison serveur par e-mail).
    { email: 'contact@clinique-saintemarie.mg', nom: 'Clinique Sainte Marie', password: passwordHash, role: 'PRESTATAIRE' },
  ];

  for (const u of utilisateursData) {
    await db.utilisateur.upsert({
      where: { email: u.email },
      update: {},
      create: u,
    });
  }
  console.log(`  ✅ ${utilisateursData.length} utilisateurs démo créés`);

  // ── 2. Sociétés ──
  // Recherche par nom exact AVANT création : l'ancien upsert (where id = slug,
  // create id = aléatoire) ne retrouvait jamais ses propres lignes et créait
  // des doublons à chaque relance. nomNormalise alimente l'unicité insensible
  // à la casse/accents (migration 20261029100000).
  const societesData = [
    'TELMA Madagascar', 'JIRAMA', 'Airtel Madagascar', 'BOA Madagascar',
    'BNI Madagascar', 'Société Générale MDG', 'Total Energies MDG',
    'Shopee Madagascar', 'Coca Cola MAD', 'Colas Madagascar',
    'Orange Madagascar', 'Henkel Madagascar', 'Groupe Filatex',
    'SIFOR Madagascar', 'Banque de l\'Océan Indien',
  ];

  const normaliserNomSeed = (nom: string) => nom
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  const societes: Record<string, string> = {};
  for (const nom of societesData) {
    let s = await db.societe.findFirst({ where: { OR: [{ nom }, { nomNormalise: normaliserNomSeed(nom) }] } });
    if (!s) {
      s = await db.societe.create({ data: { nom, nomNormalise: normaliserNomSeed(nom) || null, actif: true } });
    }
    societes[nom] = s.id;
  }
  console.log(`  ✅ ${societesData.length} sociétés assurées (créées ou déjà présentes)`);

  // ── 3. Barèmes (liés aux sociétés) ──
  // Unicité (societeId, prestation, version) : on ne crée que les barèmes
  // version 1 absents — une relance ne duplique rien.
  let baremeCount = 0;
  const societeIds = Object.values(societes);
  for (const societeId of societeIds) {
    for (const b of BAREMES_DATA) {
      const existant = await db.bareme.findFirst({
        where: { societeId, prestation: b.prestation, version: 1 },
      });
      if (existant) continue;
      // Variations aléatoires des taux par société (±10%)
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
  console.log(`  ✅ ${baremeCount} barèmes créés (${BAREMES_DATA.length} prestations × ${societesData.length} sociétés — absents uniquement)`);

  // ── 4. Prestataires médicaux ──
  // Recherche par nom normalisé AVANT création (même raison que les sociétés :
  // l'ancien upsert créait des doublons à chaque relance).
  const prestatairesMap: Record<string, string> = {};
  for (const p of PRESTATAIRES_DATA) {
    const nomNormalise = normaliserNomSeed(p.nom);
    let created = await db.prestataire.findFirst({ where: { OR: [{ nom: p.nom }, { nomNormalise }] } });
    if (!created) {
      created = await db.prestataire.create({ data: { ...p, nomNormalise } });
    }
    prestatairesMap[p.nom] = created.id;
  }
  // Ajouter quelques prestataires supplémentaires (si absents)
  const prestatairesExtra = [
    { nom: 'Hôpital Andrianarisoa', type: 'HOPITAL', telephone: '020 23 456 78', email: 'contact@hopital-andria.mg', adresse: 'Ambohimanarina', nif: '4011234567' },
    { nom: 'Pharmacie du Centre', type: 'PHARMACIE', telephone: '020 22 345 67', email: 'info@pharmacie-centre.mg', adresse: 'Ankatso', nif: '4012345678' },
    { nom: 'Labo Analyses Plus', type: 'LABORATOIRE', telephone: '034 12 345 67', email: 'lab@analysesplus.mg', adresse: 'Mahamasina', nif: '4013456789' },
  ];
  for (const p of prestatairesExtra) {
    const nomNormalise = normaliserNomSeed(p.nom);
    const existant = await db.prestataire.findFirst({ where: { OR: [{ nom: p.nom }, { nomNormalise }] } });
    if (existant) {
      prestatairesMap[p.nom] = existant.id;
      continue;
    }
    const created = await db.prestataire.create({ data: { ...p, nomNormalise } });
    prestatairesMap[p.nom] = created.id;
  }
  console.log(`  ✅ ${PRESTATAIRES_DATA.length + prestatairesExtra.length} prestataires assurés`);

  // ── 5. Assurés (3-5 par société) ──
  // Une société qui a déjà des assurés est laissée telle quelle (aucune
  // donnée existante n'est complétée ni dupliquée).
  const assuresBySociete: Record<string, string[]> = {};
  let assureCount = 0;
  for (const [nomSociete, societeId] of Object.entries(societes)) {
    const dejaLa = await db.assure.count({ where: { societeId } });
    if (dejaLa > 0) {
      assuresBySociete[societeId] = (await db.assure.findMany({ where: { societeId }, select: { id: true } })).map((a) => a.id);
      continue;
    }
    const nbAssures = randomInt(3, 6);
    assuresBySociete[societeId] = [];
    for (let a = 0; a < nbAssures; a++) {
      const nss = generateNSS();
      const prenom = randomItem(NOMS_MALAGASY);
      const nomFamille = randomItem(PRENOMS_MALAGASY);
      const matricule = `MAT-${nss.slice(-6)}`;
      const codeFamille = `FAM-${nss.slice(-8)}`;
      const assure = await db.assure.create({
        data: {
          societeId,
          nom: nomFamille,
          prenom,
          nSS: nss,
          // Cartographie réception : le matricule patient est l'identification
          // secondaire du dossier RD — posé dès la création de l'assuré.
          matricule,
          typeBeneficiaire: 'ASSURE',
          codeFamille,
          dateNaissance: randomDate(new Date('1960-01-01'), new Date('2000-12-31')),
          sexe: Math.random() > 0.5 ? 'M' : 'F',
          telephone: `034 ${randomInt(10, 99)} ${randomInt(100, 999)} ${randomInt(10, 99)}`,
          email: `${prenom.toLowerCase()}.${nomFamille.toLowerCase().slice(0, 6)}@${nomSociete.toLowerCase().replace(/[^a-z]/g, '').slice(0, 8)}.mg`,
          adresse: `Antananarivo, Madagascar`,
          actif: true,
        },
      });
      assuresBySociete[societeId].push(assure.id);
      assureCount++;

      // Ayants droit (conjoint + 1-2 enfants) pour les deux premiers assurés
      // de chaque société : rattachement familial typeBeneficiaire /
      // assurePrincipalId / codeFamille — le patient d'un dossier RD peut être
      // l'assuré principal OU un bénéficiaire rattaché.
      if (a < 2) {
        const sexeConjoint = assure.sexe === 'M' ? 'F' : 'M';
        await db.assure.create({
          data: {
            societeId,
            nom: nomFamille,
            prenom: sexeConjoint === 'F' ? 'Soa' : 'Tojo',
            matricule: `${matricule}-C1`,
            typeBeneficiaire: 'CONJOINT',
            assurePrincipalId: assure.id,
            codeFamille,
            dateNaissance: new Date(assure.dateNaissance!.getFullYear() + 2, 5, 15),
            sexe: sexeConjoint,
            adresse: `Antananarivo, Madagascar`,
            actif: true,
          },
        });
        const nbEnfants = 1 + (a % 2);
        for (let e = 1; e <= nbEnfants; e++) {
          const estFille = e % 2 === 1;
          await db.assure.create({
            data: {
              societeId,
              nom: nomFamille,
              prenom: estFille ? 'Miora' : 'Rija',
              matricule: `${matricule}-E${e}`,
              typeBeneficiaire: 'ENFANT',
              assurePrincipalId: assure.id,
              codeFamille,
              dateNaissance: new Date(assure.dateNaissance!.getFullYear() + 26 + e, 2, 20),
              sexe: estFille ? 'F' : 'M',
              adresse: `Antananarivo, Madagascar`,
              actif: true,
            },
          });
        }
      }
    }
  }
  console.log(`  ✅ ${assureCount} assurés créés (${Math.round(assureCount / societesData.length)}/société en moyenne)`);

  // ── 6. Gestionnaires ──
  // Référentiel non supprimable : on ne crée un gestionnaire que s'il manque
  // (recherche par nom + service).
  const gestionnairesData = [
    { nom: 'Ravao A.', service: 'ACCUEIL' },
    { nom: 'Nirina R.', service: 'ACCUEIL' },
    { nom: 'Jean-Pierre R.', service: 'TECHNIQUE' },
    { nom: 'Haingo T.', service: 'TECHNIQUE' },
    { nom: 'Sitraka M.', service: 'TECHNIQUE' },
    { nom: 'Marie R.', service: 'COMPTABILITE' },
    { nom: 'Tahiry V.', service: 'COMPTABILITE' },
    { nom: 'Lova N.', service: 'TECHNIQUE' },
    { nom: 'Fenitra K.', service: 'ACCUEIL' },
    { nom: 'Ony D.', service: 'COMPTABILITE' },
    // R3 — assignation native du contrôle médical : un gestionnaire du service
    // Contrôle médical est disponible pour l'assignation des dossiers.
    { nom: 'Soa E.', service: 'CONTROLE_MEDICAL' },
  ];

  const gestionnaires: Record<string, { id: string; service: string }> = {};
  for (const g of gestionnairesData) {
    const existant = await db.gestionnaire.findFirst({ where: { nom: g.nom, service: g.service } });
    if (existant) {
      gestionnaires[g.nom] = { id: existant.id, service: g.service };
      continue;
    }
    const created = await db.gestionnaire.create({ data: g });
    gestionnaires[g.nom] = { id: created.id, service: g.service };
  }
  console.log(`  ✅ ${gestionnairesData.length} gestionnaires assurés`);

  // ── 7. Contrats ──
  // Un contrat par société : référence déterministe, créé seulement s'il manque.
  const contrats: string[] = [];
  for (const [nom, societeId] of Object.entries(societes)) {
    const reference = `CTR-${nom.slice(0, 4).toUpperCase()}-2026`;
    let contrat = await db.contrat.findFirst({ where: { societeId, reference } });
    if (!contrat) {
      const budget = randomFloat(50_000_000, 500_000_000);
      contrat = await db.contrat.create({
        data: {
          societeId,
          reference,
          budgetAnnuel: budget,
          budgetUtilise: randomFloat(budget * 0.1, budget * 0.7),
          dateDebut: new Date('2026-01-01'),
          dateFin: new Date('2026-12-31'),
          statut: 'ACTIF',
        },
      });
    }
    contrats.push(contrat.id);
  }
  console.log(`  ✅ ${contrats.length} contrats assurés`);

  // ── 8. Appels de fonds ──
  // Un contrat déjà pourvu d'appels n'est pas complété (idempotence).
  let appelCount = 0;
  for (const contratId of contrats.slice(0, 8)) {
    const dejaLa = await db.appelDeFonds.count({ where: { contratId } });
    if (dejaLa > 0) continue;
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
  console.log(`  ✅ ${appelCount} appels de fonds créés`);

  // ── 9. Dossiers (250) — liés aux assurés et prestataires ──
  const accueilIds = Object.values(gestionnaires).filter(g => g.service === 'ACCUEIL').map(g => g.id);
  const techniqueIds = Object.values(gestionnaires).filter(g => g.service === 'TECHNIQUE').map(g => g.id);
  const comptaIds = Object.values(gestionnaires).filter(g => g.service === 'COMPTABILITE').map(g => g.id);

  const utilisateursList = await db.utilisateur.findMany();
  const accueilUser = utilisateursList.find(u => u.role === 'ACCUEIL')!;
  const utilisateurDemo = utilisateursList.find(u => u.email === 'utilisateur@suivisante.mg')!;

  const prestataireIds = Object.values(prestatairesMap);
  const allAssureIds = Object.values(assuresBySociete).flat();

  let dossierCount = 0;
  let numeroTpSeq = 0; // séquence des numéros TP (une référence par dossier TP)
  const statutWeights: Record<string, number> = {
    RECU: 15, EN_ANALYSE: 15, VALIDE: 10, EN_COMPTABILITE: 8, EN_PAIEMENT: 12, PAYE: 30, REJETE: 10,
  };

  function weightedRandomStatut(): string {
    const total = Object.values(statutWeights).reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (const [statut, weight] of Object.entries(statutWeights)) {
      r -= weight;
      if (r <= 0) return statut;
    }
    return 'PAYE';
  }

  for (let i = 1; i <= 250; i++) {
    const numero = generateNumeroDossier(i);
    if (await db.dossier.findUnique({ where: { numeroDossier: numero } })) {
      continue; // dossier déjà présent (idempotence — numéro unique en base)
    }
    const statut = weightedRandomStatut();
    const dateReception = randomDate(new Date('2026-01-02'), new Date('2026-06-24'));
    const montantReclame = randomFloat(15_000, 8_500_000);
    const estRejete = statut === 'REJETE';
    const estPaye = statut === 'PAYE';
    const estEnAnalyse = statut === 'EN_ANALYSE' || statut === 'VALIDE' || statut === 'EN_COMPTABILITE' || statut === 'EN_PAIEMENT' || estPaye;

    const dateTraitementTechnique = estEnAnalyse ? randomDate(dateReception, new Date('2026-06-24')) : null;
    const montantValide = estRejete ? null : randomFloat(montantReclame * 0.6, montantReclame * 1.0);
    const motifRejet = estRejete ? randomItem(['Pièces manquantes', 'Montant non conforme', 'Hors contrat', 'Dossier incomplet', 'Soins non couverts']) : null;

    const dateReceptionDecompte = ['EN_COMPTABILITE', 'EN_PAIEMENT', 'PAYE'].includes(statut)
      ? randomDate(dateTraitementTechnique || dateReception, new Date('2026-06-24'))
      : null;

    const datePaiement = estPaye ? randomDate(dateReceptionDecompte || dateTraitementTechnique || dateReception, new Date('2026-06-25')) : null;
    const montantPaye = estPaye ? randomFloat((montantValide || montantReclame) * 0.85, (montantValide || montantReclame)) : null;

    // Choisir une société et lier à un assuré de cette société
    const dossierSocieteId = randomItem(societeIds);
    const assuresOfSociete = assuresBySociete[dossierSocieteId] || [];
    const assureId = assuresOfSociete.length > 0 ? randomItem(assuresOfSociete) : null;

    // Choisir un prestataire
    const prestataireId = randomItem(prestataireIds);
    const prestataire = PRESTATAIRES_DATA.find(p => prestatairesMap[p.nom] === prestataireId);

    // ─── Cartographie réception TP/RD ──────────────────────────────────────
    // 40 % Règlement Prestataire (TP) / 60 % Remboursement Assuré (RD),
    // déterministe. Un dossier TP porte un numéro TP (référence du dossier de
    // tiers payant) et regroupe 1..3 FACTURES INDIVIDUELLES dont la SOMME =
    // montant réclamé ; le statut de traitement suit l'avancement du dossier.
    const categorieDossier = i % 5 < 2 ? 'REGLEMENT_PRESTATAIRE' : 'REMBOURSEMENT_ASSURE';
    const estTp = categorieDossier === 'REGLEMENT_PRESTATAIRE';
    const numeroTP = estTp ? `TP-${dateReception.getFullYear()}-${String(++numeroTpSeq).padStart(3, '0')}` : null;
    const nbFacturesTp = estTp ? 1 + (i % 3) : 0;
    const statutFactureTp = statutFacture(statut);

    // Historique JSON
    const historique: { date: string; statut: string; commentaire: string }[] = [];
    historique.push({ date: dateReception.toISOString(), statut: 'RECU', commentaire: 'Dossier reçu à l\'accueil' });
    if (dateTraitementTechnique) {
      historique.push({ date: dateTraitementTechnique.toISOString(), statut: 'EN_ANALYSE', commentaire: 'Transmis au service technique' });
      if (estRejete) {
        historique.push({ date: new Date(dateTraitementTechnique.getTime() + 86400000 * randomInt(2, 15)).toISOString(), statut: 'REJETE', commentaire: `Rejeté: ${motifRejet}` });
      }
      if (statut === 'VALIDE' || statut === 'EN_COMPTABILITE' || statut === 'EN_PAIEMENT' || estPaye) {
        historique.push({ date: new Date(dateTraitementTechnique.getTime() + 86400000 * randomInt(1, 10)).toISOString(), statut: 'VALIDE', commentaire: 'Validé par le service technique' });
      }
    }
    if (dateReceptionDecompte) {
      historique.push({ date: dateReceptionDecompte.toISOString(), statut: statut === 'EN_COMPTABILITE' ? 'EN_COMPTABILITE' : 'EN_PAIEMENT', commentaire: 'Décompte reçu en comptabilité' });
    }
    if (datePaiement) {
      historique.push({ date: datePaiement.toISOString(), statut: 'PAYE', commentaire: 'Paiement effectué' });
    }

    // Pour ~10% des dossiers, les attribuer à l'utilisateur démo
    const createur = (i % 10 === 0) ? utilisateurDemo.id : accueilUser.id;

    // Cartographie RD : nombre de pièces justificatives déclarées (1-4),
    // concordance contrôlée avec les pièces enregistrées dans le détail.
    const nombrePiecesDeclare = categorieDossier === 'REMBOURSEMENT_ASSURE' ? randomInt(1, 4) : null;

    const dossier = await db.dossier.create({
      data: {
        numeroDossier: numero,
        dateReception,
        societeId: dossierSocieteId,
        beneficiaire: `${randomItem(NOMS_MALAGASY)} ${randomItem(PRENOMS_MALAGASY)}`,
        typeDossier: randomItem(TYPES_DOSSIER),
        categorieDossier,
        gestionnaireAccueilId: randomItem(accueilIds),
        createurId: createur,
        assureId,
        nSS: assureId ? null : generateNSS(), // NSS dupliqué dans le nom du bénéficiaire si pas d'assuré lié
        prestataireId,
        ...(estTp ? {
          numeroTP,
          numeroFacture: `FAC-${String(i).padStart(5, '0')}-1`,
          nombreFactures: nbFacturesTp,
        } : {}),
        prestataireLegacy: prestataire?.nom || randomItem(PRESTATAIRES_DATA).nom,
        dateSoins: randomDate(new Date('2025-11-01'), dateReception),
        moyenPaiement: randomItem(MOYENS_PAIEMENT),
        observations: randomItem(OBSERVATIONS) || null,
        dateTraitementTechnique,
        montantReclame,
        montantValide,
        ticketModerateur: montantValide ? randomFloat(500, montantValide * 0.15) : null,
        partPatient: montantValide ? randomFloat(0, montantValide * 0.2) : null,
        partEntreprise: montantValide ? randomFloat(montantValide * 0.6, montantValide * 0.95) : null,
        gestionnaireTechniqueId: estEnAnalyse ? randomItem(techniqueIds) : null,
        motifRejet,
        dateReceptionDecompte,
        datePaiement,
        referencePaiement: estPaye ? `REF-${randomInt(100000, 999999)}` : null,
        montantPaye,
        gestionnaireComptaId: dateReceptionDecompte ? randomItem(comptaIds) : null,
        statut,
        source: randomItem(['EXCEL', 'ISA', 'SAGE', 'MANUEL']),
        ...(nombrePiecesDeclare !== null ? { nombrePiecesDeclare } : {}),
        historique: JSON.stringify(historique),
      },
    });
    // Factures individuelles du dossier TP : la somme = montant réclamé
    // (règle de gestion — le montant global du numéro TP est la somme des
    // factures ; validation et règlement suivis facture par facture).
    if (estTp) {
      const numeros = Array.from({ length: nbFacturesTp }, (_, k) => `FAC-${String(i).padStart(5, '0')}-${k + 1}`);
      await db.factureDossier.createMany({
        data: repartir(montantReclame, nbFacturesTp).map((montant, k) => ({
          dossierId: dossier.id,
          numeroFacture: numeros[k],
          montant,
          statut: statutFactureTp,
          commentaire: 'Seed initial (données de test)',
        })),
      });
    }
    dossierCount++;
  }
  console.log(`  ✅ ${dossierCount} dossiers créés (liés aux assurés et prestataires)`);

  // ── 10. Commentaires (pour quelques dossiers, sans doublon) ──
  const someDossiers = await db.dossier.findMany({ take: 30 });
  const users = await db.utilisateur.findMany();
  let commentCount = 0;
  for (const d of someDossiers) {
    if (await db.commentaire.count({ where: { dossierId: d.id } }) > 0) continue;
    const nbComments = randomInt(1, 3);
    for (let j = 0; j < nbComments; j++) {
      const commentTexts = [
        'Dossier vérifié, en attente de validation supérieure.',
        'Pièce justificative reçue, traitement en cours.',
        'Montant confirmé par le prestataire.',
        'Rappel envoyé au service comptabilité.',
        'Client a appelé pour connaître l\'avancement.',
        'Décompte corrigé après vérification.',
        'Conforme au contrat, passage en paiement.',
        'Attente retour du médecin conseil.',
      ];
      await db.commentaire.create({
        data: {
          dossierId: d.id,
          auteurId: randomItem(users).id,
          contenu: randomItem(commentTexts),
          prive: Math.random() > 0.6,
          createdAt: randomDate(d.dateReception, new Date('2026-06-25')),
        },
      });
      commentCount++;
    }
  }
  console.log(`  ✅ ${commentCount} commentaires créés`);

  console.log('\n✅ Seeding terminé avec succès !');
  console.log(`   📊 Résumé : ${utilisateursData.length} utilisateurs, ${societesData.length} sociétés, ${baremeCount} barèmes,`);
  console.log(`   ${PRESTATAIRES_DATA.length + prestatairesExtra.length} prestataires, ${assureCount} assurés, ${contrats.length} contrats,`);
  console.log(`   ${appelCount} appels de fonds, ${dossierCount} dossiers, ${commentCount} commentaires.`);
}

main()
  .catch((e) => {
    console.error('❌ Erreur de seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });