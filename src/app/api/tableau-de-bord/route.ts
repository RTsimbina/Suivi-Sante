/**
 * ─── /api/tableau-de-bord — indicateurs de l'espace de travail personnel ────
 *
 * Refonte des espaces de travail (cahier des charges 2026-12, §3) : les
 * SEPT indicateurs du tableau de bord sont calculés côté serveur à partir
 * des données réelles de la base, dans le PÉRIMÈTRE DE L'UTILISATEUR
 * AUTHENTIFIÉ (JWT) — aucun paramètre client n'intervient :
 *
 *   1. dossiers qui me sont assignés (file ouverte de mon rôle)
 *   2. en attente de traitement      (prise en charge non commencée)
 *   3. en cours de traitement        (prise en charge ouverte, non close)
 *   4. retournés pour correction     (reçus dans mon fichier retours)
 *   5. traités                       (étapes de responsabilité closes)
 *   6. rejetés                       (décision REJETE à mon nom)
 *   7. transmis à l'étape suivante   (sorties de responsabilité vers le
 *                                      statut aval de mon rôle)
 *
 * Le périmètre est défini dans src/lib/espace-travail.ts (fail-closed) :
 * DG et Administrateur sont en consultation — la route le leur retourne
 * explicitement (consultation: true) plutôt qu'un zéro ambigu.
 */

import { NextRequest, NextResponse } from "next/server";
import { checkAuth } from "@/lib/authorize";
import { getUserInfoFromRequest } from "@/lib/audit-log";
import { db } from "@/lib/db";
import {
  whereFichierEspaceTravail,
  whereEnAttentePriseEnCharge,
  whereEnCoursTraitement,
  possedeFileTravail,
  responsableTechnique,
  STATUTS_TRANSMISSION_PAR_ROLE,
  type IdentiteTravail,
} from "@/lib/espace-travail";

export async function GET(request: NextRequest) {
  const authError = await checkAuth(request);
  if (authError) return authError;

  try {
    const info = await getUserInfoFromRequest(request);
    const identite: IdentiteTravail = {
      role: info.role ?? '',
      userId: info.id,
      serviceResponsable: null,
    };

    // serviceResponsable : portée du responsable (garde du dispatch technique).
    if (info.role === "RESPONSABLE_SERVICE") {
      const moi = await db.utilisateur.findUnique({
        where: { id: info.id },
        select: { serviceResponsable: true, actif: true },
      });
      if (!moi?.actif) {
        return NextResponse.json({ erreur: "Compte inactif." }, { status: 403 });
      }
      identite.serviceResponsable = moi.serviceResponsable;
    }

    // ─── Consultation pure (DG / Administrateur) ────────────────────────────
    if (!possedeFileTravail(identite)) {
      return NextResponse.json({
        consultation: true,
        utilisateur: { nom: info.nom, role: info.role },
        kpis: { assignes: 0, enAttente: 0, enCours: 0, retournes: 0, traites: 0, rejetes: 0, transmis: 0 },
        dicEnAttente: 0,
        peutDispatcher: false,
        espaceReception: false,
      });
    }

    // DIC nommées en attente : les dossiers concernés rejoignent « à traiter ».
    const dicNommees = await db.dicDemande.findMany({
      where: { statut: "EN_ATTENTE", destinataireUserId: info.id },
      select: { dossierId: true },
    });
    const dicDossiersIds = [...new Set(dicNommees.map((d) => d.dossierId))];

    const whereATraiter = whereFichierEspaceTravail(identite, "a-traiter", dicDossiersIds);
    const whereRetours = whereFichierEspaceTravail(identite, "retours");
    const whereDispatch = whereFichierEspaceTravail(identite, "dispatch");

    const [
      assignes,
      enAttente,
      enCours,
      retournes,
      traites,
      rejetes,
      transmis,
      dicEnAttente,
      dispatch,
    ] = await Promise.all([
      whereATraiter ? db.dossier.count({ where: whereATraiter }) : Promise.resolve(0),
      whereATraiter
        ? db.dossier.count({ where: whereEnAttentePriseEnCharge(identite, whereATraiter) })
        : Promise.resolve(0),
      whereATraiter
        ? db.dossier.count({ where: whereEnCoursTraitement(identite, whereATraiter) })
        : Promise.resolve(0),
      whereRetours ? db.dossier.count({ where: whereRetours }) : Promise.resolve(0),
      // Traité : étapes de responsabilité closes à mon nom.
      db.dossier.count({
        where: { etapesKpi: { some: { userId: info.id, dateFin: { not: null } } } },
      }),
      // Rejeté : décision REJETE posée à mon nom (sortie d'étape).
      db.dossier.count({
        where: {
          statut: "REJETE",
          etapesKpi: { some: { userId: info.id, statutApres: "REJETE" } },
        },
      }),
      // Transmis à l'étape suivante : sortie de responsabilité vers le statut
      // aval du rôle (matrice STATUTS_TRANSMISSION_PAR_ROLE).
      db.dossier.count({
        where: {
          etapesKpi: {
            some: {
              userId: info.id,
              statutApres: { in: STATUTS_TRANSMISSION_PAR_ROLE[identite.role] ?? [] },
            },
          },
        },
      }),
      db.dicDemande.count({
        where: { statut: "EN_ATTENTE", destinataireUserId: info.id },
      }),
      whereDispatch ? db.dossier.count({ where: whereDispatch }) : Promise.resolve(0),
    ]);

    return NextResponse.json({
      consultation: false,
      utilisateur: { nom: info.nom, role: info.role },
      kpis: { assignes, enAttente, enCours, retournes, traites, rejetes, transmis },
      dicEnAttente,
      dispatchEnAttente: dispatch,
      peutDispatcher: responsableTechnique(identite),
      // ACCUEIL : l'espace de réception reste la vue Accueil (cahier §2.A) —
      // le tableau de bord donne la mesure de la file et y renvoie.
      espaceReception: identite.role === "ACCUEIL",
    });
  } catch (error) {
    console.error("Error fetching tableau de bord:", error);
    return NextResponse.json(
      { erreur: "Erreur lors de la récupération du tableau de bord" },
      { status: 500 },
    );
  }
}
