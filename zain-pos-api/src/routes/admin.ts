import { Router } from 'express';
import { prisma } from '../lib/prisma';
import bcrypt from 'bcryptjs';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { redactSettingRow } from '../lib/security';

const router = Router();

router.use(authMiddleware);

async function getActor(req: AuthRequest) {
    if (!req.userId) return null;

    return prisma.user.findUnique({
        where: { id: req.userId }
    });
}

async function requireManageUsers(req: AuthRequest, res: any) {
    const actor = await getActor(req);
    if (!actor) {
        res.status(401).json({ error: 'Unauthorized' });
        return null;
    }
    if (actor.role !== 'ADMIN' && !actor.permManageUsers) {
        res.status(403).json({ error: 'Missing permission: manage users' });
        return null;
    }
    return actor;
}

async function requireEditSettings(req: AuthRequest, res: any) {
    const actor = await getActor(req);
    if (!actor) {
        res.status(401).json({ error: 'Unauthorized' });
        return null;
    }
    if (actor.role !== 'ADMIN' && !actor.permEditSettings) {
        res.status(403).json({ error: 'Missing permission: edit settings' });
        return null;
    }
    return actor;
}

router.get('/users', async (req: AuthRequest, res) => {
    const actor = await requireManageUsers(req, res);
    if (!actor) return;

    const users = await prisma.user.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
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
            createdAt: true,
            updatedAt: true
        }
    });

    res.json(users);
});

router.post('/users', async (req: AuthRequest, res) => {
    const actor = await requireManageUsers(req, res);
    if (!actor) return;

    const { username, password, name, role = 'CASHIER' } = req.body || {};
    if (!username || !password || !name) {
        return res.status(400).json({ error: 'username, password, and name are required' });
    }
    const targetRole = role === 'ADMIN' ? 'ADMIN' : 'CASHIER';
    if (targetRole === 'ADMIN' && actor.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Only an Administrator can create ADMIN accounts' });
    }
    if (String(password).length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const existing = await prisma.user.findFirst({ where: { username } });
    if (existing) {
        return res.status(400).json({ error: 'Username already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
        data: {
            username,
            password: passwordHash,
            name,
            role: targetRole
        },
        select: {
            id: true,
            username: true,
            name: true,
            role: true,
            isActive: true
        }
    });

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_USER_CREATED',
            details: `User ${user.username} created from web dashboard by ${actor.username}`,
            userId: actor.id
        }
    });

    res.status(201).json(user);
});

router.patch('/users/:id', async (req: AuthRequest, res) => {
    const actor = await requireManageUsers(req, res);
    if (!actor) return;

    const id = String(req.params.id);
    const allowedFields = [
        'name', 'role', 'isActive',
        'permPrintSticker', 'permAddItem', 'permDeleteProduct', 'permVoidSale', 'permViewReports',
        'permEditSettings', 'permManageProducts', 'permViewSales', 'permViewGstReports',
        'permEditSales', 'permManageInventory', 'permManageUsers', 'permViewCostPrice',
        'permChangePayment', 'permDeleteAudit', 'permBulkUpdate', 'permBackDateSale',
        'permViewInsights', 'permManageCashDrawer', 'maxDiscount'
    ] as const;

    const data: Record<string, any> = Object.fromEntries(
        Object.entries(req.body || {}).filter(([key]) => (allowedFields as readonly string[]).includes(key))
    );

    if (Object.keys(data).length === 0) {
        return res.status(400).json({ error: 'No allowed fields provided' });
    }

    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) {
        return res.status(404).json({ error: 'User not found' });
    }

    // Prevent horizontal/vertical privilege escalation by non-ADMIN user managers
    if (actor.role !== 'ADMIN') {
        if (existing.role === 'ADMIN') {
            return res.status(403).json({ error: 'Only an Administrator can modify an ADMIN account' });
        }
        if (data.role !== undefined && data.role !== existing.role) {
            return res.status(403).json({ error: 'Only an Administrator can change user roles' });
        }
        for (const key of Object.keys(data)) {
            if (key.startsWith('perm') && data[key] === true && !(actor as any)[key]) {
                return res.status(403).json({ error: `Cannot grant permission "${key}" that you do not hold` });
            }
        }
        if (data.maxDiscount !== undefined && Number(data.maxDiscount) > Number(actor.maxDiscount || 0)) {
            return res.status(403).json({ error: 'Cannot set a max discount cap higher than your own' });
        }
    }

    const updatePayload: Record<string, any> = { ...data };
    if (data.isActive === false || (data.role !== undefined && data.role !== existing.role)) {
        updatePayload.tokenVersion = { increment: 1 };
    }

    const updated = await prisma.user.update({
        where: { id },
        data: updatePayload,
        select: {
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
            maxDiscount: true
        }
    });

    const changesList: string[] = [];
    if (data.maxDiscount !== undefined && existing?.maxDiscount !== data.maxDiscount) {
        changesList.push(`Max discount cap changed to ${data.maxDiscount}% (was ${existing?.maxDiscount || 0}%)`);
    }
    if (data.role && existing?.role !== data.role) {
        changesList.push(`Role changed from ${existing?.role} to ${data.role}`);
    }
    if (data.name && existing?.name !== data.name) {
        changesList.push(`Name changed to "${data.name}"`);
    }
    const permKeys = Object.keys(data).filter(k => k.startsWith('perm') && (existing as any)?.[k] !== (data as any)[k]);
    if (permKeys.length > 0) {
        changesList.push(`Permissions updated: ${permKeys.map(k => `${k.replace('perm', '')} (${(data as any)[k] ? 'Enabled' : 'Disabled'})`).join(', ')}`);
    }

    const detailsText = changesList.length > 0
        ? `Admin ${actor.name || actor.username} updated user "${updated.name || updated.username}": ${changesList.join('; ')}`
        : `User ${updated.username} updated from web dashboard by ${actor.username}`;

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_USER_UPDATED',
            details: detailsText,
            userId: actor.id
        }
    });

    res.json(updated);
});

router.patch('/users/:id/password', async (req: AuthRequest, res) => {
    const actor = await requireManageUsers(req, res);
    if (!actor) return;

    const id = String(req.params.id);
    const { password } = req.body || {};
    if (!password || String(password).length < 6) {
        return res.status(400).json({ error: 'Password is required (minimum 6 characters)' });
    }

    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
    if (!target) {
        return res.status(404).json({ error: 'User not found' });
    }
    if (target.role === 'ADMIN' && actor.role !== 'ADMIN' && actor.id !== target.id) {
        return res.status(403).json({ error: 'Only an Administrator can reset an ADMIN password' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    await prisma.user.update({
        where: { id },
        data: {
            password: passwordHash,
            tokenVersion: { increment: 1 },
        }
    });

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_PASSWORD_UPDATED',
            details: `Password updated from web dashboard by ${actor.username}`,
            userId: actor.id
        }
    });

    res.json({ success: true });
});

router.get('/settings', async (req: AuthRequest, res) => {
    const actor = await requireEditSettings(req, res);
    if (!actor) return;

    const keys = typeof req.query.keys === 'string'
        ? req.query.keys.split(',').map((key) => key.trim()).filter(Boolean)
        : [];

    const settings = await prisma.setting.findMany({
        where: keys.length ? { key: { in: keys } } : undefined,
        orderBy: { key: 'asc' }
    });

    res.json(settings.map((s) => redactSettingRow(s)));
});

router.put('/settings/:key', async (req: AuthRequest, res) => {
    const actor = await requireEditSettings(req, res);
    if (!actor) return;

    const key = String(req.params.key);
    const { value } = req.body || {};
    if (typeof value !== 'string') {
        return res.status(400).json({ error: 'value must be a string' });
    }

    const setting = await prisma.setting.upsert({
        where: { key },
        update: { value },
        create: { key, value }
    });

    await prisma.auditLog.create({
        data: {
            action: 'REMOTE_SETTING_UPDATED',
            details: `Setting ${key} updated from web dashboard by ${actor.username}`,
            userId: actor.id
        }
    });

    res.json(setting);
});

router.post('/sales/restore-replaced', async (req: AuthRequest, res) => {
    const actor = await getActor(req);
    if (!actor) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    if (actor.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Only an Administrator can restore replaced invoices' });
    }

    const rawBillNos: unknown[] = Array.isArray(req.body?.billNos) ? req.body.billNos : [];
    const billNos: string[] = Array.from(
        new Set(rawBillNos.map((b) => String(b ?? '').trim()).filter(Boolean))
    );
    const dryRun = Boolean(req.body?.dryRun);

    if (billNos.length === 0 || billNos.length > 50) {
        return res.status(400).json({ error: 'Provide between 1 and 50 billNos' });
    }

    const results: Array<{
        billNo: string;
        action: 'RESTORED' | 'PREVIEW' | 'SKIPPED';
        reason?: string;
        previousActive?: { id: string; grandTotal: number; status: string };
        restoredRecord?: { id: string; grandTotal: number; status: string };
    }> = [];

    for (const billNo of billNos) {
        const currentActive = await prisma.sale.findUnique({
            where: { billNo },
            select: { id: true, billNo: true, grandTotal: true, status: true },
        });

        const replacedCandidates = await prisma.sale.findMany({
            where: {
                billNo: { startsWith: `${billNo}__replaced_` },
                status: 'REPLACED',
            },
            orderBy: { updatedAt: 'desc' },
            select: { id: true, billNo: true, grandTotal: true, status: true },
        });

        if (replacedCandidates.length === 0) {
            results.push({
                billNo,
                action: 'SKIPPED',
                reason: 'No REPLACED backup version found for this billNo',
                ...(currentActive ? { previousActive: { id: currentActive.id, grandTotal: currentActive.grandTotal, status: currentActive.status } } : {}),
            });
            continue;
        }

        const targetToRestore = replacedCandidates[0];

        if (dryRun) {
            results.push({
                billNo,
                action: 'PREVIEW',
                ...(currentActive ? { previousActive: { id: currentActive.id, grandTotal: currentActive.grandTotal, status: currentActive.status } } : {}),
                restoredRecord: { id: targetToRestore.id, grandTotal: targetToRestore.grandTotal, status: 'COMPLETED' },
            });
            continue;
        }

        await prisma.$transaction(async (tx) => {
            if (currentActive && currentActive.id !== targetToRestore.id) {
                await tx.sale.update({
                    where: { id: currentActive.id },
                    data: {
                        billNo: `${billNo}__superseded_${currentActive.id.slice(0, 8)}`,
                        status: 'REPLACED',
                    },
                });
            }

            await tx.sale.update({
                where: { id: targetToRestore.id },
                data: {
                    billNo,
                    status: 'COMPLETED',
                },
            });

            await tx.auditLog.create({
                data: {
                    action: 'REMOTE_SALE_RESTORED',
                    details: `Restored bill #${billNo} (id=${targetToRestore.id}, total=${targetToRestore.grandTotal}) over ${currentActive ? `id=${currentActive.id}, total=${currentActive.grandTotal}` : 'none'} by ${actor.username}`,
                    userId: actor.id,
                },
            });
        });

        results.push({
            billNo,
            action: 'RESTORED',
            ...(currentActive ? { previousActive: { id: currentActive.id, grandTotal: currentActive.grandTotal, status: currentActive.status } } : {}),
            restoredRecord: { id: targetToRestore.id, grandTotal: targetToRestore.grandTotal, status: 'COMPLETED' },
        });
    }

    res.json({ dryRun, results });
});

export default router;
