import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
    __zainPosPrisma?: PrismaClient;
};

/** Shared Cloud Postgres PrismaClient singleton (prevents Supabase/PgBouncer pool exhaustion). */
export const prisma: PrismaClient =
    globalForPrisma.__zainPosPrisma ||
    new PrismaClient({
        log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });

if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.__zainPosPrisma = prisma;
}
