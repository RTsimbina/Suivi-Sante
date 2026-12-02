/**
 * GET /api/dossiers/[id]/etapes — Chronologie de traitement d'un dossier
 * (lecture seule, append-only : aucune route ne modifie une étape fermée).
 * Chaque étape : service, responsable (compte + gestionnaire), affectation,
 * début, fin, statuts avant/après, motifs de réaffectation/retour et fenêtres
 * de suspension (motif, horodatages).
 *
 * BUG-001 — Isolation inter-sociétés (RLS applicatif) : la chronologie d'un
 * dossier était servie à TOUT compte authentifié (le préfixe /api/dossiers
 * autorise PORTAIL_CLIENT et CONTACT_ENTREPRISE), sans vérifier que le
 * dossier appartient à LA société du compte externe — un numéro de dossier
 * d'une autre société suffisait à lire numéros, statuts, responsables,
 * services et motifs de suspension. La route applique désormais le MÊME
 * périmètre que GET /api/dossiers/[id]/detail (src/lib/data-isolation.ts) :
 *   - rôles internes  → périmètre global ;
 *   - rôles externes  → dossier FORCÉ à leur société (JWT) ;
 *   - PRESTATAIRE     → 403 fail-closed (hors routes à périmètre société) ;
 *   - dossier hors périmètre ou inexistant → 404 IDENTIQUE (pas d'oracle :
 *     ne pas révéler l'existence d'un dossier d'une autre société).
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { checkAuth } from '@/lib/authorize';
import {
  perimetreDepuisHeaders,
  refuserHorsPerimetre,
} from '@/lib/data-isolation';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;
    const { id } = await params;

    // ─── BUG-001 : périmètre société résolu côté serveur (JWT via proxy) ────
    // Aucun identifiant d'URL ne peut élargir le périmètre : le where Prisma
    // est FORCÉ à la société du compte externe (intersection, jamais union).
    const perimetre = perimetreDepuisHeaders(request.headers);
    const isolationError = refuserHorsPerimetre(perimetre);
    if (isolationError) return isolationError;

    const dossier = await db.dossier.findUnique({
      where:
        perimetre.restricted && perimetre.societeId
          ? { id, societeId: perimetre.societeId }
          : { id },
      // R3 : l'assignation native du contrôle médical (gestionnaire de
      // référentiel) est renvoyée pour l'UI d'assignation de l'onglet Traitement.
      select: {
        id: true, numeroDossier: true, statut: true, dateReception: true,
        gestionnaireControleMedicalId: true,
        gestionnaireControleMedical: { select: { id: true, nom: true } },
      },
    });
    // 404 pour « inexistant » ET « hors périmètre » : ne pas révéler
    // l'existence d'un dossier d'une autre société.
    if (!dossier) return NextResponse.json({ erreur: 'Dossier introuvable' }, { status: 404 });

    const etapes = await db.etapeTraitement.findMany({
      where: { dossierId: id },
      orderBy: { dateAffectation: 'asc' },
      include: {
        user: { select: { nom: true, role: true } },
        gestionnaire: { select: { nom: true, service: true } },
        suspensions: { orderBy: { suspenduA: 'asc' } },
      },
    });

    return NextResponse.json({ dossier, etapes });
  } catch (error) {
    console.error('[DOSSIER_ETAPES] Erreur:', error);
    return NextResponse.json(
      { erreur: 'Erreur lors du chargement de la chronologie du dossier.' },
      { status: 500 }
    );
  }
}
