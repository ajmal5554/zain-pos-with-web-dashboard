const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const Module = require('node:module');
const bcrypt = require('bcryptjs');

const root = path.resolve(__dirname, '..');
const apiDist = path.join(root, 'zain-pos-api', 'dist');

function buildInMemoryPrismaMock(seed) {
    const settings = new Map(Object.entries(seed.settings || {}));
    const directives = [];
    const auditLogs = [];

    return {
        auditLogs,
        directives,
        client: {
            setting: {
                findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
                upsert: async ({ where, update, create }) => {
                    const val = settings.has(where.key) ? update.value : create.value;
                    settings.set(where.key, val);
                    return { key: where.key, value: val };
                },
            },
            user: {
                findFirst: async ({ where }) =>
                    seed.users.find((u) => u.username === where.username && (where.isActive === undefined || u.isActive === where.isActive)) || null,
                findUnique: async ({ where }) => seed.users.find((u) => u.id === where.id) || null,
            },
            storeManagerSnapshot: {
                findUnique: async () => seed.snapshot || null,
            },
            managerDirective: {
                findMany: async () => [...directives],
                create: async ({ data }) => {
                    const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
                    directives.push(row);
                    return row;
                },
            },
            auditLog: {
                create: async ({ data }) => {
                    auditLogs.push(data);
                    return data;
                },
            },
            product: {
                findMany: async () => seed.products,
            },
            productVariant: {
                findUnique: async ({ where }) => {
                    for (const p of seed.products) {
                        const v = p.variants.find((x) => x.id === where.id);
                        if (v) return { ...v, product: p };
                    }
                    return null;
                },
                findMany: async () => seed.products.flatMap((p) => p.variants.map((v) => ({ ...v, product: p }))),
            },
            sale: { findMany: async () => seed.sales },
            refund: { findMany: async () => [] },
            cashRegister: { findMany: async () => [] },
            whatsAppMessage: { findMany: async () => [{ body: 'Do you have winter balaclavas or 3XL linen shirts?' }] },
            socialCommentReply: { findMany: async () => [{ commentText: 'Price for cargo pant?' }] },
            socialQueueItem: { findMany: async () => [] },
        },
    };
}

test('Remote MCP server supports OAuth 2.1 + PKCE, Streamable HTTP JSON-RPC, RBAC cost redaction, and safe shop directives', async () => {
    process.env.JWT_SECRET = 'test-mcp-jwt-secret-123456';
    const express = require(path.join(root, 'zain-pos-api', 'node_modules', 'express'));

    const adminHash = await bcrypt.hash('ownerpass', 6);
    const staffHash = await bcrypt.hash('staffpass', 6);
    const mockDb = buildInMemoryPrismaMock({
        users: [
            {
                id: 'u-admin',
                username: 'owner',
                password: adminHash,
                name: 'Shop Owner',
                role: 'ADMIN',
                isActive: true,
                permViewInsights: true,
                permViewCostPrice: true,
                permManageProducts: true,
            },
            {
                id: 'u-staff',
                username: 'cashier1',
                password: staffHash,
                name: 'Staff One',
                role: 'CASHIER',
                isActive: true,
                permViewInsights: true,
                permViewCostPrice: false,
                permManageProducts: false,
            },
        ],
        products: [
            {
                id: 'prod-1',
                name: 'Pure Linen Shirt',
                taxRate: 5,
                isActive: true,
                category: { name: 'Shirts' },
                variants: [
                    {
                        id: 'var-1',
                        productId: 'prod-1',
                        sku: 'LIN-XL',
                        barcode: '300001',
                        size: 'XL',
                        color: 'Navy',
                        mrp: 1500,
                        sellingPrice: 1200,
                        costPrice: 650,
                        stock: 9,
                        minStock: 2,
                        isActive: true,
                        createdAt: new Date('2026-06-01T00:00:00Z'),
                    },
                ],
            },
        ],
        sales: [
            {
                id: 'sale-1',
                billNo: 'B-101',
                grandTotal: 1200,
                subtotal: 1200,
                discount: 0,
                discountPercent: 0,
                createdAt: new Date(),
                actualSaleDate: null,
                user: { name: 'Shop Owner' },
                items: [{ variantId: 'var-1', productName: 'Pure Linen Shirt', quantity: 1, total: 1200 }],
                payments: [{ paymentMode: 'UPI', amount: 1200 }],
            },
        ],
    });

    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === '@prisma/client') {
            return { PrismaClient: function () { return mockDb.client; } };
        }
        return origLoad.apply(this, arguments);
    };

    let server;
    try {
        const { oauthRouter, wellKnownRouter } = require(path.join(apiDist, 'routes', 'oauth.js'));
        const mcpRouter = require(path.join(apiDist, 'routes', 'mcp.js')).default;

        const app = express();
        app.use(express.json());
        app.use(express.urlencoded({ extended: true }));
        app.use('/.well-known', wellKnownRouter);
        app.use('/oauth', oauthRouter);
        app.use('/mcp', mcpRouter);

        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        // 1. Unauthenticated /mcp probe returns 401 + OAuth Protected Resource Metadata pointer
        const unauth = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
        });
        assert.equal(unauth.status, 401);
        assert.match(unauth.headers.get('www-authenticate') || '', /resource_metadata=/);

        // 2. Discovery metadata endpoints match MCP Authorization spec
        const prm = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource`)).json();
        assert.equal(prm.resource, `${baseUrl}/mcp`);
        assert.deepEqual(prm.authorization_servers, [baseUrl]);

        const asm = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
        assert.equal(asm.registration_endpoint, `${baseUrl}/oauth/register`);
        assert.ok(asm.code_challenge_methods_supported.includes('S256'));

        // 3. Dynamic Client Registration (RFC 7591)
        const regRes = await fetch(asm.registration_endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_name: 'Claude iPhone App',
                redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
            }),
        });
        assert.equal(regRes.status, 201);
        const clientReg = await regRes.json();
        assert.ok(clientReg.client_id.startsWith('mcp_'));

        // 4. OAuth Authorize + PKCE S256 (Owner login)
        const codeVerifier = crypto.randomBytes(32).toString('base64url');
        const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

        const authPageRes = await fetch(
            `${asm.authorization_endpoint}?response_type=code&client_id=${encodeURIComponent(clientReg.client_id)}&redirect_uri=${encodeURIComponent('https://claude.ai/api/mcp/auth_callback')}&code_challenge=${codeChallenge}&code_challenge_method=S256&state=xyz123`
        );
        assert.equal(authPageRes.status, 200);
        assert.match(await authPageRes.text(), /Connect Claude iPhone App/);

        const submitRes = await fetch(asm.authorization_endpoint, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: clientReg.client_id,
                redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                state: 'xyz123',
                code_challenge: codeChallenge,
                code_challenge_method: 'S256',
                username: 'owner',
                password: 'ownerpass',
                allow_actions: '1',
            }),
        });
        assert.equal(submitRes.status, 302);
        const location = new URL(submitRes.headers.get('location'));
        const code = location.searchParams.get('code');
        assert.ok(code);
        assert.equal(location.searchParams.get('state'), 'xyz123');

        // 5. Exchange authorization code + verifier for Bearer access_token
        const tokRes = await fetch(asm.token_endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code,
                client_id: clientReg.client_id,
                redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                code_verifier: codeVerifier,
            }),
        });
        assert.equal(tokRes.status, 200);
        const tokData = await tokRes.json();
        assert.equal(tokData.token_type, 'Bearer');
        assert.ok(tokData.access_token);

        const mcpCall = async (token, method, params = {}, id = 1) => {
            const res = await fetch(`${baseUrl}/mcp`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
            });
            return { status: res.status, sessionId: res.headers.get('mcp-session-id'), body: await res.json() };
        };

        // 6. Initialize + list tools + call store tools
        const initRes = await mcpCall(tokData.access_token, 'initialize', { protocolVersion: '2025-03-26' });
        assert.equal(initRes.status, 200);
        assert.ok(initRes.sessionId);
        assert.equal(initRes.body.result.serverInfo.name, 'zain-pos-store-manager');

        const toolsRes = await mcpCall(tokData.access_token, 'tools/list', {}, 2);
        assert.ok(toolsRes.body.result.tools.some((t) => t.name === 'calculate_safe_discount'));
        assert.ok(toolsRes.body.result.tools.some((t) => t.name === 'get_catalogue_and_gaps'));

        const briefRes = await mcpCall(tokData.access_token, 'tools/call', { name: 'get_daily_manager_brief', arguments: {} }, 3);
        assert.match(briefRes.body.result.content[0].text, /Zain Gents Palace/);

        const gapsRes = await mcpCall(tokData.access_token, 'tools/call', { name: 'get_catalogue_and_gaps', arguments: {} }, 4);
        assert.match(gapsRes.body.result.content[0].text, /balaclavas/i);

        const discRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'calculate_safe_discount', arguments: { search: 'Linen', proposed_discount_percent: 15 } },
            5
        );
        assert.match(discRes.body.result.content[0].text, /TEST 15% OFF/);

        // Unsafe deep discount blocked; safe price queued cleanly as ManagerDirective
        const badQueue = await mcpCall(
            tokData.access_token,
            'tools/call',
            {
                name: 'queue_price_change_for_shop_pc',
                arguments: { variant_id: 'var-1', new_selling_price_rupees: 500, reason: 'Too deep' },
            },
            6
        );
        assert.equal(badQueue.body.result.isError, true);

        const goodQueue = await mcpCall(
            tokData.access_token,
            'tools/call',
            {
                name: 'queue_price_change_for_shop_pc',
                arguments: { variant_id: 'var-1', new_selling_price_rupees: 1020, reason: 'Safe 15% clearance' },
            },
            7
        );
        assert.equal(goodQueue.body.result.isError, false);
        assert.equal(mockDb.directives.length, 1);
        assert.equal(mockDb.directives[0].actionType, 'APPLY_SAFE_PRICE');

        // 7. Staff without permViewCostPrice gets redacted cost/discount output over MCP
        const staffVerifier = crypto.randomBytes(32).toString('base64url');
        const staffChallenge = crypto.createHash('sha256').update(staffVerifier).digest('base64url');
        const staffAuth = await fetch(asm.authorization_endpoint, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: clientReg.client_id,
                redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                code_challenge: staffChallenge,
                code_challenge_method: 'S256',
                username: 'cashier1',
                password: 'staffpass',
            }),
        });
        const staffCode = new URL(staffAuth.headers.get('location')).searchParams.get('code');
        const staffTok = await (
            await fetch(asm.token_endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    grant_type: 'authorization_code',
                    code: staffCode,
                    client_id: clientReg.client_id,
                    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
                    code_verifier: staffVerifier,
                }),
            })
        ).json();

        const staffDisc = await mcpCall(
            staffTok.access_token,
            'tools/call',
            { name: 'calculate_safe_discount', arguments: { search: 'Linen' } },
            8
        );
        assert.match(staffDisc.body.result.content[0].text, /Cost-price permission/i);
    } finally {
        Module._load = origLoad;
        if (server) await new Promise((r) => server.close(r));
    }
});
