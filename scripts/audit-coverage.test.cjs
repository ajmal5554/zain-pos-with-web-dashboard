const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTs(relativePath, overrides = {}, cache = new Map()) {
    const abs = path.isAbsolute(relativePath) ? relativePath : path.resolve(root, relativePath);
    if (cache.has(abs)) return cache.get(abs).exports;
    const mod = { exports: {} };
    cache.set(abs, mod);

    const src = fs.readFileSync(abs, 'utf8');
    const js = ts.transpileModule(src, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;

    const localRequire = (name) => {
        if (Object.hasOwn(overrides, name)) return overrides[name];
        if (name === 'crypto' || name === 'node:crypto') {
            const c = require('node:crypto');
            return { ...c, default: c };
        }
        if (name.startsWith('.')) {
            const candidate = path.resolve(path.dirname(abs), name + '.ts');
            if (fs.existsSync(candidate)) {
                return loadTs(candidate, overrides, cache);
            }
        }
        return require(name);
    };

    vm.runInNewContext(
        js,
        {
            exports: mod.exports,
            module: mod,
            require: localRequire,
            process: { env: { ...process.env, CLOUD_SYNC_SECRET: 'test-secret' } },
            Buffer,
            Uint8Array,
            ArrayBuffer,
            Date,
            Error,
            Map,
            Set,
            Promise,
            setTimeout,
            clearTimeout,
            console,
        },
        { filename: abs }
    );
    return mod.exports;
}

test('auditContract parity across Desktop, Cloud API, and Web Dashboard', () => {
    const desktop = loadTs('src/lib/auditContract.ts');
    const api = loadTs('zain-pos-api/src/lib/auditContract.ts');
    const dashboard = loadTs('zain-pos-dashboard/src/lib/auditContract.ts');

    const normalize = (val) => JSON.parse(JSON.stringify(val));
    assert.deepEqual(normalize(api.CATEGORY_MAP), normalize(desktop.CATEGORY_MAP));
    assert.deepEqual(normalize(dashboard.CATEGORY_MAP), normalize(desktop.CATEGORY_MAP));
    assert.deepEqual(normalize(api.ACTION_TITLES), normalize(desktop.ACTION_TITLES));
    assert.deepEqual(normalize(dashboard.ACTION_TITLES), normalize(desktop.ACTION_TITLES));

    const sampleActions = new Set([
        ...Object.values(desktop.CATEGORY_MAP).flat(),
        'CUSTOM_EXPENSE_CHECK',
        'WHATSAPP_CUSTOM_ALERT',
        'UNKNOWN_ACTION_XYZ',
    ]);

    for (const action of sampleActions) {
        assert.equal(api.getActionCategory(action), desktop.getActionCategory(action), `Category mismatch for ${action}`);
        assert.equal(dashboard.getActionCategory(action), desktop.getActionCategory(action), `Dashboard category mismatch for ${action}`);
        assert.equal(api.getActionSeverity(action), desktop.getActionSeverity(action), `Severity mismatch for ${action}`);
        assert.equal(dashboard.getActionSeverity(action), desktop.getActionSeverity(action), `Dashboard severity mismatch for ${action}`);
        assert.equal(api.formatActionTitle(action), desktop.formatActionTitle(action), `Title mismatch for ${action}`);
        assert.equal(dashboard.formatActionTitle(action), desktop.formatActionTitle(action), `Dashboard title mismatch for ${action}`);
        assert.equal(api.isRoutineLoginAction(action), desktop.isRoutineLoginAction(action));
        assert.equal(dashboard.isRoutineLoginAction(action), desktop.isRoutineLoginAction(action));
        assert.equal(api.isSyncNoiseAction(action), desktop.isSyncNoiseAction(action));
        assert.equal(dashboard.isSyncNoiseAction(action), desktop.isSyncNoiseAction(action));
    }
});

test('parseAuditLog handles v2 and legacy shapes cleanly (including SALE_UPDATE customer link, labels, register, expenses, purchases)', () => {
    const contract = loadTs('src/lib/auditContract.ts');
    const baseUser = { id: 'u1', name: 'Raza', role: 'CASHIER', username: 'raza' };
    const mk = (action, details) => ({
        id: randomUUID(),
        action,
        details: typeof details === 'string' ? details : JSON.stringify(details),
        userId: 'u1',
        user: baseUser,
        createdAt: new Date().toISOString(),
    });

    // SALE_UPDATE + type: CUSTOMER_UPDATE must NOT fall into legacy invoice item regex corruption
    const custUpdate = mk('SALE_UPDATE', {
        version: 2,
        type: 'CUSTOMER_UPDATE',
        saleId: 's1',
        billNo: '2442',
        customerName: 'Faisal',
        customerPhone: '9876543210',
        summary: 'Customer assigned to Bill #2442: Faisal (9876543210)',
    });
    assert.equal(contract.getActionCategory(custUpdate.action, custUpdate.details), 'sales');
    const parsedCust = contract.parseAuditLog(custUpdate);
    assert.equal(parsedCust.invoiceNo, '2442');
    assert.match(parsedCust.narrative, /Faisal/);
    assert.equal(parsedCust.diff, undefined);
    assert.equal(parsedCust.rawJson?.type, 'CUSTOMER_UPDATE');

    // LABEL_PRINT
    const labelLog = mk('LABEL_PRINT', {
        version: 2,
        type: 'LABEL_PRINT',
        category: 'inventory',
        summary: 'Printed 25 labels for Cotton Shirt [4649336]',
        entity: { kind: 'product_variant', label: 'Cotton Shirt', code: '4649336' },
        metrics: { printedCount: 25, requestedTotal: 25 },
    });
    const parsedLabel = contract.parseAuditLog(labelLog);
    assert.equal(parsedLabel.structured?.metrics?.printedCount, 25);
    assert.match(parsedLabel.narrative, /Printed 25 labels/);

    // CASH_REGISTER_CLOSE + CASH_REGISTER_CANCEL + REGISTER_ADJUST_FLOAT
    const closeLog = mk('CASH_REGISTER_CLOSE', {
        version: 2,
        type: 'CASH_REGISTER_CLOSE',
        actualCashCounted: 4950,
        expectedCash: 5000,
        difference: -50,
        openingFloat: 1000,
        notes: 'Short by 50',
        summary: 'Closed register: counted 4950 vs expected 5000',
    });
    const parsedClose = contract.parseAuditLog(closeLog);
    assert.equal(parsedClose.cashDetails?.actionType, 'CLOSE');
    assert.equal(parsedClose.cashDetails?.actualCashCounted, 4950);
    assert.equal(parsedClose.cashDetails?.expectedCash, 5000);
    assert.equal(parsedClose.cashDetails?.difference, -50);

    const floatLog = mk('REGISTER_ADJUST_FLOAT', {
        version: 2,
        before: { openingFloat: 1000 },
        after: { openingFloat: 1500 },
        summary: 'Adjusted float from 1000 to 1500',
    });
    const parsedFloat = contract.parseAuditLog(floatLog);
    assert.equal(parsedFloat.cashDetails?.actionType, 'FLOAT');
    assert.equal(parsedFloat.cashDetails?.previousFloat, 1000);
    assert.equal(parsedFloat.cashDetails?.openingFloat, 1500);

    const cancelDrawerLog = mk('CASH_REGISTER_CANCEL', {
        version: 2,
        originalEntry: { type: 'CASH_OUT', category: 'EXPENSE', amount: 250, note: 'Courier' },
        reason: 'Duplicate entry',
    });
    const parsedCancel = contract.parseAuditLog(cancelDrawerLog);
    assert.equal(parsedCancel.cashDetails?.actionType, 'CANCEL');
    assert.equal(parsedCancel.cashDetails?.originalEntry?.amount, 250);

    // EXPENSE & PURCHASE
    const expLog = mk('EXPENSE_CREATE', {
        version: 2,
        summary: 'Recorded Rent expense ₹600 via UPI',
        metrics: { amount: 600, source: 'UPI' },
    });
    assert.equal(contract.getActionCategory(expLog.action, expLog.details), 'financial');
    assert.match(contract.parseAuditLog(expLog).narrative, /600/);

    const purchLog = mk('PURCHASE_RECEIVE', {
        version: 2,
        summary: 'Received purchase INV-99 from Zenith (3 items, ₹12,500)',
        metrics: { supplier: 'Zenith', invoiceNumber: 'INV-99', total: 12500 },
    });
    assert.equal(contract.getActionCategory(purchLog.action, purchLog.details), 'inventory');
    assert.equal(contract.getActionSeverity('PURCHASE_CANCEL'), 'CRITICAL');
    assert.equal(contract.getActionSeverity('PURCHASE_PAY'), 'FINANCIAL');
});

test('LabelPrintAuditCoordinator consolidates multi-row print jobs and handles aborts', async () => {
    const { LabelPrintAuditCoordinator } = loadTs('electron/audit.helper.ts');
    const flushed = [];
    const coord = new LabelPrintAuditCoordinator(async (input) => {
        flushed.push(input);
    }, 5000);

    // Complete 3-row job = 30 labels total -> exactly 1 flushed entry
    await coord.recordBatchSuccess('u1', {
        printJobId: 'job-1',
        labelsInBatch: 10,
        requestedTotal: 30,
        rowIndex: 0,
        rowCount: 3,
        productName: 'Linen Shirt',
        source: 'Barcode Modal',
    });
    await coord.recordBatchSuccess('u1', {
        printJobId: 'job-1',
        labelsInBatch: 15,
        requestedTotal: 30,
        rowIndex: 1,
        rowCount: 3,
        productName: 'Linen Shirt',
    });
    assert.equal(flushed.length, 0);

    await coord.recordBatchSuccess('u1', {
        printJobId: 'job-1',
        labelsInBatch: 5,
        requestedTotal: 30,
        rowIndex: 2,
        rowCount: 3,
        productName: 'Linen Shirt',
    });
    assert.equal(flushed.length, 1);
    assert.equal(flushed[0].action, 'LABEL_PRINT');
    assert.equal(flushed[0].metrics.printedCount, 30);
    assert.equal(flushed[0].metrics.requestedTotal, 30);
    assert.equal(flushed[0].metrics.aborted, false);

    // Partial stop mid-job
    await coord.recordBatchSuccess('u2', {
        printJobId: 'job-2',
        labelsInBatch: 12,
        requestedTotal: 30,
        rowIndex: 0,
        rowCount: 3,
        productName: 'Cotton Kurti',
    });
    await coord.recordBatchSuccess('u2', {
        printJobId: 'job-2',
        labelsInBatch: 8,
        requestedTotal: 30,
        rowIndex: 1,
        rowCount: 3,
        productName: 'Cotton Kurti',
    });
    const didFlush = await coord.flushJob('u2', 'job-2', 'Printer paper out');
    assert.equal(didFlush, true);
    assert.equal(flushed.length, 2);
    assert.equal(flushed[1].metrics.printedCount, 20);
    assert.equal(flushed[1].metrics.requestedTotal, 30);
    assert.equal(flushed[1].metrics.aborted, true);
    assert.equal(flushed[1].reason, 'Printer paper out');

    // Second flush is a no-op
    assert.equal(await coord.flushJob('u2', 'job-2', 'duplicate'), false);
    assert.equal(flushed.length, 2);
});

test('sanitizeSettingValueForAudit redacts all sensitive credentials and tokens', () => {
    const { sanitizeSettingValueForAudit } = loadTs('electron/audit.helper.ts');

    const secretKeys = [
        ['CLOUD_SYNC_SECRET', 'super-secret-value-999'],
        ['JWT_SECRET', 'jwt-top-secret-xyz'],
        ['GEMINI_API_KEY', 'AIzaSySecretToken12345'],
        ['WEBHOOK_TOKEN', 'tok-secret-888'],
        ['SMTP_PASSWORD', 'my-password-777'],
    ];
    for (const [key, secret] of secretKeys) {
        const res = sanitizeSettingValueForAudit(key, secret);
        assert.equal(res.isSensitive, true);
        assert.equal(res.summarySuffix.includes(secret), false, `Raw secret leaked for ${key}`);
        assert.equal(res.preview, undefined);
    }

    const msgRes = sanitizeSettingValueForAudit(
        'MESSAGING_CONFIG',
        JSON.stringify({ whatsappProvider: 'META', smsProvider: 'FAST2SMS', fast2smsApiKey: 'LEAKED_KEY_99', metaAccessToken: 'EAA_SECRET' })
    );
    assert.equal(msgRes.isSensitive, true);
    assert.match(msgRes.summarySuffix, /META/);
    assert.match(msgRes.summarySuffix, /FAST2SMS/);
    assert.equal(msgRes.summarySuffix.includes('LEAKED_KEY_99'), false);
    assert.equal(msgRes.summarySuffix.includes('EAA_SECRET'), false);

    const urlRes = sanitizeSettingValueForAudit('CLOUD_API_URL', 'https://pos.example.com');
    assert.equal(urlRes.isSensitive, false);
    assert.equal(urlRes.preview, 'https://pos.example.com');
});

test('syncAuditLogs & syncAuditDelta honor dev uploadBlocked guard and mark isSynced when allowed', async () => {
    const posted = [];
    const axiosMock = {
        get: async () => ({ data: {} }),
        post: async (url, body) => {
            posted.push({ url, body });
            return { data: { success: true } };
        },
    };
    const mod = loadTs('electron/sync.service.ts', {
        axios: axiosMock,
        '@prisma/client': { PrismaClient: class {} },
    });

    const auditRows = [
        {
            id: 'aud-1',
            action: 'EXPENSE_CREATE',
            details: '{"summary":"Test"}',
            userId: 'u-1',
            createdAt: new Date(),
            isSynced: false,
            lastSyncedAt: null,
            user: { id: 'u-1', username: 'owner', name: 'Owner', role: 'ADMIN', isActive: true },
        },
    ];
    const updatedWhere = [];
    const prismaMock = {
        auditLog: {
            findMany: async () => auditRows.filter((r) => !r.isSynced),
            updateMany: async ({ where, data }) => {
                updatedWhere.push({ where, data });
                for (const r of auditRows) {
                    if (where.id?.in?.includes(r.id)) Object.assign(r, data);
                }
                return { count: 1 };
            },
        },
    };
    mod.setPrismaInstance(prismaMock);
    mod.cloudSync.setApiUrl('https://zain-pos-api.onrender.com');
    mod.cloudSync.setSyncSecret('secret');
    mod.cloudSync.setUploadBlocked(true, 'Dev upload guard');

    const blockedRes = await mod.cloudSync.syncAuditLogs(auditRows);
    assert.equal(blockedRes.success, false);
    assert.equal(blockedRes.blocked, true);
    const blockedDelta = await mod.cloudSync.syncAuditDelta(50);
    assert.equal(blockedDelta, 0);
    assert.equal(posted.length, 0);
    assert.equal(auditRows[0].isSynced, false);

    // Unblock for allowed localhost target
    mod.cloudSync.setUploadBlocked(false);
    mod.cloudSync.setApiUrl('http://127.0.0.1:4000');
    const okCount = await mod.cloudSync.syncAuditDelta(50);
    assert.equal(okCount, 1);
    assert.equal(posted.length, 1);
    assert.match(posted[0].url, /\/api\/sync\/audit$/);
    assert.equal(auditRows[0].isSynced, true);
    assert.ok(auditRows[0].lastSyncedAt instanceof Date);
});

test('atomic Prisma SQLite transactions log AuditLogs cleanly and roll back on failure (expenses, purchases, catalogue)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-audit-coverage-'));
    const dbPath = path.join(tmpDir, 'audit-test.db').replaceAll('\\', '/');
    const { PrismaClient } = require(path.join(root, 'prisma/generated/client'));
    const db = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });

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
        for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
            await db.$executeRawUnsafe(stmt);
        }

        const owner = await db.user.create({
            data: {
                username: 'audit-owner',
                password: 'hash',
                name: 'Owner',
                role: 'ADMIN',
                isActive: true,
                permManageProducts: true,
                permManageInventory: true,
                permViewCostPrice: true,
                permManageCashDrawer: true,
            },
        });
        const cat = await db.category.create({ data: { name: 'Shirts' } });

        const expenses = loadTs('electron/expenses.service.ts');
        const catalogue = loadTs('electron/catalogue.service.ts');
        const purchases = loadTs('electron/purchases.service.ts');
        await catalogue.ensureCatalogueSchema(db);
        await purchases.ensurePurchaseSchema(db);

        const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(new Date());

        // 1. Catalogue saveProduct: create + update, NEVER leaking costPrice into AuditLog.details
        const secretCost = 432.5;
        const createdProd = await catalogue.saveProduct(
            db,
            {
                requestId: randomUUID(),
                name: 'Royal Oxford Shirt',
                categoryId: cat.id,
                variants: [
                    { barcode: '900101', size: 'M', color: 'White', mrp: 1200, sellingPrice: 999, costPrice: secretCost, minStock: 4 },
                ],
            },
            owner
        );
        const updatedProd = await catalogue.saveProduct(
            db,
            {
                requestId: randomUUID(),
                id: createdProd.id,
                name: 'Royal Oxford Shirt Updated',
                categoryId: cat.id,
                updatedAt: createdProd.updatedAt,
                variants: [
                    { id: createdProd.variants[0].id, barcode: '900101', size: 'M', color: 'White', mrp: 1250, sellingPrice: 1050, costPrice: 455.25, minStock: 4 },
                ],
            },
            owner
        );
        assert.equal(updatedProd.name, 'Royal Oxford Shirt Updated');

        const prodLogs = await db.auditLog.findMany({
            where: { action: { in: ['PRODUCT_CREATE', 'PRODUCT_UPDATE'] } },
            orderBy: { createdAt: 'asc' },
        });
        assert.equal(prodLogs.length, 2);
        assert.equal(prodLogs[0].action, 'PRODUCT_CREATE');
        assert.equal(prodLogs[1].action, 'PRODUCT_UPDATE');
        for (const row of prodLogs) {
            assert.equal(row.details.includes('costPrice'), false);
            assert.equal(row.details.includes('432.5'), false);
            assert.equal(row.details.includes('455.25'), false);
        }

        // 2. Expenses create + void + rollback guard
        const expRes = await expenses.createExpense(
            db,
            {
                operationId: randomUUID(),
                date: today,
                category: 'RENT',
                amount: 1500,
                note: 'Monthly shop rent',
                paymentSource: 'UPI',
            },
            owner
        );
        await expenses.actOnExpense(
            db,
            {
                operationId: randomUUID(),
                id: expRes.id,
                expectedRevision: 1,
                action: 'VOID',
                reason: 'Entered twice by mistake',
            },
            owner
        );
        const expLogs = await db.auditLog.findMany({
            where: { action: { in: ['EXPENSE_CREATE', 'EXPENSE_VOID'] } },
            orderBy: { createdAt: 'asc' },
        });
        assert.equal(expLogs.length, 2);
        assert.equal(JSON.parse(expLogs[0].details).metrics.amount, 1500);
        assert.equal(JSON.parse(expLogs[1].details).reason, 'Entered twice by mistake');

        // 3. Purchase receive + late failure rollback leaves AuditLog count untouched
        const conversion = loadTs('electron/stock-conversion.service.ts');
        const trackedStock = await conversion.saveStockEntry(
            db,
            {
                operationId: randomUUID(),
                batchName: 'Audit Tracked Intake',
                rows: [
                    {
                        name: 'Tracked Purchase Shirt',
                        category: 'Shirts',
                        brand: 'Mill',
                        size: 'L',
                        mrp: 1250,
                        quantity: 5,
                        attributes: { fabric: 'Cotton', pattern: 'Solid' },
                    },
                ],
            },
            owner
        );
        const trackedVariantId = trackedStock.items[0].variantId;

        const purchRes = await purchases.receivePurchase(
            db,
            {
                operationId: randomUUID(),
                supplier: 'Mill House',
                invoiceNumber: 'MH-2026-01',
                invoiceDate: today,
                batchName: 'December Intake',
                discount: 0,
                charges: 0,
                paid: 0,
                paymentMode: 'UPI',
                lines: [
                    {
                        variantId: trackedVariantId,
                        quantity: 5,
                        unitCost: 450,
                        sellingPrice: 1250,
                        mrp: 1250,
                        expectedSellingPrice: 1250,
                        expectedMrp: 1250,
                    },
                ],
            },
            owner
        );
        assert.ok(purchRes.id);

        const purchLogs = await db.auditLog.findMany({ where: { action: 'PURCHASE_RECEIVE' } });
        assert.equal(purchLogs.length, 1);

        const countBeforeRollback = await db.auditLog.count();
        await assert.rejects(
            purchases.receivePurchase(
                db,
                {
                    operationId: randomUUID(),
                    supplier: 'Mill House',
                    invoiceNumber: 'MH-2026-FAIL',
                    invoiceDate: today,
                    batchName: 'Bad Intake',
                    discount: 0,
                    charges: 0,
                    paid: 0,
                    paymentMode: 'UPI',
                    lines: [
                        {
                            variantId: trackedVariantId,
                            quantity: 2,
                            unitCost: 450,
                            sellingPrice: 1250,
                            mrp: 1250,
                            expectedSellingPrice: 9999,
                            expectedMrp: 1250,
                        },
                    ],
                },
                owner
            )
        );
        assert.equal(await db.auditLog.count(), countBeforeRollback);
    } finally {
        await db.$disconnect();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
