import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hash } from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { parseJsonBody } from '@/lib/validation/parse';
import { resetPasswordSchema } from '@/lib/validation';
import { limiterRouteSensible } from '@/lib/route-rate-limit';

export async function POST(request: NextRequest) {
  try {
    // ─── P1 : limitation par adresse IP avant même la lecture du corps ────
    // Protège la route contre le spam et limite le coût de la vérification
    // HMAC des jetons. La fenêtre FIXE se réinitialise d'elle-même : aucun
    // déblocage manuel n'est nécessaire (aucun blocage abusif des légitimes
    // — 10 requêtes / 15 min dépasse largement l'usage réel).
    const limiteIp = await limiterRouteSensible(request.headers, {
      prefixe: 'reset',
      ip: {
        envLimite: 'RESET_PASSWORD_IP_LIMIT',
        limiteDefaut: 10,
        envFenetre: 'RESET_PASSWORD_IP_WINDOW',
        fenetreDefaut: 900, // 15 minutes
      },
    });
    if (!limiteIp.ok) return limiteIp.reponse;

    // ─── Validation Zod centralisée (token requis, politique mot de passe) ──
    const parsed = await parseJsonBody(request, resetPasswordSchema);
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Token et nouveau mot de passe requis (min. 8 caractères, une lettre et un chiffre).' },
        { status: 400 }
      );
    }
    const { token, newPassword } = parsed.data;

    // Vérifier et décoder le token JWT
    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret) {
      console.error('[AUTH] NEXTAUTH_SECRET non configuré');
      return NextResponse.json(
        { message: 'Erreur de configuration du serveur.' },
        { status: 500 }
      );
    }

    let payload: { email: string; userId: string; purpose: string };
    try {
      payload = jwt.verify(token, secret) as typeof payload;
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) {
        return NextResponse.json(
          { message: 'Le lien de réinitialisation a expiré. Veuillez demander un nouveau lien.' },
          { status: 400 }
        );
      }
      return NextResponse.json(
        { message: 'Lien de réinitialisation invalide.' },
        { status: 400 }
      );
    }

    // Vérifier que le token est bien un token de réinitialisation
    if (payload.purpose !== 'password_reset') {
      console.warn(`[AUTH] Tentative d'utilisation d'un token invalide (purpose: ${payload.purpose})`);
      return NextResponse.json(
        { message: 'Lien de réinitialisation invalide.' },
        { status: 400 }
      );
    }

    // Vérifier que l'utilisateur existe toujours et est actif
    const user = await db.utilisateur.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, actif: true },
    });

    if (!user || !user.actif) {
      return NextResponse.json(
        { message: 'Compte introuvable ou désactivé.' },
        { status: 400 }
      );
    }

    // Vérifier que l'email correspond (sécurité supplémentaire)
    if (user.email !== payload.email) {
      console.warn(`[AUTH] Incohérence email token: ${payload.email} vs ${user.email}`);
      return NextResponse.json(
        { message: 'Lien de réinitialisation invalide.' },
        { status: 400 }
      );
    }

    // Hacher le nouveau mot de passe (bcrypt cost 12, même que l'API de création)
    const newPasswordHash = await hash(newPassword, 12);

    // Mettre à jour le mot de passe
    // BUG-005 — Révocation immédiate : l'incrément de sessionVersion DANS LA
    // MÊME mise à jour refuse tout jeton JWT émis avant la réinitialisation
    // (autres appareils, session volée) à la première requête protégée
    // (src/lib/session-revocation.ts) — un lien « mot de passe oublié » sans
    // révocation laisserait un attaquant connecté malgré le nouveau mot de passe.
    await db.utilisateur.update({
      where: { id: user.id },
      data: { password: newPasswordHash, sessionVersion: { increment: 1 } },
    });

    console.log(`[AUTH] Mot de passe réinitialisé avec succès pour : ${user.email} (sessions révoquées)`);

    return NextResponse.json({
      message: 'Mot de passe modifié avec succès. Toutes les sessions ouvertes ont été révoquées — veuillez vous reconnecter.',
      sessionsRevoquees: true,
    });
  } catch (error) {
    console.error('[AUTH] Erreur reset-password:', error);
    return NextResponse.json(
      { message: 'Une erreur est survenue. Veuillez réessayer.' },
      { status: 500 }
    );
  }
}