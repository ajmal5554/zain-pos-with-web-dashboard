const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const apiDist = path.join(root, 'zain-pos-api', 'dist');
const express = require(path.join(root, 'zain-pos-api', 'node_modules', 'express'));
const jwt = require(path.join(root, 'zain-pos-api', 'node_modules', 'jsonwebtoken'));

function buildPhase5MockPrisma(seed) {
    const settings = new Map(Object.entries(seed.settings || {}));
    const auditLogs = [...(seed.auditLogs || [])];
    const directives = [...(seed.directives || [])];
    const counters = {
        productFindMany: 0,
        saleFindMany: 0,
    };

    const client = {
        setting: {
            findUnique: async ({ where }) =>
                settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
            upsert: async ({ where, update, create }) => {
                const value = settings.has(where.key) ? update.value : create.value;
                settings.set(where.key, value);
                return { key: where.key, value };
            },
        },
        user: {
            findFirst: async ({ where }) =>
                seed.users.find(
                    (u) =>
                        u.username === where.username &&
                        (where.isActive === undefined || u.isActive === where.isActive)
                ) || null,
            findUnique: async ({ where }) => seed.users.find((u) => u.id === where.id) || null,
        },
        storeManagerSnapshot: {
            findUnique: async () => (seed.includeSnapshot ? seed.snapshot : null),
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
            findMany: async () => auditLogs,
            create: async ({ data }) => {
                const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
                auditLogs.push(row);
                return row;
            },
        },
        product: {
            findMany: async () => {
                counters.productFindMany += 1;
                return seed.products;
            },
        },
        productVariant: {
            findUnique: async ({ where }) => {
                for (const p of seed.products) {
                    const v = p.variants.find((x) => x.id === where.id);
                    if (v) return { ...v, product: p };
                }
                return null;
            },
            findMany: async ({ take } = {}) => {
                const all = seed.products.flatMap((p) => p.variants.map((v) => ({ ...v, product: p })));
                return take ? all.slice(0, take) : all;
            },
            count: async () => seed.products.reduce((s, p) => s + p.variants.length, 0),
        },
        productVariantGarmentProfile: {
            findMany: async () => seed.garmentProfiles || [],
            count: async () => (seed.garmentProfiles || []).length,
        },
        purchaseLineSummary: {
            findMany: async () => seed.purchaseLines || [],
        },
        purchaseOrderSummary: {
            findMany: async () => seed.purchaseOrders || [],
        },
        creditNoteSummary: {
            findMany: async () => seed.creditNotes || [],
        },
        sale: {
            findMany: async ({ take } = {}) => {
                counters.saleFindMany += 1;
                return take ? seed.sales.slice(0, take) : seed.sales;
            },
            count: async () => seed.sales.length,
        },
        refund: { findMany: async () => seed.refunds || [] },
        exchange: { findMany: async () => seed.exchanges || [] },
        customer: {
            findMany: async ({ take } = {}) => (take ? (seed.customers || []).slice(0, take) : seed.customers || []),
            count: async () => (seed.customers || []).length,
        },
        cashRegister: {
            findMany: async () => seed.cashRegisters || [],
            count: async () => (seed.cashRegisters || []).length,
        },
        inventoryMovement: { findMany: async () => seed.movements || [] },
        notification: { findMany: async () => seed.notifications || [] },
        whatsAppMessage: { findMany: async () => seed.waMessages || [] },
        whatsAppDispatchStatus: { findMany: async () => seed.waDispatches || [] },
        socialCommentReply: { findMany: async () => seed.socialComments || [] },
        socialQueueItem: { findMany: async () => seed.socialPosts || [] },
        socialStrategySnapshot: { findMany: async () => [] },
    };

    return { client, auditLogs, directives, counters, seed };
}

test('Phase 5 AI Retail Manager MCP tools, validation, caching, session lifecycle, and RBAC', async () => {
    process.env.JWT_SECRET = 'phase5-test-secret-123456';

    const now = new Date();
    const daysAgo = (n) => new Date(now.getTime() - n * 86400_000);

    const seed = {
        includeSnapshot: false,
        users: [
            {
                id: 'u-owner',
                username: 'owner',
                name: 'Zain Owner',
                role: 'ADMIN',
                isActive: true,
                permViewInsights: true,
                permViewCostPrice: true,
                permManageProducts: true,
            },
            {
                id: 'u-staff',
                username: 'cashier1',
                name: 'Staff Cashier',
                role: 'CASHIER',
                isActive: true,
                permViewInsights: true,
                permViewCostPrice: false,
                permManageProducts: false,
            },
        ],
        products: [
            {
                id: 'p-linen',
                name: 'Linen Casual Shirt',
                brand: 'Zain Classic',
                taxRate: 5,
                isActive: true,
                category: { id: 'cat-shirts', name: 'Casual Shirts' },
                variants: [
                    {
                        id: 'v-linen-m',
                        productId: 'p-linen',
                        sku: 'LCS-M',
                        barcode: '510001',
                        size: 'M',
                        color: 'Color',
                        mrp: 1399,
                        sellingPrice: 1150,
                        costPrice: 650,
                        stock: 2,
                        minStock: 4,
                        isActive: true,
                        createdAt: daysAgo(35),
                        auditTag: 'AUDITED_2026',
                    },
                    {
                        id: 'v-linen-l',
                        productId: 'p-linen',
                        sku: 'LCS-L',
                        barcode: '510002',
                        size: 'L',
                        color: 'White',
                        mrp: 1399,
                        sellingPrice: 1150,
                        costPrice: 650,
                        stock: 1,
                        minStock: 4,
                        isActive: true,
                        createdAt: daysAgo(35),
                        auditTag: 'AUDITED_2026',
                    },
                ],
            },
            {
                id: 'p-dead',
                name: 'Heavy Denim Jacket',
                brand: 'Roadster',
                taxRate: 12,
                isActive: true,
                category: { id: 'cat-outer', name: 'Outerwear' },
                variants: [
                    {
                        id: 'v-dead-xl',
                        productId: 'p-dead',
                        sku: 'HDJ-XL',
                        barcode: '520001',
                        size: 'XL',
                        color: 'Color',
                        mrp: 2999,
                        sellingPrice: 2499,
                        costPrice: 1450,
                        stock: 10,
                        minStock: 2,
                        isActive: true,
                        createdAt: daysAgo(125),
                    },
                ],
            },
        ],
        garmentProfiles: [
            {
                variantId: 'v-linen-m',
                fabric: 'Linen Cotton',
                pattern: 'Solid',
                sleeve: 'Full Sleeve',
                collar: 'Spread',
                fit: 'Regular',
                pocket: '1 Pocket',
                auditStatus: 'ACTIVE',
                costConfidence: 'VERIFIED',
            },
        ],
        purchaseLines: [
            {
                supplierName: 'Kochi Looms',
                invoiceDate: daysAgo(25),
                productName: 'Linen Casual Shirt',
                categoryName: 'Casual Shirts',
                unitCostPaise: 62000,
                quantity: 20,
                totalPaise: 1240000,
            },
        ],
        sales: [
            {
                id: 's-1',
                billNo: 'ZP-101',
                status: 'COMPLETED',
                isHistorical: false,
                customerName: 'Faisal',
                customerPhone: '9847001122',
                grandTotal: 2300,
                subtotal: 2300,
                discount: 0,
                discountPercent: 0,
                taxAmount: 110,
                createdAt: daysAgo(4),
                actualSaleDate: null,
                user: { name: 'Zain Owner', username: 'owner' },
                items: [
                    {
                        variantId: 'v-linen-m',
                        productName: 'Linen Casual Shirt',
                        quantity: 2,
                        unitPrice: 1150,
                        taxAmount: 110,
                        total: 2300,
                        variant: {
                            id: 'v-linen-m',
                            size: 'M',
                            color: 'Color',
                            costPrice: 650,
                            product: { id: 'p-linen', name: 'Linen Casual Shirt', category: { name: 'Casual Shirts' } },
                        },
                    },
                ],
                payments: [{ paymentMode: 'UPI', amount: 2300 }],
                refunds: [],
                exchanges: [],
            },
            {
                id: 's-2',
                billNo: 'ZP-102',
                status: 'COMPLETED',
                isHistorical: false,
                customerName: 'Nabeel',
                customerPhone: '9847003344',
                grandTotal: 1150,
                subtotal: 1150,
                discount: 0,
                discountPercent: 0,
                taxAmount: 55,
                createdAt: daysAgo(15),
                actualSaleDate: null,
                user: { name: 'Zain Owner', username: 'owner' },
                items: [
                    {
                        variantId: 'v-linen-l',
                        productName: 'Linen Casual Shirt',
                        quantity: 1,
                        unitPrice: 1150,
                        taxAmount: 55,
                        total: 1150,
                        variant: {
                            id: 'v-linen-l',
                            size: 'L',
                            color: 'White',
                            costPrice: 650,
                            product: { id: 'p-linen', name: 'Linen Casual Shirt', category: { name: 'Casual Shirts' } },
                        },
                    },
                ],
                payments: [{ paymentMode: 'CASH', amount: 1150 }],
                refunds: [],
                exchanges: [],
            },
        ],
        waMessages: [
            {
                customerPhone: '9847009999',
                customerName: 'Adnan',
                direction: 'INBOUND',
                type: 'text',
                body: 'Looking for white linen shirts in XL and XXL before festival',
                status: 'DELIVERED',
                createdAt: daysAgo(2),
            },
        ],
    };

    const mockDb = buildPhase5MockPrisma(seed);

    // Stub external Open-Meteo / external APIs so tests are offline & deterministic
    const origFetch = global.fetch;
    global.fetch = async (url, opts) => {
        const href = String(url);
        if (href.includes('open-meteo.com')) {
            return {
                ok: true,
                json: async () => ({
                    current: { temperature_2m: 31.2, relative_humidity_2m: 74, precipitation: 0 },
                    daily: {
                        temperature_2m_max: Array(14).fill(32.5),
                        temperature_2m_min: Array(14).fill(24.0),
                        precipitation_sum: Array(14).fill(2.5),
                        precipitation_probability_max: Array(14).fill(20),
                    },
                }),
            };
        }
        return origFetch(url, opts);
    };

    const origLoad = Module._load;
    Module._load = function (request) {
        if (request === '@prisma/client') {
            return { PrismaClient: function () { return mockDb.client; } };
        }
        return origLoad.apply(this, arguments);
    };

    let server;
    try {
        const mcpRouter = require(path.join(apiDist, 'routes', 'mcp.js')).default;
        const { invalidateCloudOverviewCache } = require(path.join(apiDist, 'services', 'managerCloud.js'));
        invalidateCloudOverviewCache();

        const app = express();
        app.use(express.json());
        app.use('/mcp', mcpRouter);

        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        const ownerToken = jwt.sign(
            { userId: 'u-owner', typ: 'mcp_access', aud: `${baseUrl}/mcp`, tokenVersion: 1, scope: 'mcp:read mcp:actions' },
            process.env.JWT_SECRET
        );
        const readOnlyToken = jwt.sign(
            { userId: 'u-owner', typ: 'mcp_access', aud: `${baseUrl}/mcp`, tokenVersion: 1, scope: 'mcp:read' },
            process.env.JWT_SECRET
        );
        const staffToken = jwt.sign(
            { userId: 'u-staff', typ: 'mcp_access', aud: `${baseUrl}/mcp`, tokenVersion: 1, scope: 'mcp:read' },
            process.env.JWT_SECRET
        );

        async function rpc(token, body, sessionId) {
            const headers = {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
            };
            const res = await fetch(`${baseUrl}/mcp`, {
                method: 'POST',
                headers,
                body: JSON.stringify(body),
            });
            return { res, data: res.status === 202 ? null : await res.json() };
        }

        // 1. Initialize & Session Tracking + Consultant Instructions (v2.0.0)
        const init = await rpc(ownerToken, {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { protocolVersion: '2025-06-18' },
        });
        assert.equal(init.res.status, 200);
        const sessionId = init.res.headers.get('mcp-session-id');
        assert.ok(sessionId);
        assert.equal(init.data.result.serverInfo.version, '2.0.0');
        assert.match(init.data.result.instructions, /Zain Gents Palace/);
        assert.match(init.data.result.instructions, /"Color"/);

        const infoBeforeDelete = await (
            await fetch(`${baseUrl}/mcp`, { headers: { Authorization: `Bearer ${ownerToken}` } })
        ).json();
        assert.equal(infoBeforeDelete.version, '2.0.0');
        assert.ok(infoBeforeDelete.activeSessions >= 1);

        // 2. Tools list & Prompts list/get
        const listed = await rpc(ownerToken, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, sessionId);
        const tools = listed.data.result.tools;
        const expectedNewTools = [
            'evaluate_purchase_decision',
            'analyze_supplier_quotation',
            'allocate_buying_budget',
            'get_inventory_ageing_and_health',
            'get_management_review',
            'audit_data_confidence_and_mapping',
        ];
        for (const name of expectedNewTools) {
            const tool = tools.find((t) => t.name === name);
            assert.ok(tool, `Expected tool ${name} in tools/list`);
            assert.ok(tool.outputSchema, `Expected outputSchema on ${name}`);
        }

        const promptsList = await rpc(ownerToken, { jsonrpc: '2.0', id: 3, method: 'prompts/list' }, sessionId);
        assert.ok(promptsList.data.result.prompts.some((p) => p.name === 'evaluate_purchase_quote'));
        assert.ok(promptsList.data.result.prompts.some((p) => p.name === 'monthly_business_review'));

        const promptGot = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 4,
                method: 'prompts/get',
                params: { name: 'evaluate_purchase_quote', arguments: { productOrQuote: 'Rayon Slim Shirt Rs 480' } },
            },
            sessionId
        );
        assert.match(promptGot.data.result.messages[0].content.text, /Rayon Slim Shirt Rs 480/);

        // 3. Runtime validation & spec-compliant error omission of structuredContent
        const badDate = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 5,
                method: 'tools/call',
                params: {
                    name: 'get_sales_and_social_summary',
                    arguments: { start_date: '12-03-2026' },
                },
            },
            sessionId
        );
        assert.equal(badDate.data.result.isError, true);
        assert.equal('structuredContent' in badDate.data.result, false);

        // 4. Evaluate purchase decision, supplier quote, budget allocation, ageing, review & data confidence (Admin)
        const evalCall = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 6,
                method: 'tools/call',
                params: {
                    name: 'evaluate_purchase_decision',
                    arguments: {
                        product_name: 'Cotton Linen Shirt',
                        category: 'Casual Shirts',
                        proposed_qty: 20,
                        unit_cost_rupees: 600,
                        gst_percent: 5,
                        proposed_selling_price_rupees: 1150,
                        external_research_findings: [
                            { source: 'Ajio Benchmark', research_date: '2026-12-03', finding: 'Retail Rs 1099-1299', online_retail_avg_rupees: 1199 },
                        ],
                    },
                },
            },
            sessionId
        );
        assert.equal(evalCall.data.result.isError, false);
        assert.ok(['BUY', 'BUY SMALL QUANTITY', 'NEGOTIATE', 'REJECT', 'INVESTIGATE FURTHER'].includes(evalCall.data.result.structuredContent.verdict));
        assert.equal(evalCall.data.result.structuredContent.financials.scenarios.length, 3);
        assert.equal(evalCall.data.result.structuredContent.seasonalContext.weather.source, 'OPEN_METEO_LIVE');

        const quoteCall = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 7,
                method: 'tools/call',
                params: {
                    name: 'analyze_supplier_quotation',
                    arguments: {
                        quotation_text: 'Calicut Wholesale\nPure Cotton Casual Shirts Qty 24 pcs\nRate Rs 580 + 5% GST\nSizes M L XL\nFreight Rs 480\nDelivery 5 days\nPayment 15 days credit',
                        category: 'Casual Shirts',
                        proposed_selling_price_rupees: 1150,
                    },
                },
            },
            sessionId
        );
        assert.equal(quoteCall.data.result.isError, false);
        assert.ok(quoteCall.data.result.structuredContent.parsedQuotation);

        const budgetCall = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 8,
                method: 'tools/call',
                params: {
                    name: 'allocate_buying_budget',
                    arguments: { confirmed_budget_rupees: 50000 },
                },
            },
            sessionId
        );
        assert.equal(budgetCall.data.result.isError, false);
        assert.equal(budgetCall.data.result.structuredContent.hasValidBudget, true);
        assert.ok(budgetCall.data.result.structuredContent.reserveBufferPaise > 0);

        const ageingCall = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 9,
                method: 'tools/call',
                params: { name: 'get_inventory_ageing_and_health', arguments: {} },
            },
            sessionId
        );
        assert.equal(ageingCall.data.result.isError, false);
        assert.ok(Array.isArray(ageingCall.data.result.structuredContent.ageingCohorts));
        assert.ok(ageingCall.data.result.structuredContent.categories.some((c) => c.categoryName === 'Casual Shirts'));

        const reviewCall = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 10,
                method: 'tools/call',
                params: { name: 'get_management_review', arguments: { period: 'MONTHLY' } },
            },
            sessionId
        );
        assert.equal(reviewCall.data.result.isError, false);
        assert.equal(reviewCall.data.result.structuredContent.period, 'MONTHLY');
        assert.ok(reviewCall.data.result.structuredContent.nileshwarSeasonalOutlook);

        const auditConfCall = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 11,
                method: 'tools/call',
                params: { name: 'audit_data_confidence_and_mapping', arguments: {} },
            },
            sessionId
        );
        assert.equal(auditConfCall.data.result.isError, false);
        assert.equal(auditConfCall.data.result.structuredContent.colorWorkflowCoverage.simplifiedColorValidCount, 2);
        assert.match(auditConfCall.data.result.content[0].text, /valid simplified 'Color'/);

        // 5. RBAC redaction for restricted Cashier (!permViewCostPrice)
        const staffEval = await rpc(
            staffToken,
            {
                jsonrpc: '2.0',
                id: 12,
                method: 'tools/call',
                params: {
                    name: 'evaluate_purchase_decision',
                    arguments: {
                        product_name: 'Cotton Linen Shirt',
                        category: 'Casual Shirts',
                        proposed_qty: 12,
                        unit_cost_rupees: 550,
                        proposed_selling_price_rupees: 1150,
                    },
                },
            }
        );
        assert.equal(staffEval.data.result.isError, false);
        assert.equal(staffEval.data.result.structuredContent.financials.scenarios.length, 0);
        assert.equal(staffEval.data.result.structuredContent.expectedInvestmentPaise, null);

        const staffAudit = await rpc(
            staffToken,
            {
                jsonrpc: '2.0',
                id: 13,
                method: 'tools/call',
                params: { name: 'audit_data_confidence_and_mapping', arguments: {} },
            }
        );
        assert.equal(staffAudit.data.result.structuredContent.costConfidenceCoverage, null);

        const staffBudget = await rpc(
            staffToken,
            {
                jsonrpc: '2.0',
                id: 131,
                method: 'tools/call',
                params: { name: 'allocate_buying_budget', arguments: { confirmed_budget_rupees: 40000 } },
            }
        );
        assert.equal(staffBudget.data.result.structuredContent.hasValidBudget, false);
        assert.equal(staffBudget.data.result.structuredContent.allocations.length, 0);

        const staffAgeing = await rpc(
            staffToken,
            {
                jsonrpc: '2.0',
                id: 132,
                method: 'tools/call',
                params: { name: 'get_inventory_ageing_and_health', arguments: {} },
            }
        );
        assert.equal(staffAgeing.data.result.structuredContent.totalCostValuePaise, null);

        const staffReview = await rpc(
            staffToken,
            {
                jsonrpc: '2.0',
                id: 133,
                method: 'tools/call',
                params: { name: 'get_management_review', arguments: { period: 'WEEKLY' } },
            }
        );
        assert.equal(staffReview.data.result.structuredContent.unpaidSupplierDuePaise, null);
        assert.equal(staffReview.data.result.structuredContent.inventoryHealth.estimatedRestockBudgetPaise, null);

        // 6. Overview Cache Deduplication + Compact Daily Brief + Write Scope / Audit Log
        invalidateCloudOverviewCache();
        mockDb.counters.productFindMany = 0;
        mockDb.counters.saleFindMany = 0;

        const brief1 = await rpc(
            ownerToken,
            { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'get_daily_manager_brief', arguments: {} } },
            sessionId
        );
        assert.equal(brief1.data.result.isError, false);
        assert.ok(Array.isArray(brief1.data.result.structuredContent.topRestockPreview));
        assert.equal(brief1.data.result.structuredContent.restockPlan, undefined);
        const firstScanProducts = mockDb.counters.productFindMany;
        const firstScanSales = mockDb.counters.saleFindMany;
        assert.ok(firstScanProducts >= 1 && firstScanSales >= 1);

        // Subsequent overview calls within 30s should reuse the cached overview cleanly (0 extra full DB scans)
        await rpc(
            ownerToken,
            { jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name: 'get_restock_recommendations', arguments: {} } },
            sessionId
        );
        await rpc(
            staffToken,
            { jsonrpc: '2.0', id: 16, method: 'tools/call', params: { name: 'get_daily_manager_brief', arguments: {} } }
        );
        assert.equal(mockDb.counters.productFindMany, firstScanProducts);
        assert.equal(mockDb.counters.saleFindMany, firstScanSales);

        // save_or_dismiss_store_idea requires mcp:actions scope
        const deniedIdea = await rpc(
            readOnlyToken,
            {
                jsonrpc: '2.0',
                id: 17,
                method: 'tools/call',
                params: { name: 'save_or_dismiss_store_idea', arguments: { idea_id: 'idea-1', status: 'SAVED' } },
            }
        );
        assert.equal(deniedIdea.data.result.isError, true);
        assert.equal('structuredContent' in deniedIdea.data.result, false);

        const beforeAudits = mockDb.auditLogs.length;
        const savedIdea = await rpc(
            ownerToken,
            {
                jsonrpc: '2.0',
                id: 18,
                method: 'tools/call',
                params: { name: 'save_or_dismiss_store_idea', arguments: { idea_id: 'idea-1', status: 'SAVED' } },
            },
            sessionId
        );
        assert.equal(savedIdea.data.result.isError, false);
        assert.equal(mockDb.auditLogs.length, beforeAudits + 1);
        assert.equal(mockDb.auditLogs[mockDb.auditLogs.length - 1].action, 'MCP_MANAGER_IDEA_STATUS');

        // Because save_or_dismiss_store_idea invalidates the overview cache, next brief must re-scan DB
        await rpc(
            ownerToken,
            { jsonrpc: '2.0', id: 19, method: 'tools/call', params: { name: 'get_daily_manager_brief', arguments: {} } },
            sessionId
        );
        assert.ok(mockDb.counters.productFindMany > firstScanProducts);
        assert.ok(mockDb.counters.saleFindMany > firstScanSales);

        // 7. DELETE /mcp cleans up tracked session
        const delRes = await fetch(`${baseUrl}/mcp`, {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${ownerToken}`,
                'Mcp-Session-Id': sessionId,
            },
        });
        assert.equal(delRes.status, 200);
        const delJson = await delRes.json();
        assert.equal(delJson.closed, true);
        assert.equal(delJson.sessionId, sessionId);

        // 8. Legacy SSE /mcp/messages live user revocation check
        const sseController = new AbortController();
        const sseRes = await fetch(`${baseUrl}/mcp/sse`, {
            headers: { Authorization: `Bearer ${ownerToken}` },
            signal: sseController.signal,
        });
        assert.equal(sseRes.status, 200);
        const reader = sseRes.body.getReader();
        const { value } = await reader.read();
        const firstChunk = Buffer.from(value).toString('utf8');
        const match = firstChunk.match(/sessionId=([0-9a-f-]+)/i);
        assert.ok(match, 'Expected endpoint event with sessionId');
        const sseSessionId = match[1];

        const msgOk = await fetch(`${baseUrl}/mcp/messages?sessionId=${sseSessionId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 90, method: 'ping' }),
        });
        assert.equal(msgOk.status, 202);

        // Deactivate user mid-SSE session -> next POST /mcp/messages must reject with 401
        seed.users[0].isActive = false;
        const msgRevoked = await fetch(`${baseUrl}/mcp/messages?sessionId=${sseSessionId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 91, method: 'ping' }),
        });
        assert.equal(msgRevoked.status, 401);
        sseController.abort();
    } finally {
        Module._load = origLoad;
        global.fetch = origFetch;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    }
});
