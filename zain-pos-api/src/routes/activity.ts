import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import {
    CATEGORY_MAP,
    getActionCategory,
    getActionSeverity,
    isRoutineLoginAction,
    isSyncNoiseAction,
    type AuditCategory,
} from '../lib/auditContract';

const router = Router();

router.use(authMiddleware);
router.use(async (req: AuthRequest, res, next) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permDeleteAudit),
        'Missing permission to view activity logs'
    );
    if (!actor) return;
    return next();
});

// Metadata for filters: distinct actions and active operators
router.get('/meta', async (_req, res) => {
    try {
        const [users, actionGroups] = await Promise.all([
            prisma.user.findMany({
                select: { id: true, name: true, role: true, username: true },
                orderBy: { name: 'asc' }
            }),
            prisma.auditLog.groupBy({
                by: ['action'],
                _count: { action: true },
                orderBy: { _count: { action: 'desc' } }
            })
        ]);

        res.json({
            users,
            actions: actionGroups.map(g => ({
                action: g.action,
                count: g._count.action,
                severity: getActionSeverity(g.action),
            })),
            categories: Object.keys(CATEGORY_MAP) as AuditCategory[]
        });
    } catch (error) {
        console.error('Failed to fetch activity meta:', error);
        res.status(500).json({ error: 'Failed to fetch activity metadata' });
    }
});

// Get activity logs with rich filtering & pagination
router.get('/', async (req, res) => {
    try {
        const {
            startDate,
            endDate,
            action,
            category,
            userId,
            search,
            severity
        } = req.query;

        const page = Math.max(1, parseInt(req.query.page as string) || 1);
        const limit = req.query.limit === 'all' || req.query.limit === '0'
            ? undefined
            : Math.min(2000, Math.max(1, parseInt(req.query.limit as string) || 200));

        const includeSystem = req.query.includeSystem !== 'false' && req.query.hideSync !== 'true';
        const hideLogins = req.query.hideLogins === 'true';
        const isPaginated = req.query.paginate === 'true';

        // Build Prisma WHERE condition dynamically
        const where: any = {};

        // 1. Date range filter
        if (startDate || endDate) {
            where.createdAt = {};
            if (startDate) {
                const start = new Date(startDate as string);
                if (!isNaN(start.getTime())) {
                    where.createdAt.gte = start;
                }
            }
            if (endDate) {
                const end = new Date(endDate as string);
                if (!isNaN(end.getTime())) {
                    where.createdAt.lte = end;
                }
            }
        }

        // 2. Determine allowed action pool from explicit action, category, and severity filters
        let allowedActions: string[] | null = null;
        const intersectActions = (nextList: string[]) => {
            const nextSet = new Set(nextList);
            allowedActions = allowedActions === null
                ? [...nextSet]
                : allowedActions.filter((a) => nextSet.has(a));
        };

        const needsDistinctActions =
            (category && typeof category === 'string' && category.toLowerCase() !== 'all') ||
            (severity && typeof severity === 'string' && severity.toUpperCase() !== 'ALL');
        const distinctActionNames = needsDistinctActions
            ? (await prisma.auditLog.groupBy({ by: ['action'] })).map((row) => row.action)
            : [];

        if (action && typeof action === 'string' && action !== 'ALL') {
            const actionList = action.split(',').map(a => a.trim().toUpperCase()).filter(Boolean);
            if (actionList.length > 0) {
                intersectActions(actionList);
            }
        }

        if (category && typeof category === 'string' && category.toLowerCase() !== 'all') {
            const catKey = category.toLowerCase() as AuditCategory;
            const staticList = CATEGORY_MAP[catKey] || [];
            const dynamicList = distinctActionNames.filter((act) => getActionCategory(act) === catKey);
            intersectActions([...staticList, ...dynamicList]);
        }

        if (severity && typeof severity === 'string' && severity.toUpperCase() !== 'ALL') {
            const targetSeverity = severity.toUpperCase();
            const matchedBySeverity = distinctActionNames.filter((act) => getActionSeverity(act) === targetSeverity);
            intersectActions(matchedBySeverity);
        }

        if (allowedActions !== null) {
            const finalActions = (allowedActions as string[]).filter((act) => {
                if (!includeSystem && isSyncNoiseAction(act)) return false;
                if (hideLogins && isRoutineLoginAction(act)) return false;
                return true;
            });
            if (finalActions.length === 0) {
                res.set('X-Total-Count', '0');
                return res.json(isPaginated ? { logs: [], total: 0, page, limit: limit || 0, totalPages: 1 } : []);
            }
            where.action = finalActions.length === 1 ? finalActions[0] : { in: finalActions };
        } else {
            const notClauses: any[] = [];
            if (!includeSystem) {
                notClauses.push({ action: { startsWith: 'SYNC_' } }, { action: { startsWith: 'DATA_SYNC' } });
            }
            if (hideLogins) {
                notClauses.push({ action: 'USER_LOGIN' }, { action: 'USER_LOGOUT' });
            }
            if (notClauses.length > 0) {
                where.NOT = notClauses;
            }
        }

        // 4. User filter
        if (userId && typeof userId === 'string' && userId !== 'ALL') {
            where.userId = userId;
        }

        // 5. Search keyword
        if (search && typeof search === 'string' && search.trim()) {
            const term = search.trim();
            where.OR = [
                { details: { contains: term, mode: 'insensitive' } },
                { action: { contains: term, mode: 'insensitive' } },
                { user: { name: { contains: term, mode: 'insensitive' } } },
                { user: { username: { contains: term, mode: 'insensitive' } } }
            ];
        }

        // Execute count and query
        const [total, logs] = await Promise.all([
            prisma.auditLog.count({ where }),
            prisma.auditLog.findMany({
                where,
                take: limit,
                skip: limit ? (page - 1) * limit : undefined,
                orderBy: { createdAt: 'desc' },
                include: {
                    user: {
                        select: { id: true, name: true, role: true, username: true }
                    }
                }
            })
        ]);

        res.set('X-Total-Count', String(total));

        if (isPaginated) {
            res.json({
                logs,
                total,
                page,
                limit: limit || total,
                totalPages: limit ? Math.ceil(total / limit) : 1
            });
        } else {
            res.json(logs);
        }
    } catch (error) {
        console.error('Activity logs error:', error);
        res.status(500).json({ error: 'Failed to fetch activity logs' });
    }
});

export default router;
