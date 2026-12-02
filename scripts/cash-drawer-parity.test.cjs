const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const transpile = (source) =>
    ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;

function loadTsModule(relPath, extraRequires = {}) {
    const code = transpile(fs.readFileSync(path.join(root, relPath), 'utf8'));
    const mod = { exports: {} };
    vm.runInNewContext(code, {
        module: mod,
        exports: mod.exports,
        require: (name) => (name in extraRequires ? extraRequires[name] : require(name)),
        console,
        Date,
        Promise,
        Set,
        Map,
        Math,
        Number,
        Array,
        String,
        JSON,
        setTimeout,
        clearTimeout,
        process,
    });
    return mod.exports;
}

const math = loadTsModule('zain-pos-api/src/lib/cashDrawerMath.ts');

test('computeSaleCashPaid mirrors Desktop POS for cash, split, non-cash, and replacement bills', () => {
    assert.equal(
        math.computeSaleCashPaid({
            paymentMethod: 'CASH',
            grandTotal: 1200,
            paidAmount: 1500, // tender before Rs.300 change
            payments: [{ paymentMode: 'CASH', amount: 1200 }],
        }),
        1200
    );

    assert.equal(
        math.computeSaleCashPaid({
            paymentMethod: 'SPLIT',
            grandTotal: 2000,
            paidAmount: 2000,
            payments: [
                { paymentMode: 'CASH', amount: 750 },
                { paymentMode: 'UPI', amount: 1250 },
            ],
        }),
        750
    );

    assert.equal(
        math.computeSaleCashPaid({
            paymentMethod: 'UPI',
            grandTotal: 900,
            paidAmount: 900,
            payments: [{ paymentMode: 'UPI', amount: 900 }],
        }),
        0
    );

    // Exchange replacement bill: only fresh CASH paid enters drawer, never EXCHANGE_CREDIT
    assert.equal(
        math.computeSaleCashPaid({
            paymentMethod: 'CASH',
            grandTotal: 1500,
            paidAmount: 400,
            remarks: 'Replacement sale for Invoice #INV-100',
            payments: [
                { paymentMode: 'EXCHANGE_CREDIT', amount: 1100 },
                { paymentMode: 'CASH', amount: 400 },
            ],
        }),
        400
    );

    // Even if legacy sync omitted payment breakdown rows on a replacement bill, do not overcount credit
    assert.equal(
        math.computeSaleCashPaid({
            paymentMethod: 'CASH',
            grandTotal: 1500,
            paidAmount: 400,
            remarks: 'Replacement sale for Invoice #INV-100',
            payments: [],
        }),
        400
    );
});

test('computeRefundCashPaid never deducts paymentless or store-credit/UPI refunds from cash drawer', () => {
    assert.equal(
        math.computeRefundCashPaid({
            payments: [{ paymentMode: 'CASH', amount: 550 }],
        }),
        550
    );

    assert.equal(
        math.computeRefundCashPaid({
            payments: [{ paymentMode: 'STORE_CREDIT', amount: 800 }],
        }),
        0
    );

    assert.equal(
        math.computeRefundCashPaid({
            payments: [{ paymentMode: 'UPI', amount: 600 }],
        }),
        0
    );

    // Regression: paymentless refund row must contribute 0 cash outflow (matching Desktop getTodaySalesData)
    assert.equal(
        math.computeRefundCashPaid({
            payments: [],
            totalRefundAmount: 1200,
        }),
        0
    );
});

test('computeDayCashFromRecords and computeRegisterTotals match Desktop expected cash formula', () => {
    const daySummary = math.computeDayCashFromRecords(
        [
            {
                id: 's1',
                billNo: '101',
                customerName: 'A',
                paymentMethod: 'CASH',
                grandTotal: 1000,
                paidAmount: 1000,
                createdAt: new Date('2026-12-01T05:00:00.000Z'),
                payments: [{ paymentMode: 'CASH', amount: 1000 }],
            },
            {
                id: 's2',
                billNo: '102',
                customerName: 'B',
                paymentMethod: 'SPLIT',
                grandTotal: 1500,
                paidAmount: 1500,
                createdAt: new Date('2026-12-01T06:00:00.000Z'),
                payments: [
                    { paymentMode: 'CASH', amount: 500.5 },
                    { paymentMode: 'UPI', amount: 999.5 },
                ],
            },
        ],
        [
            {
                id: 'r1',
                totalRefundAmount: 900,
                reason: 'Store credit',
                refundDate: new Date('2026-12-01T07:00:00.000Z'),
                payments: [], // legacy / store-credit empty payments -> must deduct 0 cash!
                invoice: { billNo: '100', customerName: 'C' },
            },
            {
                id: 'r2',
                totalRefundAmount: 200,
                reason: 'Cash return',
                refundDate: new Date('2026-12-01T08:00:00.000Z'),
                payments: [{ paymentMode: 'CASH', amount: 200 }],
                invoice: { billNo: '101', customerName: 'A' },
            },
        ]
    );

    assert.equal(daySummary.grossCashSales, 1500.5);
    assert.equal(daySummary.cashRefunds, 200);
    assert.equal(daySummary.netCashSales, 1300.5);
    assert.equal(daySummary.entries.length, 3); // 2 cash sales + 1 cash refund (paymentless r1 excluded)

    const totals = math.computeRegisterTotals({
        openingFloat: 2000,
        netCashSales: daySummary.netCashSales,
        transactions: [
            { type: 'CASH_IN', amount: 500 },
            { type: 'CASH_OUT', amount: 300.25 },
        ],
    });
    assert.deepEqual(JSON.parse(JSON.stringify(totals)), {
        openingFloat: 2000,
        cashIn: 500,
        cashOut: 300.25,
        expectedCash: 3500.25,
    });
});

test('dedupeLatestClosedPerDate skips open dates and takes latest closing per date', () => {
    const openDates = new Set(['2026-12-01']);
    const closedRows = [
        { id: 'c-today-closed', date: '2026-12-01' }, // excluded because today has an OPEN shift
        { id: 'c-nov30-latest', date: '2026-11-30' },
        { id: 'c-nov30-older', date: '2026-11-30' },
        { id: 'c-nov29', date: '2026-11-29' },
    ];
    const deduped = math.dedupeLatestClosedPerDate(closedRows, openDates, 10);
    assert.deepEqual(
        JSON.parse(JSON.stringify(deduped.map((r) => r.id))),
        ['c-nov30-latest', 'c-nov29']
    );
});

test('CloudSyncService serializes concurrent syncSaleRealtime calls without dropping second sale', async () => {
    const postedBills = [];
    const updatedIds = [];
    const fakeAxios = {
        __esModule: true,
        default: {
            post: async (_url, body) => {
                await new Promise((r) => setTimeout(r, 20));
                for (const s of body.sales || []) postedBills.push(s.billNo);
                return { data: { success: true } };
            },
            get: async () => ({ data: {} }),
        },
    };

    const syncMod = loadTsModule('electron/sync.service.ts', {
        axios: fakeAxios,
        '@prisma/client': { PrismaClient: class {} },
        './catalogue-sync.service': {
            prepareCatalogueSync: async () => ({}),
            acknowledgeCatalogueSync: async () => {},
            CATALOGUE_METADATA_VERSION: 1,
        },
        './manager.service': {
            executeManagerAction: async () => ({}),
            getStoreManagerReport: async () => ({}),
            WHATSAPP_INQUIRY_SIGNALS_KEY: 'key',
        },
    });

    const svc = syncMod.cloudSync;
    svc.setApiUrl('https://api.example.com');
    svc.setSyncSecret('test-secret');
    svc.setPrismaInstance({
        sale: {
            update: async ({ where }) => {
                updatedIds.push(where.id);
                return {};
            },
        },
    });

    // Fire two rapid realtime syncs concurrently
    await Promise.all([
        svc.syncSaleRealtime({ id: 'sale-1', billNo: 'B-001' }),
        svc.syncSaleRealtime({ id: 'sale-2', billNo: 'B-002' }),
    ]);

    assert.deepEqual(postedBills, ['B-001', 'B-002']);
    assert.deepEqual(updatedIds, ['sale-1', 'sale-2']);
});

test('CloudSyncService.syncCashDrawer reconciles stale Cloud OPEN rows (re-uploads closed or purges missing)', async () => {
    const apiPosts = [];
    const fakeAxios = {
        __esModule: true,
        default: {
            post: async (url, body) => {
                apiPosts.push({ url, body });
                // First push reports stale OPEN register ids on Cloud
                if (apiPosts.length === 1) {
                    return { data: { success: true, staleOpenIds: ['reg-ghost-open', 'reg-old-closed'] } };
                }
                return { data: { success: true, staleOpenIds: [] } };
            },
            get: async () => ({ data: {} }),
        },
    };

    const syncMod = loadTsModule('electron/sync.service.ts', {
        axios: fakeAxios,
        '@prisma/client': { PrismaClient: class {} },
        './catalogue-sync.service': {
            prepareCatalogueSync: async () => ({}),
            acknowledgeCatalogueSync: async () => {},
            CATALOGUE_METADATA_VERSION: 1,
        },
        './manager.service': {
            executeManagerAction: async () => ({}),
            getStoreManagerReport: async () => ({}),
            WHATSAPP_INQUIRY_SIGNALS_KEY: 'key',
        },
    });

    const svc = syncMod.cloudSync;
    svc.setApiUrl('https://api.example.com');
    svc.setSyncSecret('test-secret');
    svc.setPrismaInstance({
        $queryRawUnsafe: async (sql, ...params) => {
            if (sql.includes("WHERE status = 'OPEN'")) {
                return [{ id: 'reg-today', date: '2026-12-01', status: 'OPEN', openingFloat: 1000 }];
            }
            if (sql.includes('ORDER BY date DESC, "openedAt" DESC LIMIT')) {
                return [{ id: 'reg-today', date: '2026-12-01', status: 'OPEN', openingFloat: 1000 }];
            }
            if (sql.includes('WHERE id IN')) {
                // Only 'reg-old-closed' exists in SQLite (was closed locally); 'reg-ghost-open' does not exist locally
                assert.deepEqual(params, ['reg-ghost-open', 'reg-old-closed']);
                return [{ id: 'reg-old-closed', date: '2026-11-20', status: 'CLOSED', openingFloat: 500, closingActual: 800 }];
            }
            if (sql.includes('FROM "CashDrawerTx"')) {
                return [];
            }
            return [];
        },
    });

    const res = await svc.syncCashDrawer(10);
    assert.equal(res.success, true);
    assert.equal(apiPosts.length, 2);
    assert.deepEqual(apiPosts[0].body.openRegisterIds, ['reg-today']);
    assert.deepEqual(apiPosts[1].body.registers.map((r) => r.id), ['reg-old-closed']);
    assert.deepEqual(apiPosts[1].body.purgeStaleOpenIds, ['reg-ghost-open']);
});
