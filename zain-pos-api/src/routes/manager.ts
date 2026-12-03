import { Router } from 'express';
import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { authMiddleware, isValidSyncSecret, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import { getShopId } from '../lib/runtime';
import { mintDashboardToken } from './auth';
import { getPublicOrigin, mintMcpAccessToken } from './oauth';
import {
    AI_MANAGER_CONFIG_KEY,
    AI_MANAGER_IDEAS_STATE_KEY,
    DEFAULT_CLOUD_MANAGER_CONFIG,
    askCloudManager,
    getCloudManagerOverview,
    loadCloudManagerConfig,
    maskKey,
    refreshCloudIdeas,
    resolveCloudGeminiKey,
} from '../services/managerCloud';

const router = Router();

// Sync-secret-protected proxy endpoints so Desktop POS can share Cloud Gemini key without duplicating it
router.post('/proxy-ask', async (req, res) => {
    if (!isValidSyncSecret(req.header('x-sync-secret'))) {
        return res.status(401).json({ success: false, error: 'Unauthorized sync proxy request.' });
    }
    try {
        const { report, question, history } = req.body || {};
        if (!question || typeof question !== 'string') {
            return res.status(400).json({ success: false, error: 'Question is required.' });
        }
        const fakeAdmin = { role: 'ADMIN', permViewCostPrice: Boolean(report?.costAccessGranted) } as any;
        const result = await askCloudManager(prisma, fakeAdmin, question, history || [], report);
        return res.json({ success: true, data: result });
    } catch (err: any) {
        return res.status(500).json({ success: false, error: err?.message || 'Proxy AI ask failed.' });
    }
});

router.post('/proxy-ideas', async (req, res) => {
    if (!isValidSyncSecret(req.header('x-sync-secret'))) {
        return res.status(401).json({ success: false, error: 'Unauthorized sync proxy request.' });
    }
    try {
        const { report } = req.body || {};
        const fakeAdmin = { role: 'ADMIN', permViewCostPrice: Boolean(report?.costAccessGranted) } as any;
        const ideas = await refreshCloudIdeas(prisma, fakeAdmin, report);
        return res.json({ success: true, data: ideas });
    } catch (err: any) {
        return res.status(500).json({ success: false, error: err?.message || 'Proxy AI ideas failed.' });
    }
});

router.use(authMiddleware);

router.get('/overview', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights),
        'Missing permission: AI Store Manager / Insights'
    );
    if (!actor) return;

    try {
        const data = await getCloudManagerOverview(prisma, actor);
        res.json({ success: true, data });
    } catch (err: any) {
        console.error('Manager overview error:', err);
        res.status(500).json({ success: false, error: err?.message || 'Failed to load AI Store Manager overview' });
    }
});

router.post('/ask', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights),
        'Missing permission: AI Store Manager / Insights'
    );
    if (!actor) return;

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 1000) {
        return res.status(400).json({ success: false, error: 'Enter a valid question (under 1000 characters).' });
    }

    try {
        const result = await askCloudManager(
            prisma,
            actor,
            question,
            Array.isArray(req.body?.history) ? req.body.history : []
        );
        res.json({ success: true, data: result });
    } catch (err: any) {
        console.error('Manager ask error:', err);
        res.status(500).json({ success: false, error: err?.message || 'Could not answer store question' });
    }
});

router.post('/ideas/refresh', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights),
        'Missing permission: AI Store Manager / Insights'
    );
    if (!actor) return;

    try {
        const fresh = await refreshCloudIdeas(prisma, actor);
        const overview = await getCloudManagerOverview(prisma, actor);
        res.json({ success: true, data: { fresh, overview } });
    } catch (err: any) {
        console.error('Manager refresh ideas error:', err);
        res.status(500).json({ success: false, error: err?.message || 'Could not refresh ideas' });
    }
});

router.get('/config', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights || u.permEditSettings),
        'Missing permission to read AI Manager settings'
    );
    if (!actor) return;

    try {
        const cfg = await loadCloudManagerConfig(prisma);
        const resolvedKey = await resolveCloudGeminiKey(prisma);
        const { geminiApiKey, ...safe } = cfg;
        res.json({
            success: true,
            data: {
                ...safe,
                hasGeminiKey: Boolean(resolvedKey),
                maskedGeminiKey: maskKey(geminiApiKey || resolvedKey),
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err?.message || 'Failed to load config' });
    }
});

router.post('/config', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permEditSettings),
        'Missing permission: edit settings'
    );
    if (!actor) return;

    try {
        const current = await loadCloudManagerConfig(prisma);
        const body = req.body || {};
        const clamp = (val: unknown, min: number, max: number, def: number) => {
            const n = Number(val);
            return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
        };
        const next = {
            ...DEFAULT_CLOUD_MANAGER_CONFIG,
            ...current,
            minGrossMarginPercent: clamp(body.minGrossMarginPercent, 0, 60, current.minGrossMarginPercent),
            deadStockDays: clamp(body.deadStockDays, 14, 365, current.deadStockDays),
            slowStockDays: clamp(body.slowStockDays, 7, 180, current.slowStockDays),
            leadTimeDays: clamp(body.leadTimeDays, 0, 90, current.leadTimeDays),
            bufferDays: clamp(body.bufferDays, 1, 90, current.bufferDays),
            highBillDiscountPercent: clamp(body.highBillDiscountPercent, 1, 80, current.highBillDiscountPercent),
            includeTaxInFloorCheck:
                typeof body.includeTaxInFloorCheck === 'boolean'
                    ? body.includeTaxInFloorCheck
                    : current.includeTaxInFloorCheck,
            autoApplyMobileDirectives:
                typeof body.autoApplyMobileDirectives === 'boolean'
                    ? body.autoApplyMobileDirectives
                    : current.autoApplyMobileDirectives,
            geminiApiKey:
                typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()
                    ? body.geminiApiKey.trim()
                    : current.geminiApiKey || '',
        };
        await prisma.setting.upsert({
            where: { key: AI_MANAGER_CONFIG_KEY },
            update: { value: JSON.stringify(next) },
            create: { key: AI_MANAGER_CONFIG_KEY, value: JSON.stringify(next) },
        });
        const resolved = await resolveCloudGeminiKey(prisma);
        const { geminiApiKey, ...safe } = next;
        res.json({
            success: true,
            data: { ...safe, hasGeminiKey: Boolean(resolved), maskedGeminiKey: maskKey(geminiApiKey || resolved) },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err?.message || 'Failed to save config' });
    }
});

router.post('/actions', async (req: AuthRequest, res) => {
    const input = req.body || {};
    const type = String(input.type || '');
    const shopId = getShopId();

    if (type === 'APPLY_SAFE_PRICE' || type === 'DEACTIVATE_VARIANT') {
        const actor = await requireAnyPermission(
            req,
            res,
            (u) => Boolean(u.permManageProducts),
            'Missing permission: manage products'
        );
        if (!actor) return;

        const variantId = String(input.variantId || '');
        if (!variantId) return res.status(400).json({ success: false, error: 'Variant ID is required.' });

        const variant = await prisma.productVariant.findUnique({
            where: { id: variantId },
            include: { product: true },
        });
        if (!variant) return res.status(404).json({ success: false, error: 'Variant not found in Cloud database.' });

        const requestedOpId =
            typeof input.operationId === 'string' && input.operationId.trim()
                ? input.operationId.trim().slice(0, 80)
                : '';
        if (requestedOpId) {
            const existingOp = await (prisma as any).managerDirective
                .findUnique?.({ where: { operationId: requestedOpId } })
                .catch(() => null);
            if (existingOp) {
                return res.json({
                    success: true,
                    mode: 'QUEUED_FOR_PC',
                    directiveId: existingOp.id,
                    operationId: requestedOpId,
                    idempotentReplay: true,
                    message: `Already queued for Shop PC (${existingOp.summary}).`,
                });
            }
        }

        const operationId = requestedOpId || crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        const preconditionJson = JSON.stringify({
            expectedIsActive: Boolean(variant.isActive),
            expectedSellingPriceRupees: Number(variant.sellingPrice),
            expectedMrpRupees: Number(variant.mrp),
            expectedCostPriceRupees: Number(variant.costPrice || 0),
        });

        let summary = '';
        if (type === 'APPLY_SAFE_PRICE') {
            const price = Number(input.newSellingPriceRupees);
            if (!Number.isFinite(price) || price <= 0 || price > variant.mrp) {
                return res.status(400).json({ success: false, error: `Enter a valid price up to MRP ₹${variant.mrp}.` });
            }
            summary = `Change "${variant.product.name}${variant.size ? ` (${variant.size})` : ''}" price to ₹${price}`;
        } else {
            summary = `Stop & deactivate "${variant.product.name}${variant.size ? ` (${variant.size})` : ''}"`;
        }

        const directive = await prisma.managerDirective.create({
            data: {
                shopId,
                operationId,
                actionType: type,
                summary,
                payloadJson: JSON.stringify({ ...input, operationId }),
                preconditionJson,
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: actor.name || actor.username,
                approvedById: actor.id,
                approvedAt: new Date(),
                expiresAt,
            } as any,
        });

        await prisma.auditLog.create({
            data: {
                action: `MOBILE_MANAGER_${type}`,
                details: `${summary} (queued from Mobile Dashboard by ${actor.username})`,
                userId: actor.id,
            },
        });

        return res.json({
            success: true,
            mode: 'QUEUED_FOR_PC',
            directiveId: directive.id,
            message: `Approved! Queued for the Shop PC to apply on the next sync (${summary}).`,
        });
    }

    if (type === 'SET_IDEA_STATUS') {
        const actor = await requireAnyPermission(
            req,
            res,
            (u) => Boolean(u.permViewInsights),
            'Missing permission: AI Store Manager'
        );
        if (!actor) return;

        const ideaId = String(input.ideaId || '');
        const status = String(input.status || '');
        if (!ideaId || !['NEW', 'SAVED', 'DISMISSED', 'TRIAL_CREATED'].includes(status)) {
            return res.status(400).json({ success: false, error: 'Invalid idea status.' });
        }

        let state: any = { statuses: {}, customIdeas: [], lastIdeaRefreshAt: null };
        try {
            const row = await prisma.setting.findUnique({ where: { key: AI_MANAGER_IDEAS_STATE_KEY } });
            if (row?.value) state = { ...state, ...JSON.parse(row.value) };
        } catch {}
        state.statuses[ideaId] = status;
        await prisma.setting.upsert({
            where: { key: AI_MANAGER_IDEAS_STATE_KEY },
            update: { value: JSON.stringify(state) },
            create: { key: AI_MANAGER_IDEAS_STATE_KEY, value: JSON.stringify(state) },
        });

        await prisma.managerDirective.create({
            data: {
                shopId,
                actionType: type,
                summary: `Mark idea ${ideaId} as ${status}`,
                payloadJson: JSON.stringify(input),
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: actor.name || actor.username,
            },
        });

        return res.json({ success: true, mode: 'APPLIED', message: `Idea saved as ${status.toLowerCase()}.` });
    }

    return res.status(400).json({ success: false, error: 'Unsupported action on Mobile Dashboard.' });
});

// Returns the public MCP endpoint URL and optionally mints a long-lived personal Bearer token
router.get('/mcp-info', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights),
        'Missing permission: AI Store Manager'
    );
    if (!actor) return;

    const origin = getPublicOrigin(req);
    res.json({
        success: true,
        data: {
            mcpUrl: `${origin}/mcp`,
            sseUrl: `${origin}/mcp/sse`,
            oauthMetadataUrl: `${origin}/.well-known/oauth-protected-resource`,
            username: actor.username,
        },
    });
});

router.post('/mcp-token', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights),
        'Missing permission: AI Store Manager'
    );
    if (!actor) return;

    const origin = getPublicOrigin(req);
    const allowActions = Boolean(req.body?.allowActions) && (actor.role === 'ADMIN' || Boolean(actor.permManageProducts));
    const scope = allowActions ? 'mcp:read mcp:actions' : 'mcp:read';
    const token = mintMcpAccessToken(actor.id, scope, origin, Number((actor as any).tokenVersion ?? 1));

    await prisma.auditLog.create({
        data: {
            action: 'MCP_PERSONAL_TOKEN_CREATED',
            details: `Generated personal MCP access token (${scope}) for ${actor.username}`,
            userId: actor.id,
        },
    });

    res.json({
        success: true,
        data: {
            mcpUrl: `${origin}/mcp`,
            sseUrl: `${origin}/mcp/sse`,
            token,
            scope,
            expiresInDays: 30,
        },
    });
});

router.post('/revoke-ai-sessions', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewInsights),
        'Missing permission: AI Store Manager'
    );
    if (!actor) return;

    const updated = await prisma.user.update({
        where: { id: actor.id },
        data: { tokenVersion: { increment: 1 } },
        select: { id: true, tokenVersion: true, username: true },
    });

    await prisma.auditLog.create({
        data: {
            action: 'AI_MCP_SESSIONS_REVOKED',
            details: `Revoked all AI & web sessions for ${updated.username} (tokenVersion -> ${(updated as any).tokenVersion})`,
            userId: updated.id,
        },
    });

    const nextToken = mintDashboardToken(updated.id, Number((updated as any).tokenVersion ?? 1));
    return res.json({
        success: true,
        token: nextToken,
        tokenVersion: Number((updated as any).tokenVersion ?? 1),
        message: 'All previous AI MCP and remote sessions have been revoked.',
    });
});

export default router;
