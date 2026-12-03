import { NextRequest, NextResponse } from 'next/server';
import { lireTokenSession } from '@/lib/jwt-session';
import { compare, hash } from 'bcryptjs';
import { db } from '@/lib/db';
import { parseJsonBody } from '@/lib/validation/parse';
import { changerMotDePasseSchema } from '@/lib/validation';
import { verifierSessionUtilisateur } from '@/lib/session-revocation';

// POST /api/profil/changer-mot-de-passe
// Exige : ancienMotDePasse, nouveauMotDePasse
// Vérifie l'ancien mdp, hache le nouveau, trace dans HistoriqueParametre
//
// BUG-005 — Révocation immédiate des sessions : le changement de mot de passe
// incrémente Utilisateur.sessionVersion DANS LA MÊME TRANSACTION que la mise
// à jour du hash. Toute session ouverte du compte (JWT émis avant l'opération,
// y compris sur un autre appareil) porte une version périmée et est REFUSÉE à
// la première requête protégée (src/lib/session-revocation.ts). La session
// courante est révoquée elle aussi : la réponse porte sessionsRevoquees=true
// et l'appelant se reconnecte (comportement standard après changement de mdp).
export async function POST(request: NextRequest) {
  try {
    const token = await lireTokenSession(request);
    if (!token?.email) {
      return NextResponse.json({ erreur: 'Non authentifié' }, { status: 401 });
    }

    // P1 Révocation : état réel du compte relu en base (actif + version).
    const session = await verifierSessionUtilisateur(db, token);
    if (!session.ok) {
      return NextResponse.json({ erreur: session.erreur }, { status: session.statut });
    }

    // ─── Validation Zod centralisée (politique mot de passe partagée) ───────
    const parsed = await parseJsonBody(request, changerMotDePasseSchema);
    if (!parsed.success) return parsed.response;
    const { ancienMotDePasse, nouveauMotDePasse } = parsed.data;

    // Règle métier locale : le nouveau doit différer de l'ancien
    if (ancienMotDePasse === nouveauMotDePasse) {
      return NextResponse.json({ erreur: 'Le nouveau mot de passe doit être différent de l\'ancien' }, { status: 400 });
    }

    // Récupérer l'utilisateur avec le hash du mot de passe
    const user = await db.utilisateur.findUnique({
      where: { email: token.email as string },
      select: { id: true, password: true },
    });

    if (!user) {
      return NextResponse.json({ erreur: 'Utilisateur introuvable' }, { status: 404 });
    }

    // Vérifier l'ancien mot de passe
    const ancienValide = await compare(ancienMotDePasse, user.password);
    if (!ancienValide) {
      return NextResponse.json({ erreur: 'Ancien mot de passe incorrect' }, { status: 403 });
    }

    // Hacher et mettre à jour — révocation immédiate des sessions ouvertes :
    // hash ET incrément de sessionVersion dans la MÊME transaction (atomicité :
    // impossible d'avoir le mot de passe changé sans révocation, ni l'inverse).
    const nouveauHash = await hash(nouveauMotDePasse, 12);
    await db.$transaction(async (tx) => {
      await tx.utilisateur.update({
        where: { id: user.id },
        data: { password: nouveauHash, sessionVersion: { increment: 1 } },
      });
    });

    // Tracer dans HistoriqueParametre (fait tracé, jamais de secret)
    await db.historiqueParametre.create({
      data: {
        entite: 'Utilisateur',
        entiteId: user.id,
        champ: 'password',
        ancienneValeur: '******',
        nouvelleValeur: '******',
        modifiePar: user.id,
        metadonnees: JSON.stringify({ sessionsRevoquees: true }),
      },
    }).catch(() => {
      // Ne pas bloquer si l'historique échoue
    });

    return NextResponse.json({
      message: 'Mot de passe modifié avec succès. Toutes les sessions ouvertes ont été révoquées — veuillez vous reconnecter.',
      sessionsRevoquees: true,
    });
  } catch (error) {
    console.error('[PROFIL] Erreur changement mdp:', error);
    return NextResponse.json({ erreur: 'Erreur serveur' }, { status: 500 });
  }
}
