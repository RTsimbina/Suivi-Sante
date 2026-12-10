import { NextResponse } from 'next/server';
import type { JWT } from 'next-auth/jwt';
import { lireTokenSession } from '@/lib/jwt-session';
import type { NextRequest } from 'next/server';
import { matchPermission } from '@/lib/api-permissions';
import { ciblePostConnexion } from '@/lib/navigation';
import { enTeteEgalSecret } from '@/lib/mail/api-auth';
import type { RoleType } from '@/lib/auth-context';

// ─── Routes publiquement accessibles (pas de token requis) ─────────────────

/** Pages accessibles sans authentification */
const PUBLIC_PAGES = ['/login', '/reset-password'];

/** Préfixes d'API qui sont toujours publics (auth, webhooks, infra) */
const PUBLIC_API_PREFIXES = [
  '/api/auth/',           // NextAuth login/logout/callback
  '/api/webhook/',        // WhatsApp, Telegram, Messenger
  '/api/setup',           // Initialisation DB
  '/api/health',          // Health check
  '/api/session/lockout', // Vérification verrouillage
];

// ─── En-têtes d'identité — injection middleware uniquement (A-07) ───────────
// Liste canonique des en-têtes d'identité que le middleware déduit du JWT de
// session. Inclut l'ancien « x-user-name » (remplacé par « x-user-nom ») pour
// purger aussi les faux en-têtes historiques encore envoyés par un client.
// A-07 : ces en-têtes sont SUPPRIMÉS de chaque requête entrante puis
// ré-injectés depuis le token validé — l'identité ne peut jamais venir du
// client (falsification impossible par requête HTTP construite à la main).
const EN_TETES_IDENTITE = [
  'x-user-id',
  'x-user-role',
  'x-user-email',
  'x-user-nom',
  'x-user-name',
  'x-user-societeid',
  'x-user-prestataireid',
] as const;

// ─── Middleware principal ───────────────────────────────────────────────────

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Autoriser les assets statiques et fichiers Next.js internes — sans
  // jamais court-circuiter /api (B-02) : un segment dynamique contenant un
  // point (ex. /api/dossiers/<id>./detail) doit suivre le pipeline complet
  // (purge A-07, réinjection depuis le JWT, matchPermission). L'heurétique
  // pathname.includes('.') est remplacée par une extension sur le dernier
  // segment uniquement ; toute sortie anticipée purge aussi les en-têtes
  // d'identité fournis par le client (invariant A-07 maintenu partout).
  const estCheminApi = pathname === '/api' || pathname.startsWith('/api/');
  const dernierSegment = pathname.split('/').pop() ?? '';
  const estAssetStatique =
    !estCheminApi &&
    (pathname.startsWith('/_next') ||
      pathname.startsWith('/favicon') ||
      /\.[a-zA-Z0-9]+$/.test(dernierSegment));
  if (estAssetStatique) {
    const entetesPurges = new Headers(request.headers);
    for (const enTete of EN_TETES_IDENTITE) entetesPurges.delete(enTete);
    return NextResponse.next({ request: { headers: entetesPurges } });
  }

  // ─── En-têtes de sécurité (appliqués à TOUTES les réponses) ──────────────
  const securityHeaders = new Headers();
  securityHeaders.set('X-Frame-Options', 'DENY');
  securityHeaders.set('X-Content-Type-Options', 'nosniff');
  securityHeaders.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  securityHeaders.set('X-XSS-Protection', '1; mode=block');
  securityHeaders.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  securityHeaders.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // Empêcher l'indexation par les moteurs de recherche (outil interne)
  securityHeaders.set('X-Robots-Tag', 'noindex, nofollow');

  // ─── CSP par nonce (CSP niveau 3) ─────────────────────────────────────────
  // Un nonce unique est généré pour CHAQUE requête de document. Next.js lit
  // l'en-tête CSP de la REQUÊTE (ci-dessous via requestHeaders) et applique
  // automatiquement le nonce à ses scripts inline (payload RSC, hydratation).
  // 'strict-dynamic' autorise les scripts chargés dynamiquement par un script
  // de confiance (chunks Next.js) tout en ignorant 'self'/'unsafe-inline'.
  // 'unsafe-eval' n'est conservé qu'en développement (React Fast Refresh).
  // Les scripts inline applicatifs (next-themes) reçoivent le nonce via
  // <ThemeProvider nonce> alimenté par l'en-tête x-nonce (src/app/layout.tsx).
  // style-src garde 'unsafe-inline' : requis par les attributs style dynamiques
  // de Radix/Tailwind, sans vecteur XSS significatif (recommandation Next.js).
  const nonce = btoa(crypto.randomUUID());
  const isDev = process.env.NODE_ENV !== 'production';
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    isDev ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
  securityHeaders.set('Content-Security-Policy', csp);

  // Le CSP + le nonce doivent être visibles de la REQUÊTE pour que le
  // renderer Next.js extraie le nonce, et de l'app via x-nonce (ThemeProvider).
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', csp);
  requestHeaders.set('x-nonce', nonce);
  // A-07 — Purger TOUT en-tête d'identité fourni par le client avant tout
  // passage : les routes publiques/machine (auth, webhooks, health, mail,
  // cron) ne doivent jamais voir une identité qu'elles n'ont pas validée.
  for (const enTete of EN_TETES_IDENTITE) {
    requestHeaders.delete(enTete);
  }

  const response = NextResponse.next({
    request: { headers: requestHeaders },
    headers: securityHeaders,
  });

  // 2. Autoriser les pages publiques
  if (PUBLIC_PAGES.some((p) => pathname === p || pathname.startsWith(p + '/'))) {
    // Si déjà connecté et sur /login, rediriger vers sa destination initiale
    // (callbackUrl local, jamais /login lui-même — sinon boucle) ou l'accueil
    if (pathname === '/login') {
      const token = await lireTokenSession(request);
      if (token) {
        const cible = ciblePostConnexion(request.nextUrl.searchParams.get('callbackUrl')) ?? '/';
        return NextResponse.redirect(new URL(cible, request.url));
      }
    }
    return response;
  }

  // 3. Autoriser les API publiques (auth, webhooks, etc.)
  if (PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return response;
  }

  // 3bis. Service de messagerie — appels machine (sans session NextAuth).
  // Les routes /api/mail/send et /api/mail/process acceptent aussi une clé API
  // (Bearer MAIL_API_KEY) ou le secret du cron Vercel (Bearer CRON_SECRET),
  // vérifié en durée constante ici pour franchir le gate de session.
  // Sans Bearer valide : suite normale (session requise).
  if (pathname.startsWith('/api/mail/send') || pathname.startsWith('/api/mail/process')) {
    const authHeader = request.headers.get('authorization');
    const machineOk =
      (await enTeteEgalSecret(authHeader, 'MAIL_API_KEY')) ||
      (await enTeteEgalSecret(authHeader, 'CRON_SECRET'));
    if (machineOk) {
      // A-07 : transmettre les en-têtes de requête PURGÉS (sans x-user-*),
    // pas les originaux — sinon un client forgeait son identité vers ces
    // routes machine.
    return NextResponse.next({
      request: { headers: requestHeaders },
      headers: securityHeaders,
    });
    }
  }

  // 3ter. Ordonnanceur Vercel Cron — /api/cron/* est appelé par l'ordonnanceur
  // Vercel avec `Authorization: Bearer CRON_SECRET` et SANS session NextAuth.
  // Sans ce passe dédié, ces routes tombaient dans le default-deny des
  // API_PERMISSIONS (403) : le rapport mensuel ne partait jamais en production.
  // Sans Bearer valide : 401 immédiat (fail-closed) — ces routes ne sont pas
  // destinées aux sessions navigateur. Développement local : toléré uniquement
  // si NODE_ENV=development ET CRON_SECRET non défini (même règle que la route).
  if (pathname.startsWith('/api/cron/')) {
    const authHeader = request.headers.get('authorization');
    const machineOk = await enTeteEgalSecret(authHeader, 'CRON_SECRET');
    const devSansSecret =
      process.env.NODE_ENV === 'development' && !process.env.CRON_SECRET;
    if (!machineOk && !devSansSecret) {
      return Response.json({ erreur: 'Non autorisé' }, { status: 401 });
    }
    // A-07 : transmettre les en-têtes de requête PURGÉS (sans x-user-*),
    // pas les originaux — sinon un client forgeait son identité vers ces
    // routes machine.
    return NextResponse.next({
      request: { headers: requestHeaders },
      headers: securityHeaders,
    });
  }

  // ─── À partir d'ici, tout nécessite une authentification ────────────────

  const token = await lireTokenSession(request);

  // 4. Pas de token → 401 pour API, redirect pour pages
  if (!token) {
    if (pathname.startsWith('/api/')) {
      return Response.json(
        { erreur: 'Non authentifié. Veuillez vous reconnecter.' },
        { status: 401 }
      );
    }
    const loginUrl = new URL('/login', request.url);
    // Destination initiale COMPLÈTE (pathname + query) : /?vue=technique&onglet=calcul
    // doit être restaurée intégralement après la connexion, pas seulement le
    // chemin — sinon l'utilisateur repart de la vue par défaut (perte de page).
    loginUrl.searchParams.set(
      'callbackUrl',
      pathname + (request.nextUrl.search || ''),
    );
    const loginResponse = NextResponse.redirect(loginUrl);
    // Propager les security headers sur la redirect aussi
    for (const [k, v] of securityHeaders.entries()) {
      loginResponse.headers.set(k, v);
    }
    return loginResponse;
  }

  const userRole = (token.role as string) || '';
  const userId = (token.id as string) || '';
  const userEmail = (token.email as string) || '';
  const userNom = (token.nom as string) || '';
  const userSocieteId = (token.societeId as string) || '';
  const userPrestataireId = (token.prestataireId as string) || '';

  // 5. Vérification automatique des permissions API
  //    (matchPermission : fonction UNIQUE partagée avec authorizeRequest,
  //    défense en profondeur sans duplication d'algorithme)
  if (pathname.startsWith('/api/')) {
    const permResult = matchPermission(pathname, request.method, userRole as RoleType);
    if (!permResult.allowed) {
      return Response.json(
        { erreur: permResult.error },
        { status: permResult.status }
      );
    }

    // Injecter les infos utilisateur dans les headers pour les routes API
    const requestHeaders = new Headers(request.headers);
    // A-07 : purger TOUT en-tête d'identité client (y compris l'ancien
    // « x-user-name », non réinjecté) AVANT d'injecter l'identité du JWT —
    // sinon un en-tête forgé non canonique passerait jusqu'à la route.
    for (const enTete of EN_TETES_IDENTITE) {
      requestHeaders.delete(enTete);
    }
    requestHeaders.set('x-user-id', userId);
    requestHeaders.set('x-user-role', userRole);
    requestHeaders.set('x-user-email', userEmail);
    requestHeaders.set('x-user-nom', userNom);
    // societeId depuis le JWT signé — écrase toute valeur client spoofée
    requestHeaders.set('x-user-societeid', userSocieteId);
    // prestataireId depuis le JWT signé — écrase toute valeur client spoofée
    requestHeaders.set('x-user-prestataireid', userPrestataireId);

    const apiResponse = NextResponse.next({
      request: { headers: requestHeaders },
    });
    for (const [k, v] of securityHeaders.entries()) {
      apiResponse.headers.set(k, v);
    }
    return apiResponse;
  }

  // 6. Pages protégées : le token existe, on laisse passer
  //    (le filtrage par rôle est géré côté client dans la navigation)
  return response;
}

// ─── Configuration du matcher ──────────────────────────────────────────────
// La logique de correspondance des permissions (matchPermission) vit dans
// src/lib/authorize.ts — unique source partagée entre le middleware et les
// routes API (défaut d'accès : toute route non déclarée est refusée).

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon|icon-192.png|icon-512.png|apple-touch-icon.png|logo-innova.png|robots.txt).*)',
  ],
};
