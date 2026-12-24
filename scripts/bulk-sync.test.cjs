const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const copy = (v) => JSON.parse(JSON.stringify(v));

function loadSyncModule(axiosMock) {
    const cache = new Map();
    function load(sourcePath) {
        if (cache.has(sourcePath)) return cache.get(sourcePath).exports;
        const mod = { exports: {} };
        cache.set(sourcePath, mod);
        const src = fs.readFileSync(sourcePath, 'utf8');
        const js = ts.transpileModule(src, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        }).outputText;
        const localRequire = (name) => {
            if (name === 'axios') return axiosMock;
            if (name === '@prisma/client') return { PrismaClient: class {} };
            if (name.startsWith('.')) return load(path.resolve(path.dirname(sourcePath), name + '.ts'));
            if (name === 'crypto' || name === 'node:crypto') return require('node:crypto');
            throw new Error(`Unexpected require: ${name}`);
        };
        vm.runInNewContext(js, {
            exports: mod.exports,
            module: mod,
            require: localRequire,
            process: { env: { CLOUD_SYNC_SECRET: 'test-secret' } },
            Date,
            setTimeout,
            clearTimeout,
            console: { log() {}, warn() {}, error() {}, info() {} },
        }, { filename: sourcePath });
        return mod.exports;
    }
    return load(path.join(root, 'electron/sync.service.ts'));
}

function loadNotificationService({ prismaMock, ioMock, webPushMock }) {
    const srcPath = path.join(root, 'zain-pos-api/src/services/notificationService.ts');
    const src = fs.readFileSync(srcPath, 'utf8');
    const js = ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    vm.runInNewContext(js, {
        exports: mod.exports,
        module: mod,
        process: { env: {} },
        Date,
        Map,
        Set,
        setTimeout,
        clearTimeout,
        console: { log() {}, warn() {}, error() {}, info() {} },
        require: (name) => {
            if (name === 'web-push') return webPushMock;
            if (name === '../lib/prisma') return { prisma: prismaMock };
            if (name === '../socket') return { getIO: () => ioMock };
            if (name === './mcpHelpers') return { maskPhonesInText: (s) => s };
            throw new Error(`Unexpected require: ${name}`);
        },
    }, { filename: srcPath });
    return mod.exports.notificationService;
}

function makeInMemoryDb({ sales = [], customers = [], movements = [] } = {}) {
    const store = {
        sale: new Map(sales.map((s) => [s.id, copy(s)])),
        customer: new Map(customers.map((c) => [c.id, copy(c)])),
        product: new Map(),
        productVariant: new Map(),
        exchange: new Map(),
        refund: new Map(),
        inventoryMovement: new Map(movements.map((m) => [m.id, copy(m)])),
        user: new Map(),
    };
    const match = (row, where = {}) => {
        if (where.isSynced !== undefined && row.isSynced !== where.isSynced) return false;
        if (where.id?.gt && !(String(row.id) > String(where.id.gt))) return false;
        if (where.id?.in && !where.id.in.includes(row.id)) return false;
        return true;
    };
    const modelApi = (name) => ({
        count: async ({ where = {} } = {}) => [...store[name].values()].filter((r) => match(r, where)).length,
        findMany: async ({ where = {}, orderBy, take } = {}) => {
            let rows = [...store[name].values()].filter((r) => match(r, where));
            if (orderBy?.id === 'asc') rows.sort((a, b) => String(a.id).localeCompare(String(b.id)));
            if (take) rows = rows.slice(0, take);
            return copy(rows);
        },
        updateMany: async ({ where = {}, data }) => {
            let count = 0;
            for (const row of store[name].values()) {
                if (!match(row, where)) continue;
                Object.assign(row, copy(data));
                count++;
            }
            return { count };
        },
    });
    const prisma = {
        ...Object.fromEntries(Object.keys(store).map((k) => [k, modelApi(k)])),
        syncQueue: { findMany: async () => [], deleteMany: async () => ({ count: 0 }) },
        $queryRawUnsafe: async () => [],
        $transaction: async (cb) => cb(prisma),
    };
    return { store, prisma };
}

test('bulkSyncAll enforces single-flight lock and blocks overlapping verifyAndSync', async () => {
    const { prisma } = makeInMemoryDb({
        sales: [{ id: 's-1', billNo: '101', isSynced: false, items: [], payments: [] }],
    });
    let releaseFirst;
    const gate = new Promise((r) => { releaseFirst = r; });

    const mod = loadSyncModule({
        get: async () => ({ data: { sales: { count: 0 }, products: { count: 0 }, exchanges: { count: 0 }, refunds: { count: 0 }, inventoryMovements: { count: 0 } } }),
        post: async (url) => {
            if (url.endsWith('/sales')) await gate;
            return { data: { success: true, syncedIds: ['s-1'] } };
        },
    });
    mod.setPrismaInstance(prisma);
    mod.cloudSync.setApiUrl('https://cloud.invalid');
    mod.cloudSync.setSyncSecret('test-secret');

    const firstPromise = mod.cloudSync.bulkSyncAll();
    await new Promise((r) => setTimeout(r, 15));

    const second = await mod.cloudSync.bulkSyncAll();
    assert.equal(second.alreadyRunning, true);
    assert.equal(second.success, false);

    const bg = await mod.cloudSync.verifyAndSync();
    assert.equal(bg.success, false);
    assert.match(bg.error, /bulk sync/i);

    releaseFirst();
    const first = await firstPromise;
    assert.equal(first.success, true);
    assert.equal(mod.cloudSync.getBulkSyncStatus().running, false);
});

test('bulkSyncAll smart resume uses /missing-ids and keeps previously synced sales synced', async () => {
    const { store, prisma } = makeInMemoryDb({
        sales: [
            { id: 's-1', billNo: '101', isSynced: true, items: [], payments: [] },
            { id: 's-2', billNo: '102', isSynced: false, items: [], payments: [] },
        ],
    });
    const postedSaleIds = [];
    const mod = loadSyncModule({
        get: async () => ({
            data: {
                capabilities: { missingIdsCheck: true },
                sales: { count: 1 },
                products: { count: 0 },
                exchanges: { count: 0 },
                refunds: { count: 0 },
                inventoryMovements: { count: 0 },
            },
        }),
        post: async (url, body) => {
            if (url.endsWith('/missing-ids')) return { data: { success: true, missingIds: [] } };
            if (url.endsWith('/sales')) {
                for (const s of body.sales) postedSaleIds.push(s.id);
                return { data: { success: true, syncedIds: body.sales.map((s) => s.id) } };
            }
            return { data: { success: true } };
        },
    });
    mod.setPrismaInstance(prisma);
    mod.cloudSync.setApiUrl('https://cloud.invalid');
    mod.cloudSync.setSyncSecret('test-secret');

    const res = await mod.cloudSync.bulkSyncAll();
    assert.equal(res.success, true);
    assert.deepEqual(postedSaleIds, ['s-2']);
    assert.equal(store.sale.get('s-1').isSynced, true);
    assert.equal(store.sale.get('s-2').isSynced, true);
});

test('bulkSyncAll without /missing-ids preserves partial progress on resume instead of dropping to 0%', async () => {
    const { store, prisma } = makeInMemoryDb({
        sales: [
            { id: 's-1', billNo: '101', isSynced: true, items: [], payments: [] },
            { id: 's-2', billNo: '102', isSynced: false, items: [], payments: [] },
        ],
    });
    const postedSaleIds = [];
    const mod = loadSyncModule({
        get: async () => ({
            data: {
                sales: { count: 1 },
                products: { count: 0 },
                exchanges: { count: 0 },
                refunds: { count: 0 },
                inventoryMovements: { count: 0 },
            },
        }),
        post: async (url, body) => {
            if (url.endsWith('/sales')) {
                for (const s of body.sales) postedSaleIds.push(s.id);
                return { data: { success: true, syncedIds: body.sales.map((s) => s.id) } };
            }
            return { data: { success: true } };
        },
    });
    mod.setPrismaInstance(prisma);
    mod.cloudSync.setApiUrl('https://cloud.invalid');
    mod.cloudSync.setSyncSecret('test-secret');

    const res = await mod.cloudSync.bulkSyncAll();
    assert.equal(res.success, true);
    assert.deepEqual(postedSaleIds, ['s-2']);
    assert.equal(store.sale.get('s-2').isSynced, true);
});

test('bulkSyncAll cursor advances past partial rejected sales and passes timeout', async () => {
    const { store, prisma } = makeInMemoryDb({
        sales: [
            { id: 's-1', billNo: '101', isSynced: false, items: [], payments: [] },
            { id: 's-2', billNo: '102', isSynced: false, items: [], payments: [] },
        ],
    });
    const seenTimeouts = [];
    const mod = loadSyncModule({
        get: async () => ({ data: { sales: { count: 0 }, products: { count: 0 }, exchanges: { count: 0 }, refunds: { count: 0 }, inventoryMovements: { count: 0 } } }),
        post: async (url, body, opts) => {
            seenTimeouts.push(opts?.timeout);
            if (url.endsWith('/sales')) {
                assert.equal(body.isBulkSync, true);
                return { data: { success: true, syncedIds: ['s-2'], failed: [{ id: 's-1', error: 'bad item' }] } };
            }
            return { data: { success: true } };
        },
    });
    mod.setPrismaInstance(prisma);
    mod.cloudSync.setApiUrl('https://cloud.invalid');
    mod.cloudSync.setSyncSecret('test-secret');

    const res = await mod.cloudSync.bulkSyncAll();
    assert.equal(res.success, true);
    assert.equal(res.failedSalesCount, 1);
    assert.equal(store.sale.get('s-1').isSynced, false);
    assert.equal(store.sale.get('s-2').isSynced, true);
    assert.ok(seenTimeouts.every((t) => typeof t === 'number' && t > 0));
});

test('notificationService deduplicates concurrent and repeat void notifications for same invoice', async () => {
    const created = [];
    let pushCount = 0;
    const prismaMock = {
        notification: {
            findFirst: async ({ where }) =>
                created.find(
                    (n) =>
                        n.shopId === where.shopId &&
                        n.type === where.type &&
                        n.referenceId === where.referenceId &&
                        (where.message === undefined || n.message === where.message)
                ) || null,
            create: async ({ data }) => {
                const row = { id: `notif-${created.length + 1}`, ...data, createdAt: new Date() };
                created.push(row);
                return row;
            },
        },
        pushSubscription: {
            findMany: async () => [{ id: 'sub-1', endpoint: 'https://push.invalid/1', keys: JSON.stringify({ p256dh: 'a', auth: 'b' }) }],
            delete: async () => ({}),
        },
    };
    const ioMock = { to: () => ({ emit() {} }) };
    const webPushMock = {
        setVapidDetails() {},
        sendNotification: async () => { pushCount++; },
    };

    const notifSvc = loadNotificationService({ prismaMock, ioMock, webPushMock });

    // Concurrent calls for same voided invoice must create only 1 notification and 1 push
    await Promise.all([
        notifSvc.send({ shopId: 'default-shop', type: 'invoice_deleted', title: 'Invoice Voided', message: 'Bill #2440 was voided', referenceId: 'sale-2440', metadata: { billNo: '2440' } }),
        notifSvc.send({ shopId: 'default-shop', type: 'invoice_deleted', title: 'Invoice Voided', message: 'Bill #2440 was voided', referenceId: 'sale-2440', metadata: { billNo: '2440' } }),
    ]);

    // Subsequent repeat call after DB commit also dedupes cleanly
    await notifSvc.send({ shopId: 'default-shop', type: 'invoice_deleted', title: 'Invoice Voided', message: 'Bill #2440 was voided', referenceId: 'sale-2440', metadata: { billNo: '2440' } });

    assert.equal(created.length, 1);
    assert.equal(pushCount, 1);

    // Identical invoice_updated alert dedupes; genuinely new edit amount notifies
    await notifSvc.send({ shopId: 'default-shop', type: 'invoice_updated', title: 'Invoice Updated', message: 'Bill #2440 updated: ₹600', referenceId: 'sale-2440' });
    await notifSvc.send({ shopId: 'default-shop', type: 'invoice_updated', title: 'Invoice Updated', message: 'Bill #2440 updated: ₹600', referenceId: 'sale-2440' });
    await notifSvc.send({ shopId: 'default-shop', type: 'invoice_updated', title: 'Invoice Updated', message: 'Bill #2440 updated: ₹750', referenceId: 'sale-2440' });
    assert.equal(created.length, 3);
    assert.equal(pushCount, 3);
});
