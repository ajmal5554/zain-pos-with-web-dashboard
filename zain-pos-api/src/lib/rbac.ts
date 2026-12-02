import { Response } from 'express';
import { User } from '@prisma/client';
import { prisma } from './prisma';
import { type AuthRequest } from '../middleware/auth';

export async function getAuthActor(req: AuthRequest): Promise<User | null> {
    if (!req.userId) return null;
    return prisma.user.findUnique({ where: { id: req.userId } });
}

export async function requireAnyPermission(
    req: AuthRequest,
    res: Response,
    check: (actor: User) => boolean,
    errorMessage = 'You do not have permission to view this section'
): Promise<User | null> {
    const actor = await getAuthActor(req);
    if (!actor || !actor.isActive) {
        res.status(401).json({ error: 'Unauthorized' });
        return null;
    }
    if (actor.role === 'ADMIN' || check(actor)) {
        return actor;
    }
    res.status(403).json({ error: errorMessage });
    return null;
}
