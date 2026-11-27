import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export interface AuthRequest extends Request {
    userId?: string;
}

export function isValidSyncSecret(providedSecret?: string | null): boolean {
    const configuredSecret = process.env.CLOUD_SYNC_SECRET;
    if (!configuredSecret || !providedSecret) return false;
    const expected = Buffer.from(configuredSecret, 'utf8');
    const provided = Buffer.from(providedSecret, 'utf8');
    return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
}

export const authMiddleware = async (req: AuthRequest, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
        return res.status(401).json({ error: 'No token provided' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string };
        if (typeof decoded.userId !== 'string' || !decoded.userId) {
            return res.status(401).json({ error: 'Invalid token' });
        }
        const user = await prisma.user.findUnique({ where: { id: decoded.userId }, select: { isActive: true } });
        if (!user?.isActive) return res.status(401).json({ error: 'Account is unavailable' });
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
