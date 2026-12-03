const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');
const ts = require('typescript');
const bcrypt = require('bcryptjs');

const root = path.resolve(__dirname, '..');
const apiDist = path.join(root, 'zain-pos-api', 'dist');
const express = require(path.join(root, 'zain-pos-api', 'node_modules', 'express'));
const jwt = require(path.join(root, 'zain-pos-api', 'node_modules', 'jsonwebtoken'));

function buildPhase6CloudMock(seed) {
    const settings = new Map(Object.entries(seed.settings || {}));
    const jtis = new Map();
    const auditLogs = [...(seed.auditLogs || [])];
    const notifications = [...(seed.notifications || [])];
    const directives = [...(seed.directives || [])];

    const matchUserWhere = (u, where) => {
        if (!where) return true;
        if (where.id !== undefined && u.id !== where.id) return false;
        if (where.username !== undefined && u.username !== where.username) return false;
        if (where.isActive !== undefined && u.isActive !== where.isActive) return false;
        return true;
    };

    const client = {
        user: {
            findUnique: async ({ where }) => seed.users.find((u) => matchUserWhere(u, where)) || null,
            findFirst: async ({ where }) => seed.users.find((u) => matchUserWhere(u, where)) || null,
            findMany: async () => seed.users,
            create: async ({ data }) => {
                const row = {
                    id: crypto.randomUUID(),
                    tokenVersion: 1,
                    isActive: true,
                    permViewReports: true,
                    permViewSales: false,
                    permViewInsights: false,
                    permEditSettings: false,
                    permManageUsers: false,
                    permManageProducts: false,
                    permManageInventory: false,
                    permViewCostPrice: false,
                    maxDiscount: 0,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                    ...data,
                };
                seed.users.push(row);
                return row;
            },
            update: async ({ where, data }) => {
                const u = seed.users.find((x) => matchUserWhere(x, where));
                if (!u) throw new Error('User not found');
                for (const [k, v] of Object.entries(data)) {
                    if (v && typeof v === 'object' && typeof v.increment === 'number') {
                        u[k] = Number(u[k] ?? 1) + v.increment;
                    } else {
                        u[k] = v;
                    }
                }
                u.updatedAt = new Date();
                return u;
            },
        },
        oAuthTokenJti: {
            create: async ({ data }) => {
                if (jtis.has(data.jti)) {
                    const err = new Error('Unique constraint failed');
                    err.code = 'P2002';
                    throw err;
                }
                jtis.set(data.jti, { ...data, usedAt: new Date() });
                return jtis.get(data.jti);
            },
            upsert: async ({ where, update, create }) => {
                const cur = jtis.get(where.jti);
                const row = cur ? { ...cur, ...update } : { ...create, usedAt: new Date() };
                jtis.set(where.jti, row);
                return row;
            },
            findUnique: async ({ where }) => jtis.get(where.jti) || null,
        },
        setting: {
            findUnique: async ({ where }) =>
                settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
            findMany: async ({ where } = {}) => {
                const prefix = where?.key?.startsWith;
                const ins = where?.key?.in;
                return [...settings.entries()]
                    .filter(([k]) => (prefix ? k.startsWith(prefix) : ins ? ins.includes(k) : true))
                    .map(([key, value]) => ({ key, value }));
            },
            upsert: async ({ where, update, create }) => {
                const value = settings.has(where.key) ? update.value : create.value;
                settings.set(where.key, value);
                return { key: where.key, value };
            },
        },
        auditLog: {
            count: async () => auditLogs.length,
            groupBy: async () => [],
            findMany: async () => auditLogs,
            create: async ({ data }) => {
                const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
                auditLogs.push(row);
                return row;
            },
        },
        notification: {
            findMany: async () => notifications,
            create: async ({ data }) => {
                const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
                notifications.push(row);
                return row;
            },
        },
        pushSubscription: { findMany: async () => [] },
        category: { findMany: async () => [] },
        product: { findMany: async () => seed.products || [] },
        productVariant: {
            findUnique: async ({ where }) => {
                for (const p of seed.products || []) {
                    const v = (p.variants || []).find((x) => x.id === where.id);
                    if (v) return { ...v, product: p };
                }
                return null;
            },
            findMany: async () => (seed.products || []).flatMap((p) => (p.variants || []).map((v) => ({ ...v, product: p }))),
            count: async () => 1,
        },
        productVariantGarmentProfile: { findMany: async () => [] },
        purchaseLineSummary: { findMany: async () => [] },
        creditNoteSummary: { findMany: async () => [] },
        sale: { findMany: async () => seed.sales || [], count: async () => (seed.sales || []).length, aggregate: async () => ({ _sum: { grandTotal: 0, taxAmount: 0 }, _count: { id: 0 } }) },
        refund: { findMany: async () => [] },
        exchange: { findMany: async () => [] },
        customer: { findMany: async () => seed.customers || [], count: async () => (seed.customers || []).length },
        cashRegister: { findMany: async () => [], count: async () => 0 },
        inventoryMovement: { findMany: async () => [] },
        storeManagerSnapshot: { findUnique: async () => null },
        managerDirective: {
            findMany: async ({ where } = {}) =>
                directives.filter((d) => (!where?.status ? true : d.status === where.status)),
            findUnique: async ({ where }) =>
                directives.find((d) => (where.id ? d.id === where.id : d.operationId === where.operationId)) || null,
            findFirst: async ({ where } = {}) =>
                directives.find((d) => (!where?.operationId || d.operationId === where.operationId) && (!where?.id || d.id === where.id)) || null,
            create: async ({ data }) => {
                const row = { id: crypto.randomUUID(), attemptCount: 0, createdAt: new Date(), ...data };
                directives.push(row);
                return row;
            },
            update: async ({ where, data }) => {
                const row = directives.find((d) => d.id === where.id);
                if (row) Object.assign(row, data);
                return row;
            },
            updateMany: async ({ where, data }) => {
                let count = 0;
                for (const d of directives) {
                    if (where.id && d.id !== where.id) continue;
                    if (where.shopId && d.shopId !== where.shopId) continue;
                    if (where.status && d.status !== where.status) continue;
                    if (where.expiresAt?.lt && (!d.expiresAt || new Date(d.expiresAt) >= where.expiresAt.lt)) continue;
                    Object.assign(d, data);
                    count++;
                }
                return { count };
            },
        },
        whatsAppContact: {
            findUnique: async () => null,
            findMany: async () => [],
            upsert: async ({ create }) => create,
            update: async ({ data }) => data,
        },
        whatsAppMessage: {
            findUnique: async () => null,
            findMany: async () => seed.waMessages || [],
            create: async ({ data }) => ({ id: crypto.randomUUID(), createdAt: new Date(), ...data }),
        },
        whatsAppDispatchStatus: { findMany: async () => [] },
        socialCommentReply: { findMany: async () => [] },
        socialQueueItem: { findMany: async () => [] },
        socialStrategySnapshot: { findMany: async () => [] },
    };

    return { client, settings, jtis, auditLogs, notifications, directives };
}

test('Phase 6 Security: JWT context isolation, tokenVersion revocation, single-use OAuth codes, SSRF, RBAC, secrets, phone masking, and rate limits', async () => {
    process.env.JWT_SECRET = 'phase6-super-strong-secret-key-999';
    process.env.CLOUD_SYNC_SECRET = 'phase6-sync-secret-abc';
    process.env.MAINTENANCE_SECRET = 'phase6-maint-secret-xyz';
    process.env.META_APP_SECRET = 'meta-webhook-test-secret';

    const ownerHash = await bcrypt.hash('ownerpass123', 6);
    const managerHash = await bcrypt.hash('managerpass123', 6);
    const limitedHash = await bcrypt.hash('limitedpass123', 6);

    const seed = {
        users: [
            {
                id: 'u-owner',
                username: 'owner',
                password: ownerHash,
                name: 'Shop Owner',
                role: 'ADMIN',
                isActive: true,
                tokenVersion: 1,
                permViewInsights: true,
                permViewCostPrice: true,
                permManageProducts: true,
                permManageUsers: true,
                permEditSettings: true,
                permViewSales: true,
                permViewReports: true,
                maxDiscount: 50,
            },
            {
                id: 'u-mgr',
                username: 'usermanager',
                password: managerHash,
                name: 'NonAdmin UserMgr',
                role: 'CASHIER',
                isActive: true,
                tokenVersion: 1,
                permManageUsers: true,
                permEditSettings: false,
                permViewInsights: false,
                permManageProducts: false,
                permViewCostPrice: false,
                permViewSales: true,
                permViewReports: false,
                maxDiscount: 10,
            },
            {
                id: 'u-limited',
                username: 'cashier_low',
                password: limitedHash,
                name: 'Low Priv Cashier',
                role: 'CASHIER',
                isActive: true,
                tokenVersion: 1,
                permManageUsers: false,
                permEditSettings: false,
                permViewInsights: false,
                permManageProducts: false,
                permManageInventory: false,
                permViewCostPrice: false,
                permViewSales: false,
                permViewReports: false,
                permViewGstReports: false,
                permEditSales: false,
                permDeleteAudit: false,
                maxDiscount: 0,
            },
        ],
        settings: {
            GEMINI_API_KEY: 'AIzaSySecretKey12345678',
            WHATSAPP_WEBHOOK_CONFIG: JSON.stringify({
                metaPhoneNumberId: '12345',
                metaAccessToken: 'EAA_SECRET_META_TOKEN_9876',
                verifyToken: 'my_verify_secret_4444',
                appSecret: 'meta-webhook-test-secret',
                autoReplyEnabled: false,
                forwardPhone: '919037106449',
                autoReplyMessage: 'Hi',
                cooldownHours: 6,
            }),
            STORE_NAME: 'Zain Gents Palace',
        },
        products: [
            {
                id: 'prod-1',
                name: 'Twill Overshirt',
                taxRate: 5,
                isActive: true,
                category: { name: 'Shirts' },
                variants: [
                    {
                        id: 'var-1',
                        productId: 'prod-1',
                        sku: 'TWO-L',
                        barcode: '610001',
                        size: 'L',
                        color: 'Color',
                        mrp: 1600,
                        sellingPrice: 1350,
                        costPrice: 700,
                        stock: 8,
                        minStock: 3,
                        isActive: true,
                        createdAt: new Date(),
                    },
                ],
            },
        ],
        waMessages: [
            {
                customerPhone: '9847001122',
                customerName: 'Salim 9847001122',
                direction: 'INBOUND',
                type: 'text',
                body: 'Call 9847 001 122 or 0467-2201234 about barcode 8901234567890 price',
                status: 'DELIVERED',
                createdAt: new Date(),
            },
        ],
        notifications: [
            {
                id: 'notif-1',
                shopId: 'default-shop',
                type: 'whatsapp_inbound',
                title: 'WhatsApp: +919847001122',
                message: 'Check +91 98470 01122 for EAN 8901234567890',
                read: false,
                createdAt: new Date(),
            },
        ],
    };

    const mockDb = buildPhase6CloudMock(seed);
    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === '@prisma/client') {
            return { PrismaClient: function () { return mockDb.client; } };
        }
        return origLoad.apply(this, arguments);
    };

    let server;
    try {
        const sec = require(path.join(apiDist, 'lib', 'security.js'));
        sec.clearConsumedJtiCacheForTests();
        const helpers = require(path.join(apiDist, 'services', 'mcpHelpers.js'));
        const { oauthRouter, wellKnownRouter } = require(path.join(apiDist, 'routes', 'oauth.js'));
        const mcpRouter = require(path.join(apiDist, 'routes', 'mcp.js')).default;
        const authRouter = require(path.join(apiDist, 'routes', 'auth.js')).default;
        const adminRouter = require(path.join(apiDist, 'routes', 'admin.js')).default;
        const salesRouter = require(path.join(apiDist, 'routes', 'sales.js')).default;
        const invoicesRouter = require(path.join(apiDist, 'routes', 'invoices.js')).default;
        const customersRouter = require(path.join(apiDist, 'routes', 'customers.js')).default;
        const activityRouter = require(path.join(apiDist, 'routes', 'activity.js')).default;
        const inventoryRouter = require(path.join(apiDist, 'routes', 'inventory.js')).default;
        const managerRouter = require(path.join(apiDist, 'routes', 'manager.js')).default;
        const whatsappRouter = require(path.join(apiDist, 'routes', 'whatsapp.js')).default;
        const maintenanceRouter = require(path.join(apiDist, 'routes', 'maintenance.js')).default;
        const syncRouter = require(path.join(apiDist, 'routes', 'sync.js')).default;

        const app = express();
        app.use(express.json({
            verify: (req, _res, buf) => {
                req.rawBody = buf;
            },
        }));
        app.use(express.urlencoded({ extended: true }));
        app.use('/.well-known', wellKnownRouter);
        app.use('/oauth', oauthRouter);
        app.use('/mcp', mcpRouter);
        app.use('/api/auth', authRouter);
        app.use('/api/admin', adminRouter);
        app.use('/api/sales', salesRouter);
        app.use('/api/invoices', invoicesRouter);
        app.use('/api/customers', customersRouter);
        app.use('/api/activity', activityRouter);
        app.use('/api/inventory', inventoryRouter);
        app.use('/api/manager', managerRouter);
        app.use('/api/whatsapp', whatsappRouter);
        app.use('/api/maintenance', maintenanceRouter);
        app.use('/api/sync', syncRouter);

        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        // A. Pure security unit checks: SSRF, IPv6/v4 private ranges, fail-closed prod JWT_SECRET, CORS, phone masking
        assert.equal(sec.isPrivateIpAddress('127.0.0.1'), true);
        assert.equal(sec.isPrivateIpAddress('169.254.169.254'), true);
        assert.equal(sec.isPrivateIpAddress('::1'), true);
        assert.equal(sec.isPrivateIpAddress('fc00::1'), true);
        assert.equal(sec.isPrivateIpAddress('fe80::1'), true);
        assert.equal(sec.isPrivateIpAddress('::ffff:127.0.0.1'), true);
        assert.equal(sec.isPrivateIpAddress('8.8.8.8'), false);
        await assert.rejects(() => sec.assertSafeExternalHttpsUrl('http://claude.ai/meta.json'), /HTTPS/);
        await assert.rejects(() => sec.assertSafeExternalHttpsUrl('https://169.254.169.254/latest/meta-data'), /Private/i);
        await assert.rejects(() => sec.assertSafeExternalHttpsUrl('https://[::1]/meta.json'), /Private/i);

        const origEnv = { NODE_ENV: process.env.NODE_ENV, JWT_SECRET: process.env.JWT_SECRET, CORS_ORIGIN: process.env.CORS_ORIGIN };
        try {
            process.env.NODE_ENV = 'production';
            process.env.JWT_SECRET = '';
            assert.throws(() => sec.validateStartupSecurityConfig(), /JWT_SECRET/);
            process.env.CORS_ORIGIN = '*';
            process.env.JWT_SECRET = 'prod-valid-secret-key-123456';
            const corsStar = sec.buildCorsOptions();
            assert.equal(corsStar.credentials, false);
        } finally {
            process.env.NODE_ENV = origEnv.NODE_ENV;
            process.env.JWT_SECRET = origEnv.JWT_SECRET;
            process.env.CORS_ORIGIN = origEnv.CORS_ORIGIN;
        }

        // Phone masking & search oracle hardening
        assert.equal(helpers.maskPhone('1234'), '****');
        assert.equal(helpers.maskPhone('9847001122'), '******1122');
        const maskedFreeText = helpers.maskPhonesInText(
            'EAN 8901234567890 SKU 5100012345 Call 9847 001 122 or +91-98470-01122 or 0467-2201234'
        );
        assert.match(maskedFreeText, /8901234567890/);
        assert.match(maskedFreeText, /5100012345/);
        assert.doesNotMatch(maskedFreeText, /9847\s*001\s*122/);
        assert.doesNotMatch(maskedFreeText, /98470/);
        assert.doesNotMatch(maskedFreeText, /2201234/);
        assert.equal(helpers.phoneMatchesSearch('9847001122', '1122'), true);
        assert.equal(helpers.phoneMatchesSearch('9847001122', '9847'), false);
        assert.equal(helpers.phoneMatchesSearch('9847001122', '01122'), false);

        // B. Login & Dashboard vs MCP JWT Isolation + URL ?token= rejection
        const loginOwner = await (
            await fetch(`${baseUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'owner', password: 'ownerpass123' }),
            })
        ).json();
        assert.ok(loginOwner.token);

        // Using dashboard JWT directly on /mcp MUST fail
        const dashOnMcp = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${loginOwner.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
        });
        assert.equal(dashOnMcp.status, 401);

        // OAuth DCR + PKCE + CSP headers + Single-use Code + Rotating Refresh Token
        const reg = await (
            await fetch(`${baseUrl}/oauth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ client_name: 'Phase6 Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
            })
        ).json();
        const verifier = crypto.randomBytes(32).toString('base64url');
        const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

        const authGet = await fetch(
            `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(reg.client_id)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&code_challenge=${challenge}&code_challenge_method=S256`
        );
        assert.equal(authGet.status, 200);
        assert.match(authGet.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
        assert.equal(authGet.headers.get('x-frame-options'), 'DENY');

        const authPost = await fetch(`${baseUrl}/oauth/authorize`, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: reg.client_id,
                redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                code_challenge: challenge,
                code_challenge_method: 'S256',
                username: 'owner',
                password: 'ownerpass123',
                allow_actions: '1',
            }),
        });
        const authCode = new URL(authPost.headers.get('location')).searchParams.get('code');

        // Missing client_id/redirect_uri on /oauth/token must reject
        const missingClientRes = await fetch(`${baseUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'authorization_code', code: authCode, code_verifier: verifier }),
        });
        assert.equal(missingClientRes.status, 400);

        const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code: authCode,
                client_id: reg.client_id,
                redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                code_verifier: verifier,
            }),
        });
        assert.equal(tokenRes.status, 200);
        const tokens1 = await tokenRes.json();

        // Auth code replay must fail!
        const replayCode = await fetch(`${baseUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code: authCode,
                client_id: reg.client_id,
                redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                code_verifier: verifier,
            }),
        });
        assert.equal(replayCode.status, 400);

        // ?token= URL query auth on /mcp MUST fail
        const queryAuthRes = await fetch(`${baseUrl}/mcp?token=${encodeURIComponent(tokens1.access_token)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        });
        assert.equal(queryAuthRes.status, 401);

        // mcp_access token against dashboard /api/sales MUST fail
        const mcpOnDash = await fetch(`${baseUrl}/api/sales`, {
            headers: { Authorization: `Bearer ${tokens1.access_token}` },
        });
        assert.equal(mcpOnDash.status, 401);

        // Refresh token rotation & replay block
        const refreshRes = await fetch(`${baseUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens1.refresh_token }),
        });
        assert.equal(refreshRes.status, 200);
        const tokens2 = await refreshRes.json();

        const replayRefresh = await fetch(`${baseUrl}/oauth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens1.refresh_token }),
        });
        assert.equal(replayRefresh.status, 400);

        // Notification title & WA phone masking through MCP
        const movCall = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tokens2.access_token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'get_inventory_movements_and_activity', arguments: {} } }),
        });
        const movJson = await movCall.json();
        const movText = movJson.result.content[0].text;
        assert.doesNotMatch(movText, /9847001122/);
        assert.match(movText, /8901234567890/);

        // RFC 7009 /oauth/revoke invalidates single access_token immediately
        const revokeRes = await fetch(`${baseUrl}/oauth/revoke`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: tokens1.access_token }),
        });
        assert.equal(revokeRes.status, 200);
        const revokedMcpCall = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tokens1.access_token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 21, method: 'ping' }),
        });
        assert.equal(revokedMcpCall.status, 401);

        // Revoke All AI Sessions bumps tokenVersion, invalidates tokens2, keeps fresh dashboard token active
        const revokeAllRes = await (
            await fetch(`${baseUrl}/api/manager/revoke-ai-sessions`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${loginOwner.token}` },
            })
        ).json();
        assert.equal(revokeAllRes.success, true);
        assert.ok(revokeAllRes.token);

        const deadOldMcp = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tokens2.access_token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 22, method: 'ping' }),
        });
        assert.equal(deadOldMcp.status, 401);

        const freshDashWorks = await fetch(`${baseUrl}/api/sales`, {
            headers: { Authorization: `Bearer ${revokeAllRes.token}` },
        });
        assert.equal(freshDashWorks.status, 200);

        // C. Privilege Escalation + Route RBAC + Settings Secret Redaction
        const loginMgr = await (
            await fetch(`${baseUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'usermanager', password: 'managerpass123' }),
            })
        ).json();
        const escalateRole = await fetch(`${baseUrl}/api/admin/users/u-limited`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${loginMgr.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: 'ADMIN' }),
        });
        assert.equal(escalateRole.status, 403);

        const escalatePerm = await fetch(`${baseUrl}/api/admin/users/u-limited`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${loginMgr.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ permEditSettings: true }),
        });
        assert.equal(escalatePerm.status, 403);

        const loginLimited = await (
            await fetch(`${baseUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'cashier_low', password: 'limitedpass123' }),
            })
        ).json();
        for (const ep of [
            '/api/sales',
            '/api/invoices',
            '/api/customers',
            '/api/activity',
            '/api/inventory/products/manage',
            '/api/whatsapp/conversations',
        ]) {
            const r = await fetch(`${baseUrl}${ep}`, { headers: { Authorization: `Bearer ${loginLimited.token}` } });
            assert.equal(r.status, 403, `Expected 403 for restricted cashier on ${ep}`);
        }

        const settingsJson = await (
            await fetch(`${baseUrl}/api/admin/settings`, { headers: { Authorization: `Bearer ${revokeAllRes.token}` } })
        ).json();
        const geminiRow = settingsJson.find((s) => s.key === 'GEMINI_API_KEY');
        assert.doesNotMatch(geminiRow.value, /AIzaSySecretKey12345678/);
        const waCfgRow = settingsJson.find((s) => s.key === 'WHATSAPP_WEBHOOK_CONFIG');
        assert.doesNotMatch(waCfgRow.value, /EAA_SECRET_META_TOKEN_9876/);
        assert.doesNotMatch(waCfgRow.value, /my_verify_secret_4444/);

        // D. Meta WhatsApp X-Hub-Signature-256 verification + notification masking
        const waBody = JSON.stringify({
            object: 'whatsapp_business_account',
            entry: [
                {
                    changes: [
                        {
                            value: {
                                contacts: [{ profile: { name: 'Raza 9847005566' } }],
                                messages: [
                                    {
                                        id: 'wamid-1',
                                        from: '919847005566',
                                        type: 'text',
                                        text: { body: 'Send linen shirt details to 9847005566' },
                                    },
                                ],
                            },
                        },
                    ],
                },
            ],
        });
        const badSig = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': 'sha256=bad' },
            body: waBody,
        });
        assert.equal(badSig.status, 401);

        const validSig = 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET).update(waBody).digest('hex');
        const goodSig = await fetch(`${baseUrl}/api/whatsapp/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': validSig },
            body: waBody,
        });
        assert.equal(goodSig.status, 200);
        await new Promise((r) => setTimeout(r, 40));
        const waNotif = mockDb.notifications.find((n) => n.referenceId);
        assert.ok(waNotif);
        assert.doesNotMatch(waNotif.title, /9847005566/);
        assert.doesNotMatch(waNotif.message, /9847005566/);

        // E. Rate Limiting check on dedicated brute-force username
        let hit429 = false;
        for (let i = 0; i < 23; i++) {
            const attempt = await fetch(`${baseUrl}/api/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: 'brute_user_isolated', password: 'wrong' }),
            });
            if (attempt.status === 429) {
                hit429 = true;
                break;
            }
        }
        assert.equal(hit429, true);

        // F. Cloud Directive Lifecycle: Idempotent opId, Expiry, Masked inquirySignals & Guarded ACK
        const freshMcpToken = (
            await (
                await fetch(`${baseUrl}/api/manager/mcp-token`, {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${revokeAllRes.token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ allowActions: true }),
                })
            ).json()
        ).data.token;

        const q1 = await (
            await fetch(`${baseUrl}/mcp`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${freshMcpToken}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 50,
                    method: 'tools/call',
                    params: {
                        name: 'queue_price_change_for_shop_pc',
                        arguments: {
                            variant_id: 'var-1',
                            new_selling_price_rupees: 1180,
                            reason: 'Seasonal markdown',
                            operation_id: 'op-fixed-101',
                        },
                    },
                }),
            })
        ).json();
        const q2 = await (
            await fetch(`${baseUrl}/mcp`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${freshMcpToken}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 51,
                    method: 'tools/call',
                    params: {
                        name: 'queue_price_change_for_shop_pc',
                        arguments: {
                            variant_id: 'var-1',
                            new_selling_price_rupees: 1180,
                            reason: 'Seasonal markdown',
                            operation_id: 'op-fixed-101',
                        },
                    },
                }),
            })
        ).json();
        assert.equal(q2.result.structuredContent.idempotentReplay, true);
        assert.equal(q1.result.structuredContent.directiveId, q2.result.structuredContent.directiveId);

        // Add expired directive & already-cancelled directive
        mockDb.directives.push({
            id: 'dir-expired',
            shopId: 'default-shop',
            operationId: 'op-expired',
            actionType: 'APPLY_SAFE_PRICE',
            summary: 'Expired',
            payloadJson: '{}',
            status: 'PENDING_DESKTOP',
            requestedById: 'u-owner',
            requestedByName: 'Shop Owner',
            expiresAt: new Date(Date.now() - 3600_000),
            attemptCount: 0,
            createdAt: new Date(Date.now() - 8 * 86_400_000),
        });
        mockDb.directives.push({
            id: 'dir-cancelled',
            shopId: 'default-shop',
            operationId: 'op-cancelled',
            actionType: 'APPLY_SAFE_PRICE',
            summary: 'Cancelled',
            payloadJson: '{}',
            status: 'CANCELLED',
            requestedById: 'u-owner',
            requestedByName: 'Shop Owner',
            attemptCount: 0,
            createdAt: new Date(),
        });

        const pulled = await (
            await fetch(`${baseUrl}/api/sync/manager-directives`, {
                headers: { 'x-sync-secret': process.env.CLOUD_SYNC_SECRET },
            })
        ).json();
        assert.equal(pulled.directives.some((d) => d.id === 'dir-expired'), false);
        assert.equal(mockDb.directives.find((d) => d.id === 'dir-expired').status, 'EXPIRED');
        assert.doesNotMatch(pulled.inquirySignals.join('\n'), /9847\s*001\s*122/);
        assert.match(pulled.inquirySignals.join('\n'), /8901234567890/);

        // Retryable failure twice -> stays PENDING_DESKTOP; 3rd -> FAILED; Cancelled directive cannot be overwritten
        for (let attempt = 1; attempt <= 2; attempt++) {
            await fetch(`${baseUrl}/api/sync/manager-directives/ack`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-sync-secret': process.env.CLOUD_SYNC_SECRET },
                body: JSON.stringify({
                    results: [
                        { id: q1.result.structuredContent.directiveId, status: 'FAILED', retryable: true, error: 'SQLITE_BUSY' },
                        { id: 'dir-cancelled', status: 'APPLIED' },
                    ],
                }),
            });
            assert.equal(mockDb.directives.find((d) => d.id === q1.result.structuredContent.directiveId).status, 'PENDING_DESKTOP');
            assert.equal(mockDb.directives.find((d) => d.id === 'dir-cancelled').status, 'CANCELLED');
        }
        await fetch(`${baseUrl}/api/sync/manager-directives/ack`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-sync-secret': process.env.CLOUD_SYNC_SECRET },
            body: JSON.stringify({
                results: [{ id: q1.result.structuredContent.directiveId, status: 'FAILED', retryable: true, error: 'SQLITE_BUSY' }],
            }),
        });
        assert.equal(mockDb.directives.find((d) => d.id === q1.result.structuredContent.directiveId).status, 'FAILED');
    } finally {
        Module._load = origLoad;
        if (server) await new Promise((r) => server.close(r));
    }
});

test('Phase 6 Desktop Reliability: AppliedDirective idempotency, preconditions, autoApplyMobileDirectives, verifyAndSync order & SyncQueue quarantine', async () => {
    const cache = new Map();
    const loadTs = (relative) => {
        if (cache.has(relative)) return cache.get(relative);
        const mod = { exports: {} };
        cache.set(relative, mod.exports);
        const full = path.join(root, /\.(ts|tsx|js|cjs)$/.test(relative) ? relative : `${relative}.ts`);
        const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        }).outputText;
        const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
        fn(
            mod.exports,
            (name) => {
                if (name.startsWith('.')) {
                    return loadTs(path.posix.normalize(path.posix.join(path.posix.dirname(relative), name)));
                }
                return require(name);
            },
            mod,
            full,
            path.dirname(full)
        );
        return mod.exports;
    };

    const managerService = loadTs('electron/manager.service');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-p6-'));
    const { PrismaClient } = require(path.join(root, 'prisma/generated/client'));
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + path.join(dir, 'p6.db').replaceAll('\\', '/') } } });

    try {
        const sql = execFileSync(
            process.execPath,
            [
                path.join(root, 'node_modules/prisma/build/index.js'),
                'migrate',
                'diff',
                '--from-empty',
                '--to-schema-datamodel',
                path.join(root, 'prisma/generated/client/schema.prisma'),
                '--script',
            ],
            { encoding: 'utf8', cwd: root }
        );
        for (const s of sql.split(';').map((x) => x.trim()).filter(Boolean)) await db.$executeRawUnsafe(s);

        const owner = await db.user.create({
            data: { username: 'owner', password: 'x', name: 'Owner', role: 'ADMIN', isActive: true, permManageProducts: true, permViewCostPrice: true },
        });
        const cat = await db.category.create({ data: { name: 'Shirts' } });
        const prod = await db.product.create({
            data: {
                name: 'Linen Shirt',
                categoryId: cat.id,
                taxRate: 5,
                isActive: true,
                isSynced: true,
                variants: {
                    create: {
                        id: 'v-p6-1',
                        sku: 'LS-1',
                        barcode: '710001',
                        size: 'L',
                        color: 'Color',
                        mrp: 1500,
                        sellingPrice: 1300,
                        costPrice: 700,
                        stock: 6,
                        minStock: 2,
                        isActive: true,
                        isSynced: true,
                    },
                },
            },
        });

        // 1. Precondition failure must reject cleanly as TerminalDirectiveError
        await assert.rejects(
            () =>
                managerService.executeManagerAction(
                    db,
                    {
                        type: 'APPLY_SAFE_PRICE',
                        variantId: 'v-p6-1',
                        newSellingPriceRupees: 1100,
                        directiveId: 'dir-bad-pre',
                        operationId: 'op-bad-pre',
                        precondition: { expectedSellingPriceRupees: 1400 },
                    },
                    owner
                ),
            (err) => err.isTerminal === true && /Precondition failed/i.test(err.message)
        );

        // 2. First application succeeds, marks AppliedDirective + sets isSynced: false; duplicate replay with same operationId is a safe no-op!
        const firstApply = await managerService.executeManagerAction(
            db,
            {
                type: 'APPLY_SAFE_PRICE',
                variantId: 'v-p6-1',
                newSellingPriceRupees: 1150,
                directiveId: 'dir-ok-1',
                operationId: 'op-ok-1',
                precondition: { expectedSellingPriceRupees: 1300, expectedMrpRupees: 1500 },
            },
            owner
        );
        assert.equal(firstApply.success, true);
        assert.equal(firstApply.alreadyApplied, undefined);

        const logsAfterFirst = await db.auditLog.count();
        const secondApply = await managerService.executeManagerAction(
            db,
            {
                type: 'APPLY_SAFE_PRICE',
                variantId: 'v-p6-1',
                newSellingPriceRupees: 1090, // even if price differed, operationId prevents double apply!
                directiveId: 'dir-ok-1',
                operationId: 'op-ok-1',
            },
            owner
        );
        assert.equal(secondApply.alreadyApplied, true);
        assert.equal(await db.auditLog.count(), logsAfterFirst);
        assert.equal((await db.productVariant.findUnique({ where: { id: 'v-p6-1' } })).sellingPrice, 1150);

        // 3. Test CloudSyncService SyncQueue quarantine + autoApplyMobileDirectives + verifyAndSync push-back order
        const axiosPath = require.resolve('axios');
        const origAxiosPost = require(axiosPath).post;
        const origAxiosGet = require(axiosPath).get;

        const queueCalls = [];
        const syncInventoryPayloads = [];
        const directiveAcks = [];

        // Seed SyncQueue with: malformed JSON poison pill, 400 permanent error sale, and 1 healthy sale
        await db.syncQueue.create({
            data: { id: 'sq-malformed', model: 'Sale', data: '{broken json', status: 'PENDING' },
        });
        await db.syncQueue.create({
            data: { id: 'sq-sale-fail', model: 'Sale', data: JSON.stringify({ id: 's-bad', billNo: 'B-BAD' }), status: 'PENDING', retryCount: 4 },
        });
        await db.productVariant.update({ where: { id: 'v-p6-1' }, data: { isSynced: true, sellingPrice: 1300 } });

        const syncServiceMod = loadTs('electron/sync.service');
        const cloudSync = syncServiceMod.cloudSync;
        cloudSync.setPrismaInstance(db);
        cloudSync.setApiUrl('http://localhost:3001');
        cloudSync.setSyncSecret('dev-sync-secret');
        cloudSync.setUploadBlocked(false);

        const pendingDirectiveFromCloud = {
            id: 'dir-auto-1',
            operationId: 'op-auto-1',
            actionType: 'APPLY_SAFE_PRICE',
            payloadJson: JSON.stringify({ type: 'APPLY_SAFE_PRICE', variantId: 'v-p6-1', newSellingPriceRupees: 1200 }),
            preconditionJson: JSON.stringify({ expectedSellingPriceRupees: 1300 }),
            requestedById: owner.id,
        };

        require(axiosPath).get = async (url) => {
            if (url.includes('/api/sync/status')) return { data: { ok: true } };
            if (url.includes('/api/sync/manager-directives')) {
                return { data: { success: true, autoApplyMobileDirectives: false, directives: [pendingDirectiveFromCloud], inquirySignals: [] } };
            }
            return { data: {} };
        };
        require(axiosPath).post = async (url, body) => {
            if (url.includes('/api/sync/sales')) {
                queueCalls.push(body.sales.length);
                const err = new Error('Server 503');
                err.response = { status: 503, data: { error: 'Temporary outage' } };
                throw err;
            }
            if (url.includes('/api/sync/inventory')) {
                syncInventoryPayloads.push(body);
                return { data: { success: true } };
            }
            if (url.includes('/api/sync/manager-directives/ack')) {
                directiveAcks.push(...body.results);
                return { data: { success: true } };
            }
            return { data: { success: true } };
        };

        try {
            // a) Drain queue: sq-malformed quarantined immediately, sq-sale-fail hits retry 5 -> quarantined
            await cloudSync.drainQueueInternal();
            assert.equal((await db.syncQueue.findUnique({ where: { id: 'sq-malformed' } })).status, 'QUARANTINED');
            const failedSaleQueue = await db.syncQueue.findUnique({ where: { id: 'sq-sale-fail' } });
            assert.equal(failedSaleQueue.status, 'QUARANTINED');
            assert.equal(failedSaleQueue.retryCount, 5);

            // b) autoApplyMobileDirectives: false -> verifyAndSync must defer directive instead of applying!
            await cloudSync.verifyAndSync();
            assert.equal(directiveAcks.length, 0);
            assert.equal((await db.productVariant.findUnique({ where: { id: 'v-p6-1' } })).sellingPrice, 1300);

            // c) Enable autoApplyMobileDirectives: true -> verifyAndSync applies dir-auto-1 AND pushes updated 1200 price back to cloud in the SAME run!
            await db.setting.upsert({
                where: { key: 'AI_MANAGER_CONFIG' },
                update: { value: JSON.stringify({ autoApplyMobileDirectives: true }) },
                create: { key: 'AI_MANAGER_CONFIG', value: JSON.stringify({ autoApplyMobileDirectives: true }) },
            });
            await cloudSync.verifyAndSync();
            assert.equal((await db.productVariant.findUnique({ where: { id: 'v-p6-1' } })).sellingPrice, 1200);
            assert.equal(directiveAcks.length, 1);
            assert.equal(directiveAcks[0].status, 'APPLIED');
            assert.ok(syncInventoryPayloads.some((p) => p.products.some((pr) => pr.variants.some((v) => v.sellingPrice === 1200))));
        } finally {
            require(axiosPath).post = origAxiosPost;
            require(axiosPath).get = origAxiosGet;
        }
    } finally {
        await db.$disconnect().catch(() => {});
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
