import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
// Effet de bord voulu : sérialisation JSON des Decimal en number (affichage).
// Les calculs métier restent en Decimal — voir src/lib/money.ts.
import './decimal-serialization'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// ─── Résolution de l'URI de base (avec chaîne de secours) ───────────────
// Incident du 30/11 : la DATABASE_URL posée manuellement sur Vercel pointait
// vers une base injoignable (/api/health → 503 « db: erreur », tous les
// logins en 401), et la variable GitHub du même nom était vide. Les variables
// gérées par l'intégration Neon↔Vercel (POSTGRES_PRISMA_URL — URI pooled
// prête pour Prisma, puis POSTGRES_URL) restent, elles, maintenues à jour
// automatiquement par Neon, y compris après une rotation de mot de passe.
//
// PRIORITÉ : la variable d'intégration d'abord (source de vérité auto-gérée),
// puis DATABASE_URL (convention canonique du dépôt — workflows, docs,
// prisma/schema.prisma : elle reste indispensable aux outils CLI : migrate,
// seed, pg_dump), puis POSTGRES_URL, puis le fichier SQLite du socle de
// développement local. Toute édition de DATABASE_URL sur Vercel n'est prise
// en compte que si l'intégration Neon est débranchée — voir le commentaire
// ci-dessus et docs/comptes-demonstration.md.
function resoudreUriBase(): string | undefined {
  return (
    process.env.POSTGRES_PRISMA_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    undefined
  )
}

/**
 * URI PostgreSQL réellement utilisée par le client Prisma du runtime
 * (chaîne de résolution resoudreUriBase). Exportée pour BUG-007 : le rate
 * limiter (src/lib/rate-limit.ts) doit choisir son backend Postgres selon LA
 * MÊME URI que le runtime — pas seulement DATABASE_URL. Sinon, quand
 * POSTGRES_PRISMA_URL est la seule configurée (intégration Neon), le
 * limiteur basculait à tort en stockage mémoire (compteurs non partagés
 * entre instances) alors qu'un Postgres partagé parfaitement opérationnel
 * existait.
 * Ne renvoie JAMAIS la valeur (secret) : uniquement l'existence/le schéma.
 */
export function uriBaseResolue(): string | undefined {
  return resoudreUriBase()
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Moteur client sans Rust (schema.prisma : engineType = "client") — la
    // connexion passe par node-postgres (@prisma/adapter-pg) au lieu du binaire
    // query_engine, allégeant chaque fonction serverless de ~45 Mo.
    adapter: new PrismaPg({ connectionString: resoudreUriBase() }),
    log: ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
