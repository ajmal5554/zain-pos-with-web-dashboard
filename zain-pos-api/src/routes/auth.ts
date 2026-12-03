import { Router } from 'express';
import { prisma } from '../lib/prisma';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { DASHBOARD_JWT_AUD, DASHBOARD_JWT_TYP, requireJwtSecret } from '../lib/security';

const router = Router();

const loginRateLimiter = createRateLimiter({
    name: 'auth_login',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => `${req.ip || 'unknown'}:${String(req.body?.username || '').trim().toLowerCase()}`,
    message: 'Too many login attempts. Please wait 15 minutes before trying again.',
});

export function mintDashboardToken(userId: string, tokenVersion = 1): string {
    return jwt.sign(
        {
            userId,
            typ: DASHBOARD_JWT_TYP,
            aud: DASHBOARD_JWT_AUD,
            tokenVersion,
        },
        requireJwtSecret(),
        { expiresIn: '30d' }
    );
}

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

router.post('/login', loginRateLimiter, async (req, res) => {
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

        const token = mintDashboardToken(user.id, Number((user as any).tokenVersion ?? 1));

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

router.post('/revoke-sessions', authMiddleware, async (req: AuthRequest, res) => {
    try {
        if (!req.userId) return res.status(401).json({ error: 'Unauthorized' });
        const updated = await prisma.user.update({
            where: { id: req.userId },
            data: { tokenVersion: { increment: 1 } },
            select: { id: true, username: true, tokenVersion: true },
        });
        await prisma.auditLog.create({
            data: {
                action: 'USER_SESSIONS_REVOKED',
                details: `All active dashboard and AI MCP sessions revoked for ${updated.username}`,
                userId: updated.id,
            },
        });
        const nextToken = mintDashboardToken(updated.id, Number((updated as any).tokenVersion ?? 1));
        return res.json({
            success: true,
            token: nextToken,
            tokenVersion: Number((updated as any).tokenVersion ?? 1),
        });
    } catch (error) {
        console.error('Revoke sessions error:', error);
        return res.status(500).json({ error: 'Failed to revoke active sessions' });
    }
});

export default router;
