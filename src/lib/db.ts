import { PrismaClient } from '@prisma/client'
// Effet de bord voulu : sérialisation JSON des Decimal en number (affichage).
// Les calculs métier restent en Decimal — voir src/lib/money.ts.
import './decimal-serialization'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// ─── Résolution de l'URI de base (avec chaîne de secours) ───────────────────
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

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasourceUrl: resoudreUriBase(),
    log: ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
