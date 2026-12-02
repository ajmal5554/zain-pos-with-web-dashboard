const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const { randomUUID, webcrypto } = require('node:crypto');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const apiRequire = createRequire(path.join(root, 'zain-pos-api', 'package.json'));

function loadTs(relative, customRequire) {
    const filePath = path.join(root, /\.(ts|tsx|js|cjs)$/.test(relative) ? relative : `${relative}.ts`);
    const transpiled = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            jsx: ts.JsxEmit.React,
            esModuleInterop: true,
        },
    }).outputText;
    const mod = { exports: {} };
    const localModules = new Map();
    const resolveRel = (fromRel, reqName) => {
        const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), reqName));
        return joined;
    };
    const runner = (rel, code, modObj) => {
        vm.runInNewContext(code, {
            exports: modObj.exports,
            module: modObj,
            Buffer,
            Uint8Array,
            ArrayBuffer,
            Date,
            Error,
            Math,
            JSON,
            console,
            process,
            URL,
            Intl,
            crypto: webcrypto,
            setTimeout,
            clearTimeout,
            structuredClone,
            require: (name) => {
                if (customRequire) {
                    const overridden = customRequire(name, rel);
                    if (overridden !== undefined) return overridden;
                }
                if (name === './logger' || name.endsWith('/logger')) {
                    return { logger: { info() {}, warn() {}, error() {} } };
                }
                if (name.startsWith('.')) {
                    const target = resolveRel(rel, name);
                    if (localModules.has(target)) return localModules.get(target);
                    const subPath = path.join(root, target.endsWith('.ts') ? target : `${target}.ts`);
                    const subMod = { exports: {} };
                    localModules.set(target, subMod.exports);
                    const subCode = ts.transpileModule(fs.readFileSync(subPath, 'utf8'), {
                        compilerOptions: {
                            module: ts.ModuleKind.CommonJS,
                            target: ts.ScriptTarget.ES2020,
                            jsx: ts.JsxEmit.React,
                            esModuleInterop: true,
                        },
                    }).outputText;
                    runner(target, subCode, subMod);
                    localModules.set(target, subMod.exports);
                    return subMod.exports;
                }
                return require(name);
            },
        });
    };
    runner(relative, transpiled, mod);
    return mod.exports;
}

test('Cloud API sync router exposes Phase 2 capabilities, fixes isHistorical default, syncs garment profiles and operations with masked phones', async () => {
    const calls = {
        saleUpsert: [],
        variantUpsert: [],
        garmentProfileUpsert: [],
        supplierUpsert: [],
        purchaseUpsert: [],
        purchaseLineCreateMany: [],
        expenseUpsert: [],
        creditUpsert: [],
    };

    const mockPrisma = {
        user: {
            findUnique: async () => ({ id: 'u-1', role: 'ADMIN' }),
            findFirst: async () => ({ id: 'u-1', role: 'ADMIN' }),
            update: async () => ({ id: 'u-1' }),
            create: async () => ({ id: 'u-1' }),
        },
        auditLog: {
            create: async () => ({}),
        },
        notification: {
            create: async () => ({}),
        },
        sale: {
            count: async () => 12,
            findFirst: async () => ({ id: 's-1', billNo: 'B-12', billDate: new Date().toISOString() }),
            findMany: async () => [],
            findUnique: async () => null,
            upsert: async (arg) => {
                calls.saleUpsert.push(arg);
                return { id: arg.where.id || 's-1' };
            },
        },
        product: {
            count: async () => 5,
            findFirst: async () => null,
            findMany: async () => [],
            findUnique: async () => null,
            upsert: async (arg) => ({ id: arg.create.id || 'p-1', name: arg.create.name }),
        },
        productVariant: {
            count: async () => 8,
            findFirst: async () => null,
            findMany: async () => [],
            findUnique: async () => null,
            upsert: async (arg) => {
                calls.variantUpsert.push(arg);
                return { id: arg.create.id || 'v-1' };
            },
        },
        productVariantGarmentProfile: {
            upsert: async (arg) => {
                calls.garmentProfileUpsert.push(arg);
                return arg.create;
            },
        },
        category: {
            findUnique: async () => ({ id: 'cat-1', name: 'Shirts' }),
            upsert: async (arg) => ({ id: arg.create.id || 'cat-1', name: arg.create.name }),
        },
        customer: {
            upsert: async () => ({ id: 'cust-1' }),
        },
        supplier: {
            upsert: async (arg) => {
                calls.supplierUpsert.push(arg);
                return { id: arg.create.id || 'sup-1', name: arg.create.name };
            },
        },
        purchaseInvoiceSummary: {
            upsert: async (arg) => {
                calls.purchaseUpsert.push(arg);
                return { id: arg.create.id };
            },
        },
        purchaseLineSummary: {
            createMany: async (arg) => {
                calls.purchaseLineCreateMany.push(arg);
                return { count: arg.data.length };
            },
        },
        shopExpenseSummary: {
            upsert: async (arg) => {
                calls.expenseUpsert.push(arg);
                return { id: arg.create.id };
            },
        },
        creditNoteSummary: {
            upsert: async (arg) => {
                calls.creditUpsert.push(arg);
                return { id: arg.create.id };
            },
        },
        exchange: { count: async () => 2 },
        refund: { count: async () => 1 },
        inventoryMovement: { count: async () => 4 },
        syncMetadata: {
            upsert: async () => ({}),
        },
        $transaction: async (fn) => fn(mockPrisma),
    };

    const prevSyncSecret = process.env.CLOUD_SYNC_SECRET;
    process.env.CLOUD_SYNC_SECRET = 'phase2-test-secret';
    const prismaLibPath = require.resolve(path.join(root, 'zain-pos-api', 'dist', 'lib', 'prisma.js'));
    const prevPrismaCache = require.cache[prismaLibPath];
    require.cache[prismaLibPath] = {
        id: prismaLibPath,
        filename: prismaLibPath,
        loaded: true,
        exports: { prisma: mockPrisma },
    };

    let server;
    try {
        const express = apiRequire('express');
        const syncRouterPath = require.resolve(path.join(root, 'zain-pos-api', 'dist', 'routes', 'sync.js'));
        delete require.cache[syncRouterPath];
        const syncRouter = require(syncRouterPath).default;

        const app = express();
        app.use(express.json());
        app.use('/api/sync', syncRouter);

        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        const port = server.address().port;
        const base = `http://127.0.0.1:${port}/api/sync`;
        const syncHeaders = { 'Content-Type': 'application/json', 'x-sync-secret': 'phase2-test-secret' };

        // 1. /status capabilities
        const statusRes = await fetch(`${base}/status`, { headers: { 'x-sync-secret': 'phase2-test-secret' } });
        assert.equal(statusRes.status, 200);
        const statusJson = await statusRes.json();
        assert.equal(statusJson.capabilities.catalogueMetadataVersion, 1);
        assert.equal(statusJson.capabilities.operationsSyncVersion, 1);

        // 2. /sales defaults isHistorical to false for live synced bills
        const salesRes = await fetch(`${base}/sales`, {
            method: 'POST',
            headers: syncHeaders,
            body: JSON.stringify({
                sales: [
                    {
                        id: 'sale-live-101',
                        billNo: 'LIVE-101',
                        grandTotal: 1200,
                        subTotal: 1200,
                        discount: 0,
                        tax: 0,
                        paymentMethod: 'CASH',
                        status: 'COMPLETED',
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                        items: [],
                        payments: [],
                    },
                ],
            }),
        });
        assert.equal(salesRes.status, 200);
        assert.equal(calls.saleUpsert.length, 1);
        assert.equal(calls.saleUpsert[0].create.isHistorical, false);
        assert.equal(calls.saleUpsert[0].update.isHistorical, false);

        // 3. /inventory syncs garment profile, cost confidence, supplier provenance and Color preservation
        const invRes = await fetch(`${base}/inventory`, {
            method: 'POST',
            headers: syncHeaders,
            body: JSON.stringify({
                products: [
                    {
                        id: 'prod-1',
                        name: 'Crazy Heart Linen - L',
                        category: { id: 'cat-1', name: 'Shirts' },
                        taxRate: 5,
                        isActive: true,
                        variants: [
                            {
                                id: 'var-1',
                                sku: 'SKU-CH-L',
                                barcode: '100201',
                                size: 'L',
                                color: 'Color',
                                mrp: 1299,
                                sellingPrice: 1150,
                                costPrice: 680,
                                stock: 9,
                                minStock: 3,
                                isActive: true,
                                isPrepared: false,
                                isTracked: true,
                                costConfidence: 'VERIFIED',
                                lastSupplierName: 'Calicut Mills',
                                lastPurchaseUnitCost: 680,
                                lastPurchasedAt: '2026-11-28T10:00:00.000Z',
                                brand: 'Crazy Heart',
                                fabric: 'Linen',
                                collar: 'Mandarin Collar',
                                pattern: 'Solid',
                                formattedDescription: 'Crazy Heart Linen Mandarin Collar Solid',
                            },
                        ],
                    },
                ],
            }),
        });
        assert.equal(invRes.status, 200);
        const invJson = await invRes.json();
        assert.equal(invJson.catalogueMetadataVersion, 1);
        assert.equal(calls.variantUpsert[0].create.color, 'Color');
        assert.equal(calls.variantUpsert[0].create.costConfidence, 'VERIFIED');
        assert.equal(calls.variantUpsert[0].create.lastSupplierName, 'Calicut Mills');
        assert.equal(calls.variantUpsert[0].create.lastPurchaseUnitCost, 680);
        assert.equal(calls.garmentProfileUpsert[0].create.fabric, 'Linen');
        assert.equal(calls.garmentProfileUpsert[0].create.collar, 'Mandarin Collar');

        // 4. /operations syncs suppliers, purchases + landed line unit cost, expenses, and masked credit notes
        const opsRes = await fetch(`${base}/operations`, {
            method: 'POST',
            headers: syncHeaders,
            body: JSON.stringify({
                suppliers: [{ id: 'sup-1', name: 'Calicut Mills', supplierKey: 'calicut mills', paymentTerms: '30 days credit', leadTimeDays: 5, moq: 24 }],
                purchases: [
                    {
                        id: 'pur-1',
                        supplierName: 'Calicut Mills',
                        invoiceNumber: 'CM-201',
                        invoiceDate: '2026-11-28',
                        totalPaise: 409500,
                        paidPaise: 100000,
                        duePaise: 309500,
                        lines: [
                            {
                                id: 'line-1',
                                variantId: 'var-1',
                                productName: 'Crazy Heart Linen - L',
                                barcode: '100201',
                                size: 'L',
                                quantity: 10,
                                unitCostPaise: 39000,
                                landedTotalPaise: 409500,
                                sellingPricePaise: 115000,
                                mrpPaise: 129900,
                            },
                        ],
                    },
                ],
                expenses: [{ id: 'exp-1', expenseDate: '2026-11-29', category: 'RENT', amountPaise: 1500000, note: 'Shop rent Nov', paymentSource: 'BANK', status: 'ACTIVE' }],
                creditNotes: [{ id: 'cn-1', code: 'CN-777', customerName: 'Salim P', customerPhone: '9895123210', originalBillNo: 'B-55', amountPaise: 50000, remainingPaise: 50000, reason: 'Size exchange', status: 'ACTIVE', createdAt: '2026-11-30' }],
            }),
        });
        assert.equal(opsRes.status, 200);
        const opsJson = await opsRes.json();
        assert.deepEqual(opsJson, { success: true, supplierCount: 1, purchaseCount: 1, expenseCount: 1, creditCount: 1 });
        assert.equal(calls.purchaseLineCreateMany[0].data[0].landedUnitCostPaise, 40950);
        assert.equal(calls.creditUpsert[0].create.customerPhoneMasked, '******3210');
    } finally {
        if (prevSyncSecret === undefined) delete process.env.CLOUD_SYNC_SECRET;
        else process.env.CLOUD_SYNC_SECRET = prevSyncSecret;
        if (prevPrismaCache) require.cache[prismaLibPath] = prevPrismaCache;
        else delete require.cache[prismaLibPath];
        if (server) await new Promise((r) => server.close(r));
    }
});

test('MCP Phase 2 handlers read garment profiles, cost confidence, supplier metadata and respect cost RBAC', async () => {
    const mcpTools = require(path.join(root, 'zain-pos-api', 'dist', 'services', 'mcpPosTools.js'));
    const admin = { id: 'admin-1', role: 'ADMIN', permViewCostPrice: true, permManageCashDrawer: true, permViewReports: true, permViewInsights: true };
    const staff = { id: 'staff-1', role: 'STAFF', permViewCostPrice: false, permManageCashDrawer: false, permViewReports: true, permViewInsights: true };

    const mockPrisma = {
        productVariant: {
            findMany: async () => [
                {
                    id: 'var-1',
                    productId: 'prod-1',
                    sku: 'CH-LIN-L',
                    barcode: '100201',
                    size: 'L',
                    color: 'Color',
                    mrp: 1299,
                    sellingPrice: 1150,
                    costPrice: 680,
                    stock: 9,
                    minStock: 3,
                    isActive: true,
                    isPrepared: false,
                    isTracked: true,
                    costConfidence: 'LAST_PURCHASE',
                    lastSupplierName: 'Calicut Mills',
                    lastPurchaseUnitCost: 680,
                    lastPurchasedAt: new Date('2026-11-28T10:00:00Z'),
                    product: { id: 'prod-1', name: 'Crazy Heart - L', isActive: true, taxRate: 5, hsn: '6205', category: { name: 'Shirts' } },
                },
            ],
        },
        productVariantGarmentProfile: {
            findMany: async () => [
                {
                    variantId: 'var-1',
                    isPrepared: false,
                    brand: 'Crazy Heart',
                    fabric: 'Linen',
                    quality: '60 Lea',
                    pattern: 'Solid',
                    sleeve: 'Full Sleeve',
                    fit: 'Regular',
                    collar: 'Mandarin',
                    pocket: 'Single',
                    styleRef: 'Summer-26',
                    formattedDescription: 'Crazy Heart Linen 60 Lea Mandarin',
                },
            ],
        },
        sale: { findMany: async () => [] },
        cashRegister: { findMany: async () => [] },
        shopExpenseSummary: {
            findMany: async () => [
                { id: 'exp-1', expenseDate: '2026-11-29', category: 'RENT', amountPaise: 1500000, note: 'Nov rent', paymentSource: 'BANK', status: 'ACTIVE' },
            ],
        },
        supplier: {
            findMany: async () => [
                { id: 'sup-1', name: 'Calicut Mills', supplierKey: 'calicut mills', phone: '9847004321', gstin: '32ABCDE1234F1Z5', paymentTerms: '30 days credit', leadTimeDays: 5, moq: 24, isActive: true },
            ],
        },
        purchaseInvoiceSummary: {
            findMany: async () => [
                {
                    id: 'pur-1',
                    supplierName: 'Calicut Mills',
                    invoiceNumber: 'CM-201',
                    invoiceDate: '2026-11-28',
                    batchName: 'Nov Linen',
                    totalPaise: 409500,
                    paidPaise: 100000,
                    duePaise: 309500,
                    lineCount: 1,
                    totalUnits: 10,
                    status: 'ACTIVE',
                    lines: [
                        { variantId: 'var-1', productName: 'Crazy Heart - L', barcode: '100201', size: 'L', quantity: 10, unitCostPaise: 39000, landedUnitCostPaise: 40950, landedTotalPaise: 409500, sellingPricePaise: 115000, mrpPaise: 129900 },
                    ],
                },
            ],
        },
        creditNoteSummary: {
            findMany: async () => [
                { id: 'cn-1', code: 'CN-777', customerName: 'Salim P', customerPhoneMasked: '******3210', originalBillNo: 'B-55', amountPaise: 50000, remainingPaise: 50000, reason: 'Exchange', status: 'ACTIVE', createdAt: '2026-11-30' },
            ],
        },
        storeManagerSnapshot: {
            findUnique: async () => ({
                shopId: 'default',
                syncedAt: new Date(),
                reportJson: JSON.stringify({ sourceBasis: 'SHOP_PC', kpis: {}, restockPlan: [] }),
            }),
        },
        managerDirective: { findMany: async () => [] },
        product: { findMany: async () => [] },
        refund: { findMany: async () => [] },
        whatsAppMessage: { findMany: async () => [] },
        appSetting: { findUnique: async () => null },
        setting: { findUnique: async () => null },
    };

    // Match by garment attribute 'Mandarin' & verify admin cost visibility
    const prodAdmin = await mcpTools.handleSearchProductsAndStock(mockPrisma, admin, { search: 'Mandarin' });
    assert.equal(prodAdmin.structured.totalMatched, 1);
    assert.equal(prodAdmin.structured.items[0].color, 'Color');
    assert.equal(prodAdmin.structured.items[0].costConfidence, 'LAST_PURCHASE');
    assert.equal(prodAdmin.structured.items[0].garmentProfile.fabric, 'Linen');
    assert.equal(prodAdmin.structured.items[0].lastPurchaseUnitCost, 680);

    // Verify staff cost redaction
    const prodStaff = await mcpTools.handleSearchProductsAndStock(mockPrisma, staff, { search: 'Linen' });
    assert.equal(prodStaff.structured.items[0].costPrice, undefined);
    assert.equal(prodStaff.structured.items[0].lastPurchaseUnitCost, undefined);

    // Expenses tool reads normalized shopExpenseSummary
    const expRes = await mcpTools.handleCashDrawerAndExpenses(mockPrisma, admin, { days: 30 });
    assert.equal(expRes.structured.expensesSummary.totalReviewedPaise, 1500000);
    assert.match(expRes.text, /RENT: 1 entries/);

    // Suppliers tool merges supplier terms + masked phone & honors staff RBAC redaction
    const supAdmin = await mcpTools.handleSuppliersPurchasesAndCredits(mockPrisma, admin, {});
    assert.equal(supAdmin.structured.suppliers[0].paymentTerms, '30 days credit');
    assert.equal(supAdmin.structured.suppliers[0].leadTimeDays, 5);
    assert.equal(supAdmin.structured.suppliers[0].moq, 24);
    assert.equal(supAdmin.structured.suppliers[0].phoneMasked, '******4321');
    assert.equal(supAdmin.structured.recentPurchases[0].lines[0].landedUnitCostPaise, 40950);
    assert.equal(supAdmin.structured.activeCreditNotes[0].code, 'CN-777');

    const supStaff = await mcpTools.handleSuppliersPurchasesAndCredits(mockPrisma, staff, {});
    assert.equal(supStaff.structured.suppliers[0].duePaise, null);
    assert.equal(supStaff.structured.recentPurchases[0].totalPaise, null);
    assert.equal(supStaff.structured.recentPurchases[0].lines[0].landedUnitCostPaise, undefined);
});

test('Desktop SQLite Phase 2: Supplier metadata merges into manager report, landed purchase cost used, and mergeMatching groups styles', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-phase2-'));
    const { PrismaClient } = require(path.join(root, 'prisma/generated/client'));
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + path.join(dir, 'phase2.db').replaceAll('\\', '/') } } });
    try {
        const sql = execFileSync(
            process.execPath,
            [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', path.join(root, 'prisma/generated/client/schema.prisma'), '--script'],
            { encoding: 'utf8', cwd: root }
        );
        for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(stmt);

        const admin = await db.user.create({
            data: {
                username: 'owner2',
                password: 'pw',
                name: 'Owner',
                role: 'ADMIN',
                isActive: true,
                permViewCostPrice: true,
                permViewInsights: true,
                permManageProducts: true,
            },
        });
        const cat = await db.category.create({ data: { name: 'Shirts' } });

        const purchases = loadTs('electron/purchases.service');
        const stockConv = loadTs('electron/stock-conversion.service');
        const manager = loadTs('electron/manager.service');

        await purchases.ensurePurchaseSchema(db);
        const sup = await purchases.upsertSupplier(db, { name: 'Raymond Distributors', paymentTerms: '45 days', leadTimeDays: 7, moq: 12 }, admin);
        assert.equal(sup.paymentTerms, '45 days');
        const list = await purchases.listSuppliers(db, admin);
        assert.equal(list.length, 1);

        // Save audited stock with mergeMatching: true + fileHash + Color preserved + custom GST 12%
        const entry = await stockConv.saveStockEntry(
            db,
            {
                operationId: randomUUID(),
                batchName: 'Festival Shirts',
                fileHash: 'b'.repeat(64),
                mergeMatching: true,
                rows: [
                    { sourceRowId: 'row-m', name: 'Raymond Check', category: 'Shirts', brand: 'Raymond', size: 'M', mrp: 1499, sellingPrice: 1299, taxRate: 12, quantity: 4, attributes: { color: 'Color', fabric: 'Cotton', pattern: 'Checked' } },
                    { sourceRowId: 'row-l', name: 'Raymond Check', category: 'Shirts', brand: 'Raymond', size: 'L', mrp: 1499, sellingPrice: 1299, taxRate: 12, quantity: 6, attributes: { color: 'Color', fabric: 'Cotton', pattern: 'Checked' } },
                ],
            },
            admin,
            []
        );
        assert.equal(entry.totalPieces, 10);
        const prods = await db.product.findMany({ include: { variants: true } });
        assert.equal(prods.length, 1);
        assert.equal(prods[0].taxRate, 12);
        assert.equal(prods[0].variants.length, 2);
        assert.equal(prods[0].variants[0].color, 'Color');
        assert.equal(prods[0].variants[0].sellingPrice, 1299);

        // Receive purchase with extra charges so landed unit cost differs from unitCost (400 + 50/pc = 450)
        await purchases.receivePurchase(
            db,
            {
                operationId: randomUUID(),
                supplier: 'Raymond Distributors',
                invoiceNumber: 'RD-001',
                invoiceDate: new Date().toISOString().slice(0, 10),
                batchName: 'Nov Lot',
                discount: 0,
                charges: 500,
                paid: 0,
                paymentMode: 'UPI',
                lines: [
                    {
                        variantId: prods[0].variants[0].id,
                        quantity: 10,
                        unitCost: 400,
                        sellingPrice: 1299,
                        mrp: 1499,
                        expectedSellingPrice: 1299,
                        expectedMrp: 1499,
                    },
                ],
                tax: { supplierGstin: '', cgst: 0, sgst: 0, igst: 0, roundOff: 0, itcStatus: 'PENDING' },
            },
            admin
        );

        // Also simulate fast sales on the purchased variant (leaving stock=1 and depleting FIFO lot)
        // so restockPlan resolves cost from LAST_PURCHASE landed unit cost = ₹450 (45000p), not raw ₹400!
        await db.productVariant.update({ where: { id: prods[0].variants[0].id }, data: { stock: 1 } });
        await db.$executeRawUnsafe('UPDATE "StockCostLot" SET remainingQuantity = 0, remainingCostPaise = 0 WHERE variantId = ?', prods[0].variants[0].id);
        await db.sale.create({
            data: {
                billNo: 'P2-001',
                userId: admin.id,
                subtotal: 12990,
                discount: 0,
                taxAmount: 0,
                cgst: 0,
                sgst: 0,
                grandTotal: 12990,
                paidAmount: 12990,
                changeAmount: 0,
                createdAt: new Date(Date.now() - 86_400_000),
                items: {
                    create: {
                        variantId: prods[0].variants[0].id,
                        productName: 'Raymond Check',
                        quantity: 10,
                        mrp: 1499,
                        sellingPrice: 1299,
                        taxRate: 12,
                        taxAmount: 0,
                        total: 12990,
                    },
                },
                payments: { create: { paymentMode: 'UPI', amount: 12990 } },
            },
        });

        const report = await manager.getStoreManagerReport(db, admin);
        const supReport = report.operationsSummary.suppliers.find((s) => s.supplier === 'Raymond Distributors');
        assert.ok(supReport);
        assert.equal(supReport.paymentTerms, '45 days');
        assert.equal(supReport.leadTimeDays, 7);
        assert.equal(supReport.moq, 12);
        const restockItem = report.restockPlan.find((r) => r.variantId === prods[0].variants[0].id);
        assert.ok(restockItem);
        assert.equal(restockItem.lastSupplier, 'Raymond Distributors');
        assert.equal(restockItem.unitCostPaise, 45000);
    } finally {
        await db.$disconnect();
        if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('zain-phase2-')) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('CloudSyncService respects setUploadBlocked guard and skips all cloud POSTs when blocked', async () => {
    let axiosCalls = 0;
    const fakeAxios = {
        get: async () => { axiosCalls++; return { data: {} }; },
        post: async () => { axiosCalls++; return { data: { success: true } }; },
    };
    const { cloudSync: svc } = loadTs('electron/sync.service', (name) => {
        if (name === 'axios') return { default: fakeAxios };
        if (name === '@prisma/client') return { PrismaClient: class {} };
        if (name === './manager.service') return { executeManagerAction: async () => ({}), getStoreManagerReport: async () => ({}), WHATSAPP_INQUIRY_SIGNALS_KEY: 'WA' };
        return undefined;
    });

    svc.setPrismaInstance({});
    svc.setApiUrl('https://zain-cloud.onrender.com');
    svc.setSyncSecret('sync-sec');
    svc.setUploadBlocked(true, 'Blocked in dev env');

    await svc.queueSale('sale-1');
    const opsResult = await svc.syncOperationsToCloud();
    const invResult = await svc.syncInventory();
    assert.equal(axiosCalls, 0);
    assert.equal(opsResult.success, false);
    assert.equal(opsResult.error, 'Blocked in dev env');
    assert.equal(invResult.success, false);
    assert.equal(invResult.error, 'Blocked in dev env');
});

test('StockEntryView opt-in grouping and Default GST % populate payload safely', async () => {
    let tree;
    let index = 0;
    let dirty = true;
    const hooks = [];
    const effects = [];
    const requests = [];
    const react = {
        Fragment: 'Fragment',
        createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.length === 1 ? children[0] : children } }),
        useState(initial) {
            const i = index++;
            hooks[i] ||= { value: typeof initial === 'function' ? initial() : initial };
            return [hooks[i].value, (v) => { const next = typeof v === 'function' ? v(hooks[i].value) : v; if (!Object.is(next, hooks[i].value)) { hooks[i].value = next; dirty = true; } }];
        },
        useRef(initial) { const i = index++; hooks[i] ||= { value: { current: initial } }; return hooks[i].value; },
        useEffect(fn, deps) { const i = index++; if (!hooks[i] || !deps || deps.some((v, j) => !Object.is(v, hooks[i].deps[j]))) { hooks[i] = { deps }; effects.push(fn); } },
    };
    const mod = loadTs('src/components/stock/StockEntryView.tsx', (name) => {
        if (name === 'react') return { __esModule: true, default: react, ...react };
        if (name.endsWith('/authStore')) return { useAuthStore: { getState: () => ({ user: { id: 'owner', role: 'ADMIN', isActive: true } }) } };
        if (name.endsWith('/Toast')) return { showToast() {} };
        if (name === 'lucide-react') return new Proxy({}, { get: (_, k) => k });
        if (name.endsWith('/stock-conversion.service')) return { stockConversionService: { saveEntry: (input) => new Promise((resolve) => requests.push({ input, resolve })) } };
        if (name.endsWith('/excel-audit.service')) return { excelAuditService: {} };
        for (const c of ['Button', 'Input', 'ConfirmDialog', 'Modal']) if (name.endsWith('/' + c)) return { [c]: c };
        return undefined;
    });
    const render = () => {
        for (let c = 0; dirty; c++) {
            assert.ok(c < 20);
            dirty = false;
            index = 0;
            tree = mod.StockEntryView({ mode: 'MANUAL', onBlockedChange() {}, onSaved() {} });
            effects.splice(0).forEach((fn) => fn());
        }
    };
    const all = () => {
        const nodes = [];
        const visit = (n) => {
            if (!n || typeof n !== 'object') return;
            if (Array.isArray(n)) return n.forEach(visit);
            if (['ConfirmDialog', 'Modal'].includes(n.type) && !n.props.isOpen) return;
            nodes.push(n);
            visit(n.props?.children);
        };
        visit(tree);
        return nodes;
    };
    const find = (p) => all().find(p);
    const text = (n) => (n == null || typeof n === 'boolean' ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(text).join(' ') : text(n.props?.children));
    render();
    for (const [f, v] of [['Category', 'Shirts'], ['Brand', 'Raymond'], ['Size', 'L'], ['Mrp', '1299'], ['Quantity', '5']]) {
        find((n) => n.type === 'input' && n.props['aria-label']?.startsWith(f + ' ')).props.onChange({ target: { value: v } });
        render();
    }
    find((n) => n.type === 'Input' && n.props.label.startsWith('Default GST')).props.onChange({ target: { value: '12' } });
    render();
    find((n) => n.type === 'input' && n.props['aria-label'] === 'Group identical styles and sizes into one product').props.onChange({ target: { checked: true } });
    render();
    find((n) => n.type === 'Button' && text(n).trim() === 'Save stock to inventory').props.onClick();
    render();
    const savePromise = find((n) => n.type === 'ConfirmDialog').props.onConfirm();
    render();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].input.mergeMatching, true);
    assert.equal(requests[0].input.rows[0].taxRate, 12);
    requests[0].resolve({ totalPieces: 5, batchName: 'Stock' });
    await savePromise;
});
