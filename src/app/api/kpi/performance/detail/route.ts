/**
 * GET /api/kpi/performance/detail — Fiche de performance individuelle
 * (contenu du bouton « Voir » du tableau « Performance individuelle »).
 *
 * Rôles (matrice API_PERMISSIONS) : ADMINISTRATEUR + DIRECTION_GENERALE
 * (fiche de tout collaborateur), RESPONSABLE_SERVICE (fiche bornée à SON
 * service — fail-closed sans service associé), collaborateurs internes
 * (ACCUEIL/TECHNIQUE/COMPTABILITE/SANTE : leur SEULE fiche — l'identifiant
 * mesuré est celui du JWT, tout paramètre est écrasé). Rôles externes :
 * jamais autorisés (matrice).
 *
 * Identité du collaborateur consulté (parité moteur kpi-performance) :
 *   - id de compte réel    → étapes portées par ce compte (userId) ;
 *   - id de gestionnaire   → étapes SANS compte de ce gestionnaire
 *     (gestionnaireId, userId null) — la clé d'identité du tableau de
 *     synthèse peut être l'une ou l'autre.
 *
 * Performance : un chargement d'étapes (garde anti-OOM du moteur), puis des
 * enrichissements GROUPÉS (noms de sociétés, retours par dossier, dernière
 * action par dossier ouvert) — aucune requête par ligne (pas de N+1).
 * Les chiffres d'en-tête viennent du MÊME moteur que le tableau de synthèse :
 * l'en-tête de la fiche est toujours cohérent avec la ligne « Voir » cliquée.
 */

import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { checkAuth } from '@/lib/authorize';
import { db } from '@/lib/db';
import {
  contexteKpi, periodeKpiDepuisRequest, paramUrl, serviceResponsableDuCompte,
} from '@/lib/kpi-api';
import {
  chargerObjectifs, calculerPerformance, resoudrePerimetreKpi,
  KpiVolumeEtapesDepasse, LIMITE_ETAPES_PERIODE,
} from '@/lib/kpi-performance';
import {
  calculerDetailCollaborateur, normaliserPagination,
  type EtapeDetail, type FiltresDetail,
} from '@/lib/kpi-detail';

/** Libellé d'une action d'étape (dernière action / historique). */
function libelleAction(type: string, service: string, statutApres: string | null): string {
  const base = type === 'RETOUR_CORRECTION' ? 'Retour pour correction' : `Traitement — ${service}`;
  return statutApres ? `${base} (${statutApres})` : base;
}

export async function GET(request: NextRequest) {
  const authError = await checkAuth(request);
  if (authError) return authError;
  try {
    const { userId, role } = contexteKpi(request);
    const periode = periodeKpiDepuisRequest(request);

    // ─── Périmètre serveur (même résolution que /api/kpi/performance) ────────
    const serviceResponsable = role === 'RESPONSABLE_SERVICE'
      ? await serviceResponsableDuCompte(userId) : null;
    const perimetre = resoudrePerimetreKpi(role, userId, paramUrl(request, 'userId'), serviceResponsable);
    if (perimetre.niveau === 'PERSONNEL' || (perimetre.niveau === 'SERVICE' && !perimetre.serviceEffective)) {
      return NextResponse.json({ erreur: 'Accès refusé : aucun périmètre de consultation valide pour ce compte.' }, { status: 403 });
    }
    // Cible : le paramètre pour GLOBAL/SERVICE, le JWT pour PERSONNEL (le
    // collaborateur ne consulte QUE sa fiche — immunité manipulation d'URL).
    const cible = perimetre.userIdEffective ?? userId;
    if (!cible) {
      return NextResponse.json({ erreur: 'Collaborateur non identifié.' }, { status: 400 });
    }

    // ─── Identité du collaborateur : compte OU gestionnaire sans compte ──────
    const compte = await db.utilisateur.findUnique({
      where: { id: cible },
      select: { id: true, nom: true, role: true },
    });
    const gestionnaire = compte ? null : await db.gestionnaire.findUnique({
      where: { id: cible },
      select: { id: true, nom: true },
    });
    if (!compte && !gestionnaire) {
      return NextResponse.json({ erreur: 'Collaborateur introuvable.' }, { status: 404 });
    }
    const nom = compte?.nom ?? gestionnaire?.nom ?? null;

    // ─── Chargement des étapes DU collaborateur (garde anti-OOM du moteur) ───
    const where: Prisma.EtapeTraitementWhereInput = {
      dateAffectation: { lt: periode.fin },
      OR: [{ dateFin: null }, { dateFin: { gte: periode.debut } }],
      ...(compte
        ? { userId: cible }
        // Identité référentiel : les étapes SANS compte portées par le
        // gestionnaire (celles avec un compte relèvent du compte — moteur).
        : { gestionnaireId: cible, userId: null }),
    };
    // R2 : la consultation est BORNÉE à son service (paramètre écrasé).
    if (perimetre.serviceEffective) where.service = perimetre.serviceEffective;

    const volume = await db.etapeTraitement.count({ where });
    if (volume > LIMITE_ETAPES_PERIODE) throw new KpiVolumeEtapesDepasse(volume);

    const etapesBrutes = await db.etapeTraitement.findMany({
      where,
      include: {
        suspensions: true,
        dossier: {
          select: {
            id: true, typeDossier: true, societeId: true, statut: true,
            dateReception: true, numeroDossier: true, beneficiaire: true,
            assure: { select: { nom: true, prenom: true } },
          },
        },
      },
      orderBy: { dateAffectation: 'asc' },
    });
    // Données assuré : rôles internes uniquement (matrice) — nom + prénom de
    // la fiche assurée, sinon bénéficiaire du dossier.
    const etapes: EtapeDetail[] = etapesBrutes.map((e) => ({
      ...e,
      dossier: {
        ...e.dossier,
        assureNom: e.dossier.assure
          ? [e.dossier.assure.nom, e.dossier.assure.prenom].filter(Boolean).join(' ')
          : null,
      },
    }));

    // ─── Enrichissements GROUPÉS (aucune requête par ligne) ──────────────────
    const societeIds = [...new Set(etapes.map((e) => e.dossier.societeId))];
    const dossierIds = [...new Set(etapes.map((e) => e.dossierId))];
    const ouvertsIds = [...new Set(etapes.filter((e) => !e.dateFin).map((e) => e.dossierId))];

    const [nomsSocietesBruts, retoursBruts, dernieresActionsBrutes, objectifs] = await Promise.all([
      societeIds.length > 0
        ? db.societe.findMany({ where: { id: { in: societeIds } }, select: { id: true, nom: true } })
        : Promise.resolve([] as { id: string; nom: string }[]),
      dossierIds.length > 0
        ? db.etapeTraitement.findMany({
            // Retours pour correction du dossier dans la période — TOUS
            // auteurs : « nombre de fois où le dossier a été retourné ».
            where: {
              dossierId: { in: dossierIds },
              type: 'RETOUR_CORRECTION',
              dateAffectation: { gte: periode.debut, lt: periode.fin },
            },
            select: { dossierId: true },
          })
        : Promise.resolve([] as { dossierId: string }[]),
      ouvertsIds.length > 0
        ? db.etapeTraitement.findMany({
            // Dernière action sur chaque dossier ouvert (tous acteurs) :
            // tri desc, première occurrence par dossier en JavaScript.
            where: { dossierId: { in: ouvertsIds } },
            orderBy: { dateAffectation: 'desc' },
            select: { dossierId: true, type: true, service: true, statutApres: true, dateAffectation: true },
          })
        : Promise.resolve([] as { dossierId: string; type: string; service: string; statutApres: string | null; dateAffectation: Date }[]),
      chargerObjectifs(),
    ]);
    const nomsSocietes = new Map(nomsSocietesBruts.map((s) => [s.id, s.nom]));
    const retoursParDossier = new Map<string, number>();
    for (const r of retoursBruts) retoursParDossier.set(r.dossierId, (retoursParDossier.get(r.dossierId) ?? 0) + 1);
    const derniereActionParDossier = new Map<string, { libelle: string; date: string }>();
    for (const a of dernieresActionsBrutes) {
      if (!derniereActionParDossier.has(a.dossierId)) {
        derniereActionParDossier.set(a.dossierId, {
          libelle: libelleAction(a.type, a.service, a.statutApres),
          date: a.dateAffectation.toISOString(),
        });
      }
    }

    // ─── En-tête : MÊME moteur que le tableau de synthèse (cohérence garantie) ──
    const finMesure = new Date(Math.min(periode.fin.getTime(), Date.now()));
    const perf = calculerPerformance(etapes, periode, objectifs, {
      noms: new Map([[cible, nom ?? '']]),
      inclureAnnuel: false,
    });
    const kpis = perf.parCollaborateur.find((k) => k.userId === cible) ?? {
      userId: cible, nom: nom ?? undefined, service: '',
      attribues: 0, traites: 0, enCours: 0, enRetard: 0,
      delaiMoyenPriseEnChargeJours: null, tempsMoyenTraitementJours: null,
      delaiMedianTraitementJours: null, tauxRespectDelais: null,
      tauxRetourCorrection: null, evolutionMensuelle: [],
    };

    // ─── Fiche : filtres de présentation + pagination ────────────────────────
    const { page, parPage } = normaliserPagination(
      Number(paramUrl(request, 'page')), Number(paramUrl(request, 'parPage')),
    );
    const { page: pageEnCours } = normaliserPagination(Number(paramUrl(request, 'pageEnCours')), parPage);
    const filtres: FiltresDetail = {
      service: perimetre.serviceEffective ?? paramUrl(request, 'service'),
      statut: paramUrl(request, 'statut'),
      societeId: paramUrl(request, 'societeId'),
      retardSeulement: ['1', 'true', 'oui'].includes(paramUrl(request, 'retardSeulement') ?? ''),
      retournesSeulement: ['1', 'true', 'oui'].includes(paramUrl(request, 'retournesSeulement') ?? ''),
      page, pageEnCours, parPage,
    };
    const detail = calculerDetailCollaborateur(etapes, periode, objectifs, {
      nom: nom ?? undefined, finMesure, filtres, retoursParDossier, derniereActionParDossier, nomsSocietes,
    });

    return NextResponse.json({
      periode: { debut: periode.debut.toISOString(), fin: periode.fin.toISOString() },
      collaborateur: { id: cible, nom, role: compte?.role ?? null, gestionnaire: !compte },
      kpis,
      detail,
    });
  } catch (e) {
    if (e instanceof KpiVolumeEtapesDepasse) {
      return NextResponse.json(
        { erreur: e.message, totalEtapes: e.total, limite: e.limite },
        { status: 413 },
      );
    }
    console.error('Erreur /api/kpi/performance/detail :', e);
    return NextResponse.json({ erreur: 'Erreur lors du calcul de la fiche de performance.' }, { status: 500 });
  }
}
