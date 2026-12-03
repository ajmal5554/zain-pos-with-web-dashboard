
import express from 'express';
import { prisma } from '../lib/prisma';
import bcrypt from 'bcryptjs';
import { createRateLimiter } from '../middleware/rateLimit';
import { timingSafeEqualString } from '../lib/security';

const router = express.Router();

const maintenanceRateLimiter = createRateLimiter({
    name: 'maintenance',
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many maintenance attempts. Try again later.',
});

// Secret key for maintenance operations
router.use(maintenanceRateLimiter);
router.use((_req, res, next) => {
    if (!process.env.MAINTENANCE_SECRET) {
        return res.status(503).json({ error: 'Maintenance access is not configured' });
    }
    next();
});

// WIPE ALL DATA (Except Users)
router.post('/reset', async (req, res) => {
    try {
        const { secret, confirm } = req.body;

        if (!timingSafeEqualString(secret, process.env.MAINTENANCE_SECRET)) {
            return res.status(403).json({ error: 'Unauthorized: Invalid maintenance secret' });
        }

        if (confirm !== true) {
            return res.status(400).json({ error: 'Confirmation required (confirm: true)' });
        }

        console.log('⚠️ STARTING FULL DATA WIPE (Preserving Users) ⚠️');

        // Delete in order of dependency (Child -> Parent)

        // 1. Transactional Data
        await prisma.saleItem.deleteMany({});
        await prisma.sale.deleteMany({});
        // await prisma.invoice.deleteMany({}); // Model does not exist
        await prisma.inventoryMovement.deleteMany({});
        await prisma.auditLog.deleteMany({});

        // 2. Product Data
        await prisma.productVariant.deleteMany({});
        await prisma.product.deleteMany({});

        // 3. Master Data
        await prisma.category.deleteMany({});
        await prisma.customer.deleteMany({});
        await prisma.setting.deleteMany({}); // If requested to clear settings too

        console.log('✅ DATA WIPE COMPLETED');

        res.json({
            success: true,
            message: 'All application data (Sales, Inventory, Customers) has been erased. Users were preserved.'
        });

    } catch (error: any) {
        console.error('Data reset failed:', error);
        res.status(500).json({ error: 'Reset failed', details: error.message });
    }
});

// RESET/CREATE WEB DASHBOARD LOGIN USER
router.post('/reset-dashboard-login', async (req, res) => {
    try {
        const { secret, username, password, name, role } = req.body;

        if (!timingSafeEqualString(secret, process.env.MAINTENANCE_SECRET)) {
            return res.status(403).json({ error: 'Unauthorized: Invalid maintenance secret' });
        }

        const finalUsername = (username || 'admin').toString().trim();
        const finalPassword = (password || '').toString();
        const finalName = (name || 'Dashboard Admin').toString().trim();
        const finalRole = (role || 'ADMIN').toString().toUpperCase() === 'ADMIN' ? 'ADMIN' : 'CASHIER';

        if (!finalUsername || !finalPassword) {
            return res.status(400).json({ error: 'username and password are required' });
        }

        const passwordHash = await bcrypt.hash(finalPassword, 10);
        const existingUser = await prisma.user.findFirst({
            where: { username: finalUsername }
        });

        const user = existingUser
            ? await prisma.user.update({
                where: { id: existingUser.id },
                data: {
                    password: passwordHash,
                    name: finalName,
                    role: finalRole,
                    isActive: true,
                    tokenVersion: { increment: 1 }
                }
            })
            : await prisma.user.create({
                data: {
                    username: finalUsername,
                    password: passwordHash,
                    name: finalName,
                    role: finalRole,
                    isActive: true
                }
            });

        await prisma.auditLog.create({
            data: {
                action: 'DASHBOARD_LOGIN_RESET',
                details: `Dashboard login reset for ${user.username} via maintenance endpoint`,
                userId: user.id
            }
        });

        return res.json({
            success: true,
            message: 'Dashboard login reset successfully',
            user: { username: user.username, role: user.role, isActive: user.isActive }
        });
    } catch (error: any) {
        console.error('Reset dashboard login failed:', error);
        return res.status(500).json({ error: 'Failed to reset dashboard login', details: error.message });
    }
});

export default router;
