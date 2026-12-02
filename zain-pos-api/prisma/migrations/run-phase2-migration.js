#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { PrismaClient } = require('@prisma/client');

async function main() {
    if (process.env.DIRECT_URL && !process.env.DATABASE_URL) {
        process.env.DATABASE_URL = process.env.DIRECT_URL;
    }
    const prisma = new PrismaClient();
    const sqlPath = path.join(__dirname, '20261202_phase2_retail_foundation.sql');
    const raw = fs.readFileSync(sqlPath, 'utf8');
    const statements = raw
        .split(';')
        .map((s) => s.replace(/--.*$/gm, '').trim())
        .filter(Boolean);

    try {
        for (const stmt of statements) {
            await prisma.$executeRawUnsafe(stmt);
        }
        console.log(`Applied Phase 2 migration cleanly (${statements.length} SQL statements).`);
    } finally {
        await prisma.$disconnect();
    }
}

main().catch((err) => {
    console.error('Phase 2 migration failed:', err);
    process.exit(1);
});
