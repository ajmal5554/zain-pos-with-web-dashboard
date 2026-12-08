import bcrypt from 'bcryptjs';
import { prisma } from './lib/prisma';

export async function ensureLocalDefaults() {
    if (!process.env.JWT_SECRET) {
        process.env.JWT_SECRET = 'zain-pos-local-dev-secret';
        console.warn('JWT_SECRET is not set. Using a local development fallback.');
    }

    // Mark any legacy __replaced_ sales as REPLACED so they are excluded from dashboard lists and totals
    const legacyReplaced = await prisma.sale.updateMany({
        where: {
            billNo: { contains: '__replaced_' },
            status: { not: 'REPLACED' }
        },
        data: { status: 'REPLACED' }
    });
    if (legacyReplaced.count > 0) {
        console.log(`Marked ${legacyReplaced.count} legacy __replaced_ sale(s) as REPLACED.`);
    }

    const userCount = await prisma.user.count();
    if (userCount > 0) return;

    const passwordHash = await bcrypt.hash('admin123', 10);
    await prisma.user.create({
        data: {
            username: 'admin',
            password: passwordHash,
            name: 'Administrator',
            role: 'ADMIN',
            isActive: true,
            permEditSettings: true,
            permManageProducts: true,
            permViewSales: true,
            permViewGstReports: true,
            permEditSales: true,
            permManageInventory: true,
            permManageUsers: true,
            permViewCostPrice: true,
            permChangePayment: true,
            permDeleteAudit: true,
            permBulkUpdate: true,
            permBackDateSale: true,
            permViewInsights: true
        }
    });

    console.log('Created default dashboard login: admin / admin123');
}
