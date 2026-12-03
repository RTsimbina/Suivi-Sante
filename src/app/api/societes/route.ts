import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { checkAuth } from "@/lib/authorize";
import {
  perimetreDepuisHeaders,
  refuserHorsPerimetre,
  avecPerimetreSocieteCourante,
} from "@/lib/data-isolation";
import { logParametreChange, getUserInfoFromRequest } from "@/lib/audit-log";
import { messageErreurBase } from "@/lib/erreur-migration";
import { parseJsonBody } from "@/lib/validation/parse";
import { societeCreateSchema } from "@/lib/validation";
import {
  detecterConflitNom,
  detecterConflitLiaisonEmail,
  messageConflitNom,
  normaliserNom,
} from "@/lib/societe-service";

// GET — Lister les sociétés
//
// ─── RÈGLE MÉTIER (décision figée par route.test.ts) ────────────────────────────
//   - PORTAIL_CLIENT : volontairement ABSENT d'API_PERMISSIONS → 403. Un
//     assuré n'a pas besoin de la liste des sociétés : ses données (sa
//     société, ses contrats, ses dossiers) sont servies par /api/portail-client.
//   - CONTACT_ENTREPRISE (rôle externe) : where { id: sa société } — résolu
//     côté serveur depuis le JWT (x-user-societeid injecté par le proxy),
//     jamais depuis un paramètre navigateur. Un ?societeId=… client ne peut
//     qu'intersecter, jamais élargir.
//   - Rôles internes autorisés (ADMINISTRATEUR, ACCUEIL, TECHNIQUE,
//     COMPTABILITE, SANTE) : where {} — périmètre global selon leurs
//     permissions (voir API_PERMISSIONS).
//   - Compte externe sans société rattachée : 403 fail-closed
//     (refuserHorsPerimetre), jamais une liste vide silencieuse.
export async function GET(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const perimetre = perimetreDepuisHeaders(request.headers);
    const isolationError = refuserHorsPerimetre(perimetre);
    if (isolationError) return isolationError;

    const societes = await db.societe.findMany({
      where: avecPerimetreSocieteCourante({}, perimetre),
      orderBy: { nom: "asc" },
      include: {
        _count: { select: { dossiers: true, contrats: true, baremes: true, assures: true } },
      },
    });
    return NextResponse.json({ societes });
  } catch (error) {
    console.error('[SOCIETES] Erreur:', error);
    return NextResponse.json(
      { erreur: messageErreurBase(error, "Erreur lors de l'opération.") },
      { status: 500 }
    );
  }
}

// POST — Créer une société
//
// ─── RÈGLES MÉTIER (SPEC-7 : convergence avec /api/technique/societes) ──────
//   Même détection de doublon normalisé (SPEC-1), même garde d'ambiguïté de
//   la liaison portail (SPEC-6), même audit de création (SPEC-3). Les deux
//   routes partagent le même socle : une seule source de vérité des règles.
export async function POST(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const { nom: userName, id: userId } = await getUserInfoFromRequest(request);

    // ─── Validation Zod centralisée (nom ≥ 2, NIF / téléphone / e-mails
    //     validés par les primitives partagées — SPEC-2) ─────────────────────────
    const parsed = await parseJsonBody(request, societeCreateSchema);
    if (!parsed.success) return parsed.response;
    const { nom, adresse, telephone, email, nif, contactPrincipal, emailContactPrincipal, actif } = parsed.data;

    // ─── SPEC-1 : unicité du nom normalisée (auparavant : findFirst exact,
    //     sensible à la casse — « techno » passait face à « Techno ») ────────────
    const existantes = await db.societe.findMany({
      select: { id: true, nom: true, nomNormalise: true, emailContactPrincipal: true },
    });
    const conflitNom = detecterConflitNom(nom, existantes);
    if (conflitNom) {
      return NextResponse.json({ erreur: messageConflitNom(conflitNom) }, { status: 409 });
    }

    // ─── SPEC-6 : e-mail de contact principal non ambigu ────────────────────────
    if (emailContactPrincipal) {
      const conflitLiaison = detecterConflitLiaisonEmail(emailContactPrincipal, existantes);
      if (conflitLiaison) {
        return NextResponse.json(
          {
            erreur: `Cet e-mail de contact principal est déjà rattaché à la société « ${conflitLiaison.nom} » — un e-mail de contact ne peut lier qu'une seule société (liaison du portail entreprise).`,
          },
          { status: 409 }
        );
      }
    }

    const societe = await db.societe.create({
      data: {
        nom,
        nomNormalise: normaliserNom(nom) || null,
        actif: actif ?? true,
        ...(adresse ? { adresse } : {}),
        ...(telephone ? { telephone } : {}),
        ...(email ? { email } : {}),
        ...(nif ? { nif } : {}),
        ...(contactPrincipal ? { contactPrincipal } : {}),
        ...(emailContactPrincipal ? { emailContactPrincipal } : {}),
      },
    });

    // Audit log : création
    await logParametreChange({
      entite: 'Societe', entiteId: societe.id, champ: 'CREATION',
      ancienneValeur: null, nouvelleValeur: nom,
      modifiePar: userName, modifieParId: userId, objet: nom, request,
    });

    return NextResponse.json({ societe }, { status: 201 });
  } catch (error) {
    console.error("Erreur création société:", error);

    // Rempart dernier niveau : index unique partiel Societe_nomNormalise_unique
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code: string }).code === 'P2002'
    ) {
      return NextResponse.json(
        { erreur: 'Une société avec ce nom existe déjà (insensible à la casse et aux accents)' },
        { status: 409 }
      );
    }

    return NextResponse.json({ erreur: "Erreur lors de la création" }, { status: 500 });
  }
}

// DELETE — Supprimer une société (si elle n'a aucune dépendance)
//
// ─── BUG-004 — Suppression TRANSACTIONNELLE + dépendances complètes ─────────
// Avant : seuls les dossiers bloquaient la suppression ; les trois opérations
// (deleteMany barèmes → deleteMany contrats → delete societe) étaient
// exécutées HORS transaction — un échec à l'étape 2/3 (ex. appels de fonds
// rattachés à un contrat, courriels, sessions bot, mode de calcul d'appel de
// fonds) laissait la base INCOHÉRENTE : barèmes (et contrats) déjà supprimés,
// société encore présente.
// Maintenant :
//   1. TOUTES les dépendances bloquantes sont comptées AVANT (dossiers,
//      assurés, contrats, courriels, sessions bot, mode de calcul) — la
//      traçabilité (dossiers, paiements, historiques) est préservée : une
//      société référencée n'est JAMAIS supprimée en cascade ;
//   2. les suppressions (barèmes + contrats + société) s'exécutent dans UNE
//      transaction Prisma : tout échec → rollback COMPLET ;
//   3. le contrat d'« archivage » reste inchangé : une société avec
//      dépendances est désactivable (champ actif, PUT /api/technique/societes
//      / [id]) — jamais détruite avec ses données historiques.
export async function DELETE(request: NextRequest) {
  try {
    const authError = await checkAuth(request);
    if (authError) return authError;

    const { nom: userName, id: userId } = await getUserInfoFromRequest(request);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ erreur: "ID de société requis" }, { status: 400 });
    }

    // ─── 1. Dépendances bloquantes (traçabilité préservée) ──────────────────
    // Une société référencée par l'un de ces éléments n'est PAS supprimable :
    // ses données historiques (dossiers, paiements, contrats, appels de
    // fonds, courriels) doivent rester consultables. La voie propre est la
    // désactivation (Societe.actif) — déjà supportée par le schéma et l'UI.
    const [
      dossierCount,
      assureCount,
      contratCount,
      courrielCount,
      botSessionCount,
      modeCalculCount,
    ] = await Promise.all([
      db.dossier.count({ where: { societeId: id } }),
      db.assure.count({ where: { societeId: id } }),
      db.contrat.count({ where: { societeId: id } }),
      db.courriel.count({ where: { societeId: id } }),
      db.botSession.count({ where: { societeId: id } }),
      db.modeCalculAppelFonds.count({ where: { societeId: id } }),
    ]);

    const bloqueurs: string[] = [];
    if (dossierCount > 0) bloqueurs.push(`${dossierCount} dossier(s)`);
    if (assureCount > 0) bloqueurs.push(`${assureCount} assuré(s)`);
    if (contratCount > 0) bloqueurs.push(`${contratCount} contrat(s)`);
    if (courrielCount > 0) bloqueurs.push(`${courrielCount} courriel(s)`);
    if (botSessionCount > 0) bloqueurs.push(`${botSessionCount} session(s) bot`);
    if (modeCalculCount > 0) bloqueurs.push(`${modeCalculCount} configuration(s) d'appels de fonds`);
    if (bloqueurs.length > 0) {
      return NextResponse.json(
        { erreur: `Impossible de supprimer : ${bloqueurs.join(', ')} rattaché(s) à cette société. Utilisez la désactivation (archivage) pour préserver l'historique.` },
        { status: 409 }
      );
    }

    // ─── 2. Suppression ATOMIQUE (une seule transaction Prisma) ─────────────────
    // Barèmes → contrats → société : tout échec intermédiaire (contrainte FK
    // imprévue, perte de connexion…) entraîne le ROLLBACK complet — aucun
    // état intermédiaire à moitié supprimé.
    const societe = await db.$transaction(async (tx) => {
      const cible = await tx.societe.findUnique({ where: { id } });
      // Supprimer les barèmes d'abord
      await tx.bareme.deleteMany({ where: { societeId: id } });
      // Supprimer les contrats (sans dépendances — vérifié ci-dessus)
      await tx.contrat.deleteMany({ where: { societeId: id } });
      // Supprimer la société
      await tx.societe.delete({ where: { id } });
      return cible;
    });

    // Audit log : suppression
    if (societe) {
      await logParametreChange({
        entite: 'Societe', entiteId: id, champ: 'SUPPRESSION',
        ancienneValeur: societe.nom, nouvelleValeur: null,
        modifiePar: userName, modifieParId: userId, objet: societe.nom, societeId: id, request,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Erreur suppression société:", error);
    return NextResponse.json({ erreur: "Erreur lors de la suppression" }, { status: 500 });
  }
}
