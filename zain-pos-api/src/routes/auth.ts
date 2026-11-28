import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { authMiddleware, type AuthRequest } from '../middleware/auth';

const router = Router();
const prisma = new PrismaClient();

const USER_PROFILE_SELECT = {
    id: true,
    username: true,
    name: true,
    role: true,
    isActive: true,
    permPrintSticker: true,
    permAddItem: true,
    permDeleteProduct: true,
    permVoidSale: true,
    permViewReports: true,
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
    permViewInsights: true,
    permManageCashDrawer: true,
    maxDiscount: true,
} as const;

router.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }

        const user = await prisma.user.findFirst({
            where: { username, isActive: true }
        });

        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Verify password:
        // 1) normal bcrypt hash
        // 2) legacy/plain password fallback (from old sync payloads), then auto-upgrade to bcrypt
        let isValidPassword = false;
        try {
            isValidPassword = await bcrypt.compare(password, user.password);
        } catch {
            isValidPassword = false;
        }
        if (!isValidPassword && user.password === password) {
            isValidPassword = true;
            const upgradedHash = await bcrypt.hash(password, 10);
            await prisma.user.update({
                where: { id: user.id },
                data: { password: upgradedHash }
            });
        }
        if (!isValidPassword) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const token = jwt.sign(
            { userId: user.id },
            process.env.JWT_SECRET!,
            { expiresIn: '365d' }
        );

        // Create audit log
        await prisma.auditLog.create({
            data: {
                action: 'USER_LOGIN',
                details: `User ${user.username} logged in`,
                userId: user.id
            }
        });

        const safeUser = await prisma.user.findUnique({
            where: { id: user.id },
            select: USER_PROFILE_SELECT
        });

        res.json({
            token,
            user: safeUser || {
                id: user.id,
                username: user.username,
                role: user.role,
                name: user.name
            }
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ error: 'Login failed' });
    }
});

router.get('/me', authMiddleware, async (req: AuthRequest, res) => {
    try {
        if (!req.userId) return res.status(401).json({ error: 'Unauthorized' });
        const user = await prisma.user.findUnique({
            where: { id: req.userId },
            select: USER_PROFILE_SELECT
        });
        if (!user || !user.isActive) {
            return res.status(401).json({ error: 'Account is unavailable' });
        }
        res.json({ user });
    } catch (error) {
        console.error('Auth me error:', error);
        res.status(500).json({ error: 'Failed to load user profile' });
    }
});

export default router;
