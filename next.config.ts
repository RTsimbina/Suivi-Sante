import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: true,

  // ─── Paquets serveur externalisés (jamais bundlés par Turbopack) ─────
  // node-postgres (@prisma/adapter-pg → pg) requiert des built-ins Node
  // (dns/fs/net/tls) : externalisé, il est tracé par nft dans les fonctions
  // Node au lieu d'être bundlé — indispensable depuis le moteur Prisma sans
  // Rust (engineType="client", schema.prisma).
  serverExternalPackages: ['pg', '@prisma/adapter-pg'],

  // ─── Exclusions du tracing des fonctions (budget Functions Storage) ──
  // nft inclut des répertoires entiers dès qu'un require est calculé : le
  // client Prisma généré (moteur sans Rust, engineType="client") embarquait
  // ainsi le binaire Rust inutilisé ET les variantes WASM de TOUS les
  // fournisseurs (cockroachdb, mysql, sqlserver, sqlite) — ~55 Mo inutiles
  // PAR fonction × 100 fonctions ≈ 5,5 Go par déploiement. On garde uniquement
  // query_compiler_bg.postgresql (nécessaire au moteur client sans Rust) — les
  // variantes des autres fournisseurs ET le moteur WASM Edge (query_engine_bg)
  // sont exclus : validés inutiles au runtime (tests de fumée avec fichiers
  // masqués, transaction + requêtes réelles PostgreSQL).
  outputFileTracingExcludes: {
    '*': [
      '**/node_modules/.prisma/client/libquery_engine-*',
      '**/node_modules/@prisma/client/runtime/libquery_engine-*',
      '**/node_modules/.prisma/client/runtime/query_engine_bg.cockroachdb.*',
      '**/node_modules/.prisma/client/runtime/query_engine_bg.mysql.*',
      '**/node_modules/.prisma/client/runtime/query_engine_bg.sqlserver.*',
      '**/node_modules/.prisma/client/runtime/query_engine_bg.sqlite.*',
      '**/node_modules/.prisma/client/runtime/query_engine_bg.postgresql.*',
      '**/node_modules/.prisma/client/runtime/query_engine_bg.postgresql.mjs',
      '**/node_modules/.prisma/client/runtime/query_compiler_bg.cockroachdb.*',
      '**/node_modules/.prisma/client/runtime/query_compiler_bg.mysql.*',
      '**/node_modules/.prisma/client/runtime/query_compiler_bg.sqlserver.*',
      '**/node_modules/.prisma/client/runtime/query_compiler_bg.sqlite.*',
      '**/node_modules/@prisma/client/runtime/query_engine_bg.cockroachdb.*',
      '**/node_modules/@prisma/client/runtime/query_engine_bg.mysql.*',
      '**/node_modules/@prisma/client/runtime/query_engine_bg.sqlserver.*',
      '**/node_modules/@prisma/client/runtime/query_engine_bg.sqlite.*',
      '**/node_modules/@prisma/client/runtime/query_engine_bg.postgresql.*',
      '**/node_modules/@prisma/client/runtime/query_engine_bg.postgresql.mjs',
      '**/node_modules/@prisma/client/runtime/query_compiler_bg.cockroachdb.*',
      '**/node_modules/@prisma/client/runtime/query_compiler_bg.mysql.*',
      '**/node_modules/@prisma/client/runtime/query_compiler_bg.sqlserver.*',
      '**/node_modules/@prisma/client/runtime/query_compiler_bg.sqlite.*',
    ],
  },

  // ─── En-têtes de sécurité sur les fichiers statiques ──────────────────
  // Le middleware (proxy.ts) couvre les pages/API dynamiques mais son matcher
  // exclut _next/static. On applique les mêmes en-têtes ici pour les assets.
  async headers() {
    return [
      {
        source: "/_next/static/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-XSS-Protection", value: "1; mode=block" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob:",
              "font-src 'self' data:",
              "connect-src 'self'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
        ],
      },
      {
        // Couvrir aussi les autres assets hors _next/static
        source: "/:path((?!_next/static|_next/image|api|login|portail|reset-password).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;