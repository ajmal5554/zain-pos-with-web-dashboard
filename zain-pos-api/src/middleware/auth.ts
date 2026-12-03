import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import {
    DASHBOARD_JWT_AUD,
    DASHBOARD_JWT_TYP,
    requireJwtSecret,
    timingSafeEqualString,
} from '../lib/security';

export interface AuthRequest extends Request {
    userId?: string;
}

export function isValidSyncSecret(providedSecret?: string | null): boolean {
    return timingSafeEqualString(providedSecret, process.env.CLOUD_SYNC_SECRET);
}

export const authMiddleware = async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = String(req.headers.authorization || '').trim();
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
        return res.status(401).json({ error: 'No token provided' });
    }

    try {
        const decoded = jwt.verify(token, requireJwtSecret()) as {
            userId?: string;
            typ?: string;
            aud?: string;
            tokenVersion?: number;
        };
        if (typeof decoded?.userId !== 'string' || !decoded.userId) {
            return res.status(401).json({ error: 'Invalid token' });
        }
        if (decoded.typ !== DASHBOARD_JWT_TYP || decoded.aud !== DASHBOARD_JWT_AUD) {
            return res.status(401).json({ error: 'Invalid token context' });
        }
        const user = await prisma.user.findUnique({
            where: { id: decoded.userId },
            select: { isActive: true, tokenVersion: true },
        });
        if (!user?.isActive) return res.status(401).json({ error: 'Account is unavailable' });
        const expectedVersion = Number((user as any).tokenVersion ?? 1);
        const tokenVersion = Number(decoded.tokenVersion);
        if (!Number.isInteger(tokenVersion) || tokenVersion !== expectedVersion) {
            return res.status(401).json({ error: 'Session revoked. Please sign in again.' });
        }
        req.userId = decoded.userId;
        next();
    } catch (error) {
        if (error instanceof jwt.JsonWebTokenError) return res.status(401).json({ error: 'Invalid token' });
        next(error);
    }
};

/**
 * Allows either Desktop POS x-sync-secret header OR authenticated Dashboard JWT user.
 */
export async function requireSyncOrJwtAuth(req: Request, res: Response, next: NextFunction) {
    const syncHeader = req.header('x-sync-secret');
    if (syncHeader) {
        if (isValidSyncSecret(syncHeader)) {
            return next();
        }
        return res.status(401).json({ error: 'Invalid sync authentication.' });
    }
    return authMiddleware(req as AuthRequest, res, next);
}
