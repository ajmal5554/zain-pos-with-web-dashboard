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
                findMany: async ({ where } = {}) =>
                    directives.filter((d) => (!where?.status ? true : d.status === where.status)),
                findUnique: async ({ where }) => directives.find((d) => d.id === where.id) || null,
                create: async ({ data }) => {
                    const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
                    directives.push(row);
                    return row;
                },
                update: async ({ where, data }) => {
                    const row = directives.find((d) => d.id === where.id);
                    if (row) Object.assign(row, data);
                    return row;
                },
            },
            auditLog: {
                findMany: async () => seed.auditLogs || [],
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
                count: async () => seed.products.reduce((s, p) => s + p.variants.length, 0),
            },
            sale: {
                findMany: async () => seed.sales,
                count: async () => seed.sales.length,
            },
            refund: { findMany: async () => seed.refunds || [] },
            exchange: { findMany: async () => seed.exchanges || [] },
            customer: {
                findMany: async () => seed.customers || [],
                count: async () => (seed.customers || []).length,
            },
            cashRegister: {
                findMany: async () => seed.cashRegisters || [],
                count: async () => (seed.cashRegisters || []).length,
            },
            inventoryMovement: { findMany: async () => seed.movements || [] },
            notification: { findMany: async () => seed.notifications || [] },
            whatsAppMessage: {
                findMany: async () => seed.waMessages || [{ customerPhone: '9876543210', customerName: 'Riyas', direction: 'INBOUND', type: 'text', body: 'Do you have winter balaclavas? Call 9876543210', status: 'DELIVERED', createdAt: new Date() }],
            },
            whatsAppDispatchStatus: { findMany: async () => seed.waDispatches || [] },
            socialCommentReply: { findMany: async () => [{ commentText: 'Price for cargo pant?', category: 'BUYING_INQUIRY', status: 'DRAFT', createdAt: new Date() }] },
            socialQueueItem: { findMany: async () => seed.socialPosts || [] },
            socialStrategySnapshot: { findMany: async () => [] },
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
                status: 'COMPLETED',
                isHistorical: false,
                customerName: 'Riyas K',
                customerPhone: '9876543210',
                grandTotal: 1200,
                subtotal: 1200,
                discount: 0,
                discountPercent: 0,
                taxAmount: 57,
                createdAt: new Date(),
                actualSaleDate: null,
                user: { name: 'Shop Owner', username: 'owner' },
                items: [
                    {
                        variantId: 'var-1',
                        productName: 'Shirt 650',
                        quantity: 1,
                        taxAmount: 28,
                        total: 650,
                        variant: { size: 'XL', costPrice: 400, product: { id: 'p-shirt', name: 'Shirt 650', category: { name: 'Shirts' } } },
                    },
                    {
                        variantId: 'var-1b',
                        productName: 'Shirt 650 | Standard',
                        quantity: 2,
                        taxAmount: 29,
                        total: 550,
                        variant: { size: 'Standard', costPrice: 400, product: { id: 'p-shirt', name: 'Shirt 650', category: { name: 'Shirts' } } },
                    },
                ],
                payments: [{ paymentMode: 'UPI', amount: 1200 }],
                refunds: [],
                exchanges: [],
            },
        ],
        customers: [
            { id: 'c-1', name: 'Riyas K', phone: '+919876543210', gstin: null, createdAt: new Date() },
        ],
        cashRegisters: [
            {
                id: 'reg-1',
                date: new Date().toISOString().slice(0, 10),
                status: 'OPEN',
                openingFloat: 2000,
                closingExpected: null,
                closingActual: null,
                difference: null,
                notes: 'Morning drawer opened',
                transactions: [{ type: 'CASH_OUT', category: 'FREIGHT', amount: 150, note: 'Courier 9876543210', createdAt: new Date() }],
            },
        ],
        movements: [
            { id: 'm-1', type: 'IN', quantity: 20, reason: 'New stock', reference: 'PO-1', createdBy: 'owner', createdAt: new Date(), variant: { barcode: '300001', size: 'XL', product: { name: 'Pure Linen Shirt' } } },
        ],
        auditLogs: [
            { action: 'DISCOUNT_APPLIED', details: 'Applied 10% for customer 9876543210', user: { name: 'Shop Owner', username: 'owner' }, createdAt: new Date() },
        ],
        waDispatches: [
            { campaignName: 'Winter Drop', templateName: 'promo_1', status: 'DELIVERED', recipientPhone: '9876543210', updatedAt: new Date() },
        ],
        snapshot: {
            syncedAt: new Date(),
            sourceBasis: 'DESKTOP_FULL',
            throughDate: '2026-12-01',
            reportJson: JSON.stringify({
                sourceBasis: 'DESKTOP_FULL',
                throughDate: '2026-12-01',
                costAccessGranted: true,
                config: { minGrossMarginPercent: 15, storeCity: 'Nileshwar, Kerala', storeNiche: 'Zain Gents Palace' },
                kpis: { recentSales28Paise: 120000, unpaidSupplierDuePaise: 500000 },
                restockPlan: [],
                stopAndClearance: [],
                safeDiscounts: [],
                storeHealth: [],
                peakTiming: {},
                proactiveIdeas: [],
                operationsSummary: {
                    suppliers: [{ supplier: 'Calicut Mills', invoiceCount: 2, totalPurchasedPaise: 2500000, paidPaise: 2000000, duePaise: 500000, lastInvoiceDate: '2026-11-28' }],
                    recentPurchases: [{ id: 'p-1', supplier: 'Calicut Mills', invoiceNumber: 'CM-901', invoiceDate: '2026-11-28', batchName: 'Nov Batch', totalPaise: 1500000, paidPaise: 1000000, duePaise: 500000, lineCount: 4, totalUnits: 30 }],
                    expensesSummary: { totalReviewedPaise: 45000, byCategory: [{ category: 'RENT', count: 1, totalPaise: 45000 }], recentExpenses: [] },
                    activeCreditNotes: [{ code: 'CN-101', customerName: 'Riyas K', customerPhoneMasked: '******3210', originalBillNo: 'B-90', amountPaise: 65000, remainingPaise: 65000, reason: 'Exchange', createdAt: '2026-11-29' }],
                },
            }),
        },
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

        // 6b. Full POS coverage: deduped sales with date range, phone masking to last 4 digits, bills/customers/cash drawer/pending undo
        const todayStr = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
        const salesRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            {
                name: 'get_sales_and_social_summary',
                arguments: { start_date: todayStr, end_date: todayStr, compare_previous: true },
            },
            71
        );
        const salesData = salesRes.body.result.structuredContent;
        assert.equal(salesData.topSellers.length, 1, 'Duplicate "Shirt 650" and "Shirt 650 | Standard" must merge');
        assert.equal(salesData.topSellers[0].qty, 3);
        assert.equal(salesData.paymentBreakdown[0].mode, 'UPI');

        const billsRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_bills_and_returns', arguments: { customer: '3210' } },
            72
        );
        const billsTxt = billsRes.body.result.content[0].text;
        assert.doesNotMatch(billsTxt, /9876543210/);
        assert.match(billsTxt, /\*{6}3210/);

        const custRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_customers_and_history', arguments: { search: '3210' } },
            73
        );
        const custTxt = custRes.body.result.content[0].text;
        assert.doesNotMatch(custTxt, /9876543210/);
        assert.match(custTxt, /\*{6}3210/);

        const drawerRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_cash_drawer_and_expenses', arguments: {} },
            74
        );
        assert.match(drawerRes.body.result.content[0].text, /OPEN/);
        assert.doesNotMatch(drawerRes.body.result.content[0].text, /9876543210/);

        const prodRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'search_products_and_stock', arguments: { search: 'Linen' } },
            75
        );
        assert.match(prodRes.body.result.content[0].text, /Pure Linen Shirt/);

        const actRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_inventory_movements_and_activity', arguments: {} },
            76
        );
        assert.doesNotMatch(actRes.body.result.content[0].text, /9876543210/);
        assert.match(actRes.body.result.content[0].text, /\*{6}3210/);

        const waRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_whatsapp_and_social_activity', arguments: {} },
            77
        );
        assert.doesNotMatch(waRes.body.result.content[0].text, /9876543210/);
        assert.match(waRes.body.result.content[0].text, /\*{6}3210/);

        const syncRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_sync_and_pending_changes', arguments: {} },
            78
        );
        const pendingId = syncRes.body.result.structuredContent.directives[0].directiveId;
        const cancelRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'cancel_pending_change', arguments: { directive_id: pendingId } },
            79
        );
        assert.equal(cancelRes.body.result.isError, false);
        assert.equal(mockDb.directives[0].status, 'CANCELLED');

        const supRes = await mcpCall(
            tokData.access_token,
            'tools/call',
            { name: 'get_suppliers_purchases_and_credits', arguments: {} },
            80
        );
        assert.match(supRes.body.result.content[0].text, /Calicut Mills/);
        assert.match(supRes.body.result.content[0].text, /CN-101/);
        assert.match(supRes.body.result.content[0].text, /\*{6}3210/);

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

        const staffBills = await mcpCall(
            staffTok.access_token,
            'tools/call',
            { name: 'get_bills_and_returns', arguments: {} },
            9
        );
        assert.equal(staffBills.body.result.isError, true);

        const staffSup = await mcpCall(
            staffTok.access_token,
            'tools/call',
            { name: 'get_suppliers_purchases_and_credits', arguments: {} },
            10
        );
        assert.match(staffSup.body.result.content[0].text, /requires View Cost Price/i);
        assert.equal(staffSup.body.result.structuredContent.suppliers[0].duePaise, null);
    } finally {
        Module._load = origLoad;
        if (server) await new Promise((r) => server.close(r));
    }
});
