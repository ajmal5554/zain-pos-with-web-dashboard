const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const modules = new Map();

function load(relative) {
    if (modules.has(relative)) return modules.get(relative);
    const exports = {};
    modules.set(relative, exports);
    const filePath = path.join(root, relative.endsWith('.ts') ? relative : `${relative}.ts`);
    const transpiled = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;

    vm.runInNewContext(transpiled, {
        exports,
        module: { exports },
        Buffer,
        Uint8Array,
        ArrayBuffer,
        Date,
        Error,
        Math,
        console,
        process,
        URL,
        fetch: global.fetch,
        AbortSignal: global.AbortSignal,
        require: (name) => {
            if (name === './logger') return { logger: { info() {}, warn() {}, error() {} } };
            if (name.startsWith('.')) {
                const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relative), name));
                return load(resolved);
            }
            return require(name);
        },
    });
    return exports;
}

const { calculateSafeDiscount, simulateDiscount } = load('src/lib/managerDiscount');
const { buildDeterministicProactiveIdeas } = load('src/lib/managerIdeas');
const { askStoreManager, buildCompactStoreContext } = load('electron/manager-ai.service');

test('safe discount guardrail protects landed cost, GST, and min margin', () => {
    const plan = calculateSafeDiscount({
        variantId: 'v1',
        productId: 'p1',
        name: 'Linen Formal Shirt',
        category: 'Shirts',
        size: 'L',
        color: 'White',
        barcode: '100001',
        stock: 10,
        mrpPaise: 149900,
        currentSellingPaise: 120000,
        landedCostPaise: 70000,
        costSource: 'FIFO_LOT',
        taxRate: 5,
        config: { minGrossMarginPercent: 15, includeTaxInFloorCheck: true },
        costAccessGranted: true,
    });

    assert.equal(plan.canDiscountSafely, true);
    assert.ok(plan.floorPricePaise > 85000 && plan.floorPricePaise < 90000);
    assert.ok(plan.maxSafeDiscountPercent >= 25 && plan.maxSafeDiscountPercent <= 30);
    assert.ok(plan.recommendedPricePaise >= plan.floorPricePaise);

    const safeSim = simulateDiscount({
        currentSellingPaise: 120000,
        landedCostPaise: 70000,
        taxRate: 5,
        minMarginPercent: 15,
        includeTaxInFloorCheck: true,
        discountPercent: 15,
    });
    assert.equal(safeSim.safe, true);

    const lossSim = simulateDiscount({
        currentSellingPaise: 120000,
        landedCostPaise: 70000,
        taxRate: 5,
        minMarginPercent: 15,
        includeTaxInFloorCheck: true,
        discountPercent: 45,
    });
    assert.equal(lossSim.safe, false);
    assert.equal(lossSim.belowCost, true);

    // Below-cost variant must never recommend discounting
    const belowCost = calculateSafeDiscount({
        variantId: 'v2',
        productId: 'p2',
        name: 'Old Tee',
        category: 'T-Shirts',
        size: 'M',
        color: 'Black',
        barcode: '100002',
        stock: 5,
        mrpPaise: 50000,
        currentSellingPaise: 40000,
        landedCostPaise: 45000,
        costSource: 'CATALOGUE',
        taxRate: 5,
        config: { minGrossMarginPercent: 15, includeTaxInFloorCheck: true },
        costAccessGranted: true,
    });
    assert.equal(belowCost.canDiscountSafely, false);
    assert.match(belowCost.warning, /below cost/i);

    // Non-cost-permitted user receives redacted plan
    const redacted = calculateSafeDiscount({
        variantId: 'v1',
        productId: 'p1',
        name: 'Linen Formal Shirt',
        category: 'Shirts',
        size: 'L',
        color: 'White',
        barcode: '100001',
        stock: 10,
        mrpPaise: 149900,
        currentSellingPaise: 120000,
        landedCostPaise: 70000,
        costSource: 'FIFO_LOT',
        taxRate: 5,
        config: { minGrossMarginPercent: 15, includeTaxInFloorCheck: true },
        costAccessGranted: false,
    });
    assert.equal(redacted.landedCostPaise, null);
    assert.equal(redacted.floorPricePaise, null);
    assert.equal(redacted.canDiscountSafely, false);
});

test('proactive opportunity radar detects never-stocked seasonal items like balaclavas, size gaps, and WhatsApp requests', () => {
    const ideas = buildDeterministicProactiveIdeas({
        todayIsoDate: '2026-12-01',
        activeProductNames: ['Plain Cotton Shirt', 'Slim Denim Jeans'],
        activeCategoryNames: ['Shirts', 'Jeans'],
        topSellingProducts: [
            {
                productId: 'p1',
                name: 'Plain Cotton Shirt',
                category: 'Shirts',
                unitsSold60: 14,
                sizesInStock: ['M', 'L', 'XL'],
                avgSellingPaise: 89900,
            },
        ],
        avgBillPaise: 110000,
        inboundInquiryTexts: ['Do you have oversized cargo pants or delivery to Kanhangad?'],
    });

    assert.ok(ideas.some((i) => i.id === 'idea-balaclava-rider-pack' && i.neverStockedBefore));
    assert.ok(ideas.some((i) => i.source === 'SIZE_GAP' && i.title.includes('XXL / 3XL')));
    assert.ok(ideas.some((i) => i.source === 'WHATSAPP_DEMAND'));
});

test('desktop manager service computes full report, enforces RBAC, executes audited actions, and supports devBridge', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-manager-'));
    const { PrismaClient } = require(path.join(root, 'prisma/generated/client'));
    const db = new PrismaClient({
        datasources: { db: { url: 'file:' + path.join(dir, 'manager.db').replaceAll('\\', '/') } },
    });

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

        const admin = await db.user.create({
            data: { username: 'mgr-owner', password: 'x', name: 'Owner', role: 'ADMIN', isActive: true },
        });
        const insightsNoCost = await db.user.create({
            data: {
                username: 'mgr-cashier-nocost',
                password: 'x',
                name: 'Staff',
                role: 'CASHIER',
                isActive: true,
                permViewInsights: true,
                permViewCostPrice: false,
            },
        });
        const blockedCashier = await db.user.create({
            data: {
                username: 'mgr-blocked',
                password: 'x',
                name: 'Blocked',
                role: 'CASHIER',
                isActive: true,
                permViewInsights: false,
            },
        });

        const cat = await db.category.create({ data: { name: 'Shirts' } });
        const prod = await db.product.create({
            data: { name: 'Linen Shirt', categoryId: cat.id, taxRate: 5, isActive: true },
        });
        const fastM = await db.productVariant.create({
            data: {
                productId: prod.id,
                sku: 'LIN-M',
                barcode: '200001',
                size: 'M',
                mrp: 1500,
                sellingPrice: 1200,
                costPrice: 700,
                stock: 1,
                minStock: 5,
                isActive: true,
            },
        });
        const deadXXL = await db.productVariant.create({
            data: {
                productId: prod.id,
                sku: 'LIN-XXL',
                barcode: '200002',
                size: 'XXL',
                mrp: 1500,
                sellingPrice: 1200,
                costPrice: 650,
                stock: 8,
                minStock: 2,
                isActive: true,
                createdAt: new Date('2026-07-01T08:00:00Z'),
            },
        });

        await db.$executeRawUnsafe('CREATE TABLE StockVariantTracking (variantId TEXT PRIMARY KEY, activatedAt TEXT NOT NULL)');
        await db.$executeRawUnsafe('INSERT INTO StockVariantTracking VALUES (?, ?)', fastM.id, '2026-08-01T00:00:00Z');
        await db.$executeRawUnsafe('INSERT INTO StockVariantTracking VALUES (?, ?)', deadXXL.id, '2026-08-01T00:00:00Z');

        // Unclosed past register + drawer cash-out needing expense review
        const pastReg = await db.cashRegister.create({
            data: {
                date: '2026-11-28',
                status: 'OPEN',
                openingFloat: 1000,
                transactions: {
                    create: { type: 'CASH_OUT', category: 'EXPENSE', amount: 450, note: 'Shop tea & cleaning' },
                },
            },
        });
        assert.ok(pastReg.id);

        // Recent fast sales of fastM + one heavy discount bill + one DEMO bill (must be excluded)
        const now = new Date('2026-12-01T09:00:00Z');
        for (let i = 1; i <= 6; i++) {
            const d = new Date(Date.UTC(2026, 10, 15 + i, 12, 0, 0));
            await db.sale.create({
                data: {
                    billNo: `B-${i}`,
                    userId: admin.id,
                    customerPhone: i <= 2 ? '9876543210' : null,
                    subtotal: 1200,
                    discount: i === 1 ? 300 : 0,
                    discountPercent: i === 1 ? 25 : 0,
                    taxAmount: 50,
                    cgst: 25,
                    sgst: 25,
                    grandTotal: i === 1 ? 900 : 1200,
                    paidAmount: i === 1 ? 900 : 1200,
                    changeAmount: 0,
                    createdAt: d,
                    items: {
                        create: {
                            variantId: fastM.id,
                            productName: 'Linen Shirt',
                            quantity: 2,
                            mrp: 1500,
                            sellingPrice: 1200,
                            taxRate: 5,
                            taxAmount: 50,
                            total: 2400,
                        },
                    },
                    payments: { create: { paymentMode: 'UPI', amount: i === 1 ? 900 : 1200 } },
                },
            });
        }
        await db.sale.create({
            data: {
                billNo: 'DEMO-999',
                userId: admin.id,
                subtotal: 50000,
                discount: 0,
                taxAmount: 0,
                cgst: 0,
                sgst: 0,
                grandTotal: 50000,
                paidAmount: 50000,
                changeAmount: 0,
                createdAt: new Date('2026-11-29T10:00:00Z'),
                items: {
                    create: {
                        variantId: deadXXL.id,
                        productName: 'Linen Shirt',
                        quantity: 5,
                        mrp: 1500,
                        sellingPrice: 1200,
                        taxRate: 5,
                        taxAmount: 0,
                        total: 6000,
                    },
                },
            },
        });

        const service = load('electron/manager.service');

        await t.test('generates full report and excludes demo bills', async () => {
            const report = await service.getStoreManagerReport(db, admin, now);
            assert.equal(report.sourceBasis, 'DESKTOP_FULL');
            assert.equal(report.costAccessGranted, true);
            // 1 bill at 900 + 5 bills at 1200 = 6900 -> 690000 paise (DEMO bill excluded)
            assert.equal(report.kpis.recentSales28Paise, 690000);
            assert.ok(report.restockPlan.some((r) => r.variantId === fastM.id && r.suggestedQty > 0));
            assert.ok(report.stopAndClearance.some((s) => s.variantId === deadXXL.id));
            assert.ok(report.storeHealth.some((h) => h.category === 'CASH_DRAWER'));
            assert.ok(report.storeHealth.some((h) => h.category === 'EXPENSE_HYGIENE'));
            assert.ok(report.storeHealth.some((h) => h.category === 'DISCOUNT_LEAK'));
            assert.ok(report.proactiveIdeas.length >= 2);
        });

        await t.test('redacts cost/margin fields for staff without permViewCostPrice', async () => {
            await assert.rejects(service.getStoreManagerReport(db, blockedCashier, now), /permission/i);
            const staffReport = await service.getStoreManagerReport(db, insightsNoCost, now);
            assert.equal(staffReport.costAccessGranted, false);
            assert.equal(staffReport.kpis.estimatedRestockBudgetPaise, null);
            assert.equal(staffReport.kpis.cashLockedInSlowStockPaise, null);
            for (const r of staffReport.restockPlan) {
                assert.equal(r.unitCostPaise, null);
                assert.equal(r.estimatedBudgetPaise, null);
            }
            for (const d of staffReport.safeDiscounts) {
                assert.equal(d.landedCostPaise, null);
                assert.equal(d.floorPricePaise, null);
            }
            const ctx = buildCompactStoreContext(staffReport);
            assert.equal(ctx.costAccessGranted, false);
        });

        await t.test('offline and mocked Gemini AI answers work without leaking customer phone PII', async () => {
            const report = await service.getStoreManagerReport(db, admin, now);
            const ctx = buildCompactStoreContext(report);
            assert.equal(JSON.stringify(ctx).includes('9876543210'), false);

            const offlineAns = await askStoreManager({
                report,
                question: 'Can I give 15% discount on dead stock?',
            });
            assert.equal(offlineAns.mode, 'OFFLINE_RULES');
            assert.match(offlineAns.text, /15% discount|Safe on/i);

            const mockFetch = async () => ({
                ok: true,
                status: 200,
                json: async () => ({
                    candidates: [
                        {
                            content: {
                                parts: [
                                    {
                                        text: JSON.stringify({
                                            text: 'Reorder Linen Shirt (M) today and clear XXL at 15% off.',
                                            highlights: ['Reorder M', '15% off XXL'],
                                        }),
                                    },
                                ],
                            },
                        },
                    ],
                }),
            });
            const geminiAns = await askStoreManager({
                report,
                question: 'What should I do today?',
                apiKey: 'test-key-123',
                fetcher: mockFetch,
            });
            assert.equal(geminiAns.mode, 'GEMINI');
            assert.match(geminiAns.text, /Reorder Linen Shirt/);
        });

        await t.test('executes safe price update, purchase draft, and stop variant with AuditLog & floor protection', async () => {
            // Below floor price must be rejected without override
            await assert.rejects(
                service.executeManagerAction(
                    db,
                    { type: 'APPLY_SAFE_PRICE', variantId: deadXXL.id, newSellingPriceRupees: 700 },
                    admin
                ),
                /below the safe floor/i
            );

            // Safe price succeeds and logs AuditLog
            const resPrice = await service.executeManagerAction(
                db,
                { type: 'APPLY_SAFE_PRICE', variantId: deadXXL.id, newSellingPriceRupees: 1020, reason: '15% safe clearance' },
                admin
            );
            assert.equal(resPrice.success, true);
            const updatedVar = await db.productVariant.findUnique({ where: { id: deadXXL.id } });
            assert.equal(updatedVar.sellingPrice, 1020);
            assert.equal(updatedVar.isSynced, false);

            const draftRes = await service.executeManagerAction(
                db,
                { type: 'BUILD_PURCHASE_DRAFT', variantIds: [fastM.id] },
                admin
            );
            assert.equal(draftRes.success, true);
            assert.equal(draftRes.purchaseDraft.form.lines.length, 1);

            const stopRes = await service.executeManagerAction(
                db,
                { type: 'DEACTIVATE_VARIANT', variantId: deadXXL.id, reason: 'Dead XXL' },
                admin
            );
            assert.equal(stopRes.success, true);
            const deactivated = await db.productVariant.findUnique({ where: { id: deadXXL.id } });
            assert.equal(deactivated.isActive, false);

            const audits = await db.auditLog.findMany();
            assert.ok(audits.some((a) => a.action === 'AI_MANAGER_PRICE_UPDATE'));
            assert.ok(audits.some((a) => a.action === 'AI_MANAGER_PURCHASE_DRAFT'));
            assert.ok(audits.some((a) => a.action === 'AI_MANAGER_STOP_VARIANT'));
        });

        await t.test('devBridge routes manager:getReport securely via session auth', async () => {
            const auth = load('electron/session-auth.service');
            const { EventEmitter } = require('events');
            const { createDevBridgeHandler } = require('../electron/devBridge.cjs');
            const sessions = new auth.SessionAuthStore();
            sessions.bind('mgr-tok', insightsNoCost.id);
            const browser = createDevBridgeHandler({ prisma: db, sessions });

            const invoke = () =>
                new Promise((resolve, reject) => {
                    const req = new EventEmitter();
                    req.method = 'POST';
                    req.headers = { authorization: 'Bearer mgr-tok', host: 'localhost' };
                    req.socket = {};
                    const res = { statusCode: 0, setHeader() {}, end: (b) => resolve(JSON.parse(b)) };
                    browser(req, res)
                        .then(() => {})
                        .catch(reject);
                    req.emit('data', JSON.stringify({ channel: 'manager:getReport', args: {} }));
                    req.emit('end');
                });

            const res = await invoke();
            assert.equal(res.success, true);
            assert.equal(res.data.costAccessGranted, false);
        });
    } finally {
        await db.$disconnect();
        if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('zain-manager-')) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});
