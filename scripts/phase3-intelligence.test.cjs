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

function loadTs(relative, customRequire) {
    const modCache = new Map();
    const loadInner = (rel) => {
        if (modCache.has(rel)) return modCache.get(rel);
        const modObj = { exports: {} };
        modCache.set(rel, modObj.exports);
        const filePath = path.join(root, /\.(ts|tsx|js|cjs)$/.test(rel) ? rel : `${rel}.ts`);
        const code = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
            compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                target: ts.ScriptTarget.ES2020,
                esModuleInterop: true,
            },
        }).outputText;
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
            AbortSignal: global.AbortSignal,
            fetch: global.fetch,
            setTimeout,
            clearTimeout,
            require: (name) => {
                if (customRequire) {
                    const over = customRequire(name, rel);
                    if (over !== undefined) return over;
                }
                if (name === './logger' || name.endsWith('/logger')) {
                    return { logger: { info() {}, warn() {}, error() {} } };
                }
                if (name.startsWith('.')) {
                    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), name));
                    return loadInner(target);
                }
                return require(name);
            },
        });
        modCache.set(rel, modObj.exports);
        return modObj.exports;
    };
    return loadInner(relative);
}

const intel = loadTs('src/lib/retailIntelligence');
const managerEngine = loadTs('src/lib/managerEngine');
const managerAi = loadTs('electron/manager-ai.service');

test('src/lib/retailIntelligence.ts and zain-pos-api/src/lib/retailIntelligence.ts remain byte-for-byte identical', () => {
    const desktopSrc = fs.readFileSync(path.join(root, 'src/lib/retailIntelligence.ts'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(root, 'zain-pos-api/src/lib/retailIntelligence.ts'), 'utf8');
    assert.equal(desktopSrc, apiSrc);
});

test('Inventory intelligence computes ageing cohorts, size curves, preserves Color, gates declining SKUs, and enforces RBAC', () => {
    const today = '2026-12-03';
    const variants = [
        // Fast core Shirt M -> ALLOW_REORDER
        {
            id: 'v-fast-m', productId: 'p-shirt', productName: 'Raymond Oxford Shirt', categoryName: 'Shirts',
            sku: 'OX-M', barcode: '1001', size: 'M', color: 'White', sellingPricePaise: 99900, mrpPaise: 119900,
            resolvedCostPaise: 52000, costSource: 'FIFO_LOT', stock: 1, minStock: 5, isActive: true, isTracked: true,
            oldestLotCreatedAt: '2026-11-20T00:00:00Z',
        },
        // Out-of-stock sibling Shirt L -> creates size curve gap
        {
            id: 'v-fast-l', productId: 'p-shirt', productName: 'Raymond Oxford Shirt', categoryName: 'Shirts',
            sku: 'OX-L', barcode: '1002', size: 'L', color: 'White', sellingPricePaise: 99900, mrpPaise: 119900,
            resolvedCostPaise: 52000, costSource: 'FIFO_LOT', stock: 0, minStock: 5, isActive: true, isTracked: true,
            oldestLotCreatedAt: '2026-11-20T00:00:00Z',
        },
        // Trapped slow XXL sibling -> Color preserved
        {
            id: 'v-slow-xxl', productId: 'p-shirt', productName: 'Raymond Oxford Shirt', categoryName: 'Shirts',
            sku: 'OX-XXL', barcode: '1003', size: 'XXL', color: 'Color', sellingPricePaise: 99900, mrpPaise: 119900,
            resolvedCostPaise: 52000, costSource: 'FIFO_LOT', stock: 6, minStock: 2, isActive: true, isTracked: true,
            oldestLotCreatedAt: '2026-08-01T00:00:00Z',
        },
        // Declining item (prev28 = 8, net28 = 1, stock = 2 <= minStock = 5) -> DECLINING_SKIP
        {
            id: 'v-declining', productId: 'p-decl', productName: 'Low-Rise Skinny Jean', categoryName: 'Jeans',
            sku: 'LRS-32', barcode: '1004', size: '32', color: 'Color', sellingPricePaise: 119900, mrpPaise: 149900,
            resolvedCostPaise: 62000, costSource: 'LAST_PURCHASE', stock: 2, minStock: 5, isActive: true, isTracked: true,
            oldestLotCreatedAt: '2026-09-20T00:00:00Z',
        },
        // High-return item -> QUALITY_HOLD
        {
            id: 'v-returns', productId: 'p-ret', productName: 'Stretch Chinos', categoryName: 'Trousers',
            sku: 'CH-34', barcode: '1005', size: '34', color: 'Khaki', sellingPricePaise: 109900, mrpPaise: 129900,
            resolvedCostPaise: 55000, costSource: 'CATALOGUE', stock: 2, minStock: 4, isActive: true, isTracked: false,
            createdAt: '2026-10-15T00:00:00Z',
        },
    ];

    const stats = {
        'v-fast-m': { net28: 10, prev28: 8, net60: 18, returned60: 0, revenue60Paise: 1798200, lastSoldDay: '2026-12-01' },
        'v-fast-l': { net28: 8, prev28: 7, net60: 15, returned60: 0, revenue60Paise: 1498500, lastSoldDay: '2026-11-29' },
        'v-slow-xxl': { net28: 0, prev28: 0, net60: 0, returned60: 0, revenue60Paise: 0, lastSoldDay: null },
        'v-declining': { net28: 1, prev28: 8, net60: 9, returned60: 0, revenue60Paise: 1079100, lastSoldDay: '2026-11-22' },
        'v-returns': { net28: 2, prev28: 2, net60: 4, returned60: 2, revenue60Paise: 439600, lastSoldDay: '2026-11-28' },
    };

    const res = intel.analyzeInventoryIntelligence({
        todayIsoDate: today,
        costAccessGranted: true,
        variants,
        variantStats: stats,
    });

    assert.equal(res.gatingByVariantId['v-fast-m'].decision, 'ALLOW_REORDER');
    assert.equal(res.gatingByVariantId['v-declining'].decision, 'DECLINING_SKIP');
    assert.equal(res.gatingByVariantId['v-returns'].decision, 'QUALITY_HOLD');
    assert.equal(res.confidenceAudit.simplifiedColorSkus, 2); // 'Color' preserved explicitly!
    assert.equal(res.confidenceAudit.unspecifiedColorSkus, 0);
    assert.ok(res.ageingCohorts.find((c) => c.bucket === '90d_plus').totalUnits === 6);
    assert.equal(res.sizeCurveGaps.length, 1);
    assert.equal(res.sizeCurveGaps[0].outOfStockPopularSizes[0].size, 'L');
    assert.equal(res.decliningItems[0].variantId, 'v-declining');

    // Verify replenishment gating blocks v-declining inside buildStoreManagerReport too
    const rep = managerEngine.buildStoreManagerReport({
        now: new Date(`${today}T09:00:00+05:30`),
        sourceBasis: 'DESKTOP_FULL',
        sourceNote: 'Test',
        costAccessGranted: true,
        variants: variants.map((v) => ({
            ...v,
            mrp: v.mrpPaise / 100,
            sellingPrice: v.sellingPricePaise / 100,
            costPrice: v.resolvedCostPaise / 100,
            taxRate: 5,
            fifoRemainingUnits: v.costSource === 'FIFO_LOT' ? Math.max(1, v.stock) : 0,
            fifoRemainingCostPaise: v.costSource === 'FIFO_LOT' ? Math.max(1, v.stock) * v.resolvedCostPaise : null,
            lastPurchaseUnitCostPaise: v.costSource === 'LAST_PURCHASE' ? v.resolvedCostPaise : null,
        })),
        sales: [
            ...Array.from({ length: 10 }, (_, idx) => ({
                id: `sf-${idx}`, billNo: `B-F${idx}`, effectiveDate: '2026-11-25', createdAtIso: '2026-11-25T11:00:00Z',
                cashierName: 'Owner', customerPhone: null, subtotal: 999, discount: 0, discountPercent: 0, grandTotal: 999,
                paymentModes: [{ mode: 'UPI', amount: 999 }],
                items: [{ variantId: 'v-fast-m', productName: 'Raymond Oxford Shirt', quantity: 1, total: 999, sellingPrice: 999 }],
            })),
            // 8 sales in prev28 (d56..d28) vs 1 recent sale for v-declining
            ...Array.from({ length: 8 }, (_, idx) => ({
                id: `sp-${idx}`, billNo: `B-P${idx}`, effectiveDate: '2026-10-20', createdAtIso: '2026-10-20T11:00:00Z',
                cashierName: 'Owner', customerPhone: null, subtotal: 1199, discount: 0, discountPercent: 0, grandTotal: 1199,
                paymentModes: [{ mode: 'CASH', amount: 1199 }],
                items: [{ variantId: 'v-declining', productName: 'Low-Rise Skinny Jean', quantity: 1, total: 1199, sellingPrice: 1199 }],
            })),
            {
                id: 'sr-1', billNo: 'B-R1', effectiveDate: '2026-11-20', createdAtIso: '2026-11-20T11:00:00Z',
                cashierName: 'Owner', customerPhone: null, subtotal: 1199, discount: 0, discountPercent: 0, grandTotal: 1199,
                paymentModes: [{ mode: 'CASH', amount: 1199 }],
                items: [{ variantId: 'v-declining', productName: 'Low-Rise Skinny Jean', quantity: 1, total: 1199, sellingPrice: 1199 }],
            },
        ],
        refunds: [],
        exchangesReturned: [],
        unclassifiedExpenseCount: 0,
        unclassifiedExpensePaise: 0,
        unpaidSupplierCount: 0,
        unpaidSupplierDuePaise: 0,
        openPastRegisters: [],
        registerVarianceIssues: [],
        activeCreditNotesCount: 0,
        activeCreditNotesPaise: 0,
        unresolvedExchangeBills: 0,
        inboundInquiryTexts: [],
    });
    assert.ok(rep.restockPlan.some((r) => r.variantId === 'v-fast-m'));
    assert.equal(rep.restockPlan.some((r) => r.variantId === 'v-declining'), false);

    // Staff redaction removes all cost figures in inventoryIntelligence
    const staffIntel = intel.analyzeInventoryIntelligence({
        todayIsoDate: today,
        costAccessGranted: false,
        variants: variants.map((v) => ({ ...v, resolvedCostPaise: null, costSource: 'UNKNOWN' })),
        variantStats: stats,
    });
    assert.equal(staffIntel.totalCostValuePaise, null);
    for (const c of staffIntel.ageingCohorts) assert.equal(c.costValuePaise, null);
    for (const cat of staffIntel.categories) assert.equal(cat.stockCostPaise, null);
});

test('3-scenario financial engine refuses missing cost and computes exact GST + freight + scenario outcomes', () => {
    const missing = intel.evaluatePurchaseFinancials({
        quantity: 30,
        unitCostPaise: null,
        proposedSellingPricePaise: 89900,
    });
    assert.equal(missing.costKnown, false);
    assert.equal(missing.scenarios.length, 0);
    assert.equal(missing.grossMarginPercent, null);
    assert.match(missing.missingInformation[0], /Unit purchase cost is unknown/i);

    const calc = intel.evaluatePurchaseFinancials({
        quantity: 40,
        unitCostPaise: 42000, // Rs 420 base
        inputGstPercent: 5,
        gstMode: 'EXCLUSIVE',
        gstCreditEligible: false,
        freightTotalPaise: 80000, // Rs 800 total -> Rs 20/pc
        proposedSellingPricePaise: 89900,
        mrpPaise: 99900,
        expectedDailySalesRate: 0.8,
        leadTimeDays: 6,
    });
    assert.equal(calc.costKnown, true);
    assert.equal(calc.cashLandedCostPerPiecePaise, 46100); // 420 + 21 GST + 20 freight = Rs 461
    assert.equal(calc.totalInvestmentPaise, 40 * 46100);
    assert.equal(calc.scenarios.length, 3);
    for (const sc of calc.scenarios) {
        assert.equal(sc.fullPriceUnits + sc.clearanceUnits + sc.unsoldUnits, 40);
    }
    assert.ok(calc.scenarios[0].grossProfitPaise > calc.scenarios[1].grossProfitPaise);
    assert.ok(calc.scenarios[1].grossProfitPaise > calc.scenarios[2].grossProfitPaise);

    // Apparel GST > ₹1,000 threshold warning
    const gstWarn = intel.evaluatePurchaseFinancials({
        quantity: 10,
        unitCostPaise: 60000,
        proposedSellingPricePaise: 129900,
        outputGstPercent: 5,
    });
    assert.match(gstWarn.gstThresholdWarning, /exceeds ₹1,000/i);
});

test('Quotation parser and Purchase Decision Evaluator distinguish BUY, BUY_SMALL_QUANTITY, NEGOTIATE, REJECT, and INVESTIGATE_FURTHER', () => {
    const parsed = intel.parseSupplierQuoteText(
        'Supplier: Tiruppur Knitwear\nSweatshirts 50 pcs @ ₹450, GST 5%, freight 1000, MRP 999, sell 899, MOQ 30, 30 days credit, delivery 6 days, 280 GSM fleece, M L XL XXL, Color'
    );
    assert.equal(parsed.supplierName, 'Tiruppur Knitwear');
    assert.equal(parsed.quantity, 50);
    assert.equal(parsed.unitCostRupees, 450);
    assert.equal(parsed.gstPercent, 5);
    assert.equal(parsed.freightRupees, 1000);
    assert.equal(parsed.moq, 30);
    assert.equal(parsed.deliveryDays, 6);
    assert.equal(parsed.gsm, 280);
    assert.ok(parsed.sizes.includes('XL'));
    assert.equal(parsed.usesSimplifiedColorAssortment, true);

    const storeVariants = [
        { id: 's1', productId: 'ps1', productName: 'Cotton Formal Shirt', categoryName: 'Shirts', sku: 'S-M', barcode: '11', size: 'M', color: 'White', sellingPricePaise: 95000, mrpPaise: 109900, resolvedCostPaise: 46000, costSource: 'LAST_PURCHASE', stock: 2, minStock: 4, isActive: true },
        { id: 's2', productId: 'ps1', productName: 'Cotton Formal Shirt', categoryName: 'Shirts', sku: 'S-L', barcode: '12', size: 'L', color: 'White', sellingPricePaise: 95000, mrpPaise: 109900, resolvedCostPaise: 46000, costSource: 'LAST_PURCHASE', stock: 3, minStock: 4, isActive: true },
        { id: 's3', productId: 'ps1', productName: 'Cotton Formal Shirt', categoryName: 'Shirts', sku: 'S-XL', barcode: '13', size: 'XL', color: 'Color', sellingPricePaise: 95000, mrpPaise: 109900, resolvedCostPaise: 46000, costSource: 'LAST_PURCHASE', stock: 2, minStock: 4, isActive: true },
    ];
    const storeStats = {
        s1: { net28: 12, prev28: 10, net60: 22, returned60: 0, revenue60Paise: 2090000, lastSoldDay: '2026-12-01' },
        s2: { net28: 16, prev28: 12, net60: 30, returned60: 0, revenue60Paise: 2850000, lastSoldDay: '2026-12-02' },
        s3: { net28: 8, prev28: 8, net60: 16, returned60: 0, revenue60Paise: 1520000, lastSoldDay: '2026-12-01' },
    };
    const pastLines = [
        { productName: 'Cotton Formal Shirt', categoryName: 'Shirts', supplierName: 'Calicut Mills', invoiceDate: '2026-11-10', quantity: 30, unitCostPaise: 44000, landedUnitCostPaise: 46000, sellingPricePaise: 95000 },
    ];

    // 1. BUY: proven Shirts at good cost (₹430 <= past ₹460) and strong velocity
    const buy = intel.evaluatePurchaseDecision({
        todayIsoDate: '2026-12-03',
        productName: 'Cotton Formal Shirt',
        categoryName: 'Shirts',
        proposedQty: 36,
        unitCostPaise: 43000,
        inputGstPercent: 5,
        proposedSellingPricePaise: 95000,
        variants: storeVariants,
        variantStats: storeStats,
        pastPurchaseLines: pastLines,
        costAccessGranted: true,
    });
    assert.equal(buy.verdict, 'BUY');
    assert.equal(buy.recommendedQuantity, 36);
    assert.equal(buy.recommendedSizeDistribution.reduce((s, r) => s + r.recommendedQty, 0), 36);
    assert.equal(buy.recommendedSizeDistribution[0].basis, 'ACTUAL_STORE_DATA');
    // L (30/68) gets higher share than XL (16/68)
    const lQty = buy.recommendedSizeDistribution.find((x) => x.size === 'L').recommendedQty;
    const xlQty = buy.recommendedSizeDistribution.find((x) => x.size === 'XL').recommendedQty;
    assert.ok(lQty > xlQty);

    // 2. NEGOTIATE: quoted ₹550 (+20%+ above ₹460 median)
    const negotiate = intel.evaluatePurchaseDecision({
        todayIsoDate: '2026-12-03',
        productName: 'Cotton Formal Shirt',
        categoryName: 'Shirts',
        proposedQty: 30,
        unitCostPaise: 55000,
        inputGstPercent: 5,
        proposedSellingPricePaise: 95000,
        variants: storeVariants,
        variantStats: storeStats,
        pastPurchaseLines: pastLines,
        costAccessGranted: true,
    });
    assert.equal(negotiate.verdict, 'NEGOTIATE');
    assert.ok(negotiate.negotiationTargets.length >= 1);

    // 3. BUY_SMALL_QUANTITY: never-stocked Fleece Sweatshirts quoted at 50 pcs
    const trial = intel.evaluatePurchaseDecision({
        todayIsoDate: '2026-12-03',
        productName: 'Heavy Fleece Sweatshirts',
        categoryName: 'Sweatshirts',
        quotationText: 'Sweatshirts 50 pcs @ ₹450, sell 899, M L XL XXL, Color',
        variants: storeVariants,
        variantStats: storeStats,
        costAccessGranted: true,
    });
    assert.equal(trial.verdict, 'BUY_SMALL_QUANTITY');
    assert.ok(trial.recommendedQuantity > 0 && trial.recommendedQuantity < 50);
    assert.equal(trial.colourGuidance.preservesSimplifiedColor, true);

    // 4. REJECT: severe downside/negative margin or poor seasonal suitability
    const reject = intel.evaluatePurchaseDecision({
        todayIsoDate: '2026-12-03',
        productName: 'Wool Sweater',
        categoryName: 'Winterwear',
        proposedQty: 30,
        unitCostPaise: 85000,
        inputGstPercent: 12,
        proposedSellingPricePaise: 99900,
        seasonalHint: { suitability: 'POOR', windowLabel: 'April Summer Peak', summary: 'Humid 35C weather makes thick sweaters unsuitable.' },
        variants: [],
        variantStats: {},
        costAccessGranted: true,
    });
    assert.equal(reject.verdict, 'REJECT');
    assert.equal(reject.recommendedQuantity, 0);

    // 5. INVESTIGATE_FURTHER: missing cost/price
    const inv = intel.evaluatePurchaseDecision({
        todayIsoDate: '2026-12-03',
        productName: 'Hoodies',
        variants: [],
        variantStats: {},
        costAccessGranted: true,
    });
    assert.equal(inv.verdict, 'INVESTIGATE_FURTHER');
    assert.equal(inv.confidence, 'LOW');
});

test('Budget allocator protects safety reserve, skips declining/unknown-cost SKUs, and enforces category concentration cap', () => {
    const noBudget = intel.allocateBuyingBudget({
        confirmedBudgetPaise: 0,
        restockCandidates: [],
        costAccessGranted: true,
    });
    assert.equal(noBudget.hasValidBudget, false);

    const alloc = intel.allocateBuyingBudget({
        confirmedBudgetPaise: 5_000_000, // ₹50,000
        reserveBufferPercent: 15, // ₹7,500 reserve -> ₹42,500 investable -> ₹19,125/cat cap (45%)
        maxSingleCategorySharePercent: 45,
        restockCandidates: [
            { variantId: 'r1', productId: 'p1', name: 'White Oxford Shirt', category: 'Shirts', size: 'L', color: 'White', currentStock: 0, suggestedQty: 60, netUnits28: 25, daysCover: 0, urgency: 'CRITICAL', unitCostPaise: 50000, costConfidence: 'VERIFIED', sellingPricePaise: 99900, lastSupplier: 'Calicut Mills' },
            { variantId: 'r2', productId: 'p2', name: 'Slim Denim', category: 'Jeans', size: '32', color: 'Color', currentStock: 2, suggestedQty: 20, netUnits28: 12, daysCover: 4, urgency: 'SOON', unitCostPaise: 70000, costConfidence: 'VERIFIED', sellingPricePaise: 139900, lastSupplier: 'Tiruppur' },
            { variantId: 'r3', productId: 'p3', name: 'Legacy Tee', category: 'T-Shirts', size: 'M', color: 'Black', currentStock: 1, suggestedQty: 15, netUnits28: 8, daysCover: 3, urgency: 'CRITICAL', unitCostPaise: null, costConfidence: 'UNKNOWN', sellingPricePaise: 49900, lastSupplier: null },
            { variantId: 'r4', productId: 'p4', name: 'Declining Pant', category: 'Trousers', size: '34', color: 'Khaki', currentStock: 2, suggestedQty: 10, netUnits28: 1, daysCover: 5, urgency: 'WATCH', unitCostPaise: 60000, costConfidence: 'ESTIMATED', sellingPricePaise: 119900, lastSupplier: null },
        ],
        inventoryIntelligence: {
            generatedForDate: '2026-12-03',
            totalActiveSkus: 4, totalActiveUnits: 5, totalRetailValuePaise: 500000, totalCostValuePaise: 250000,
            ageingCohorts: [], categories: [], sizeCurveGaps: [], decliningItems: [],
            gatingByVariantId: {
                r4: { variantId: 'r4', decision: 'DECLINING_SKIP', reason: 'Dropped 80%', trendPercent: -80, costConfidence: 'ESTIMATED', daysSinceLastSale: 10, ageDays: 40 },
            },
            confidenceAudit: { verifiedCostSkus: 2, reconstructedCostSkus: 0, estimatedCostSkus: 1, unknownCostSkus: 1, auditedTrackingSkus: 4, legacyTrackingSkus: 0, simplifiedColorSkus: 1, specificColorSkus: 3, unspecifiedColorSkus: 0 },
        },
        costAccessGranted: true,
    });

    assert.equal(alloc.hasValidBudget, true);
    assert.equal(alloc.reserveBufferPaise, 750000);
    assert.equal(
        alloc.allocatedTotalPaise + alloc.reserveBufferPaise + alloc.remainingUnallocatedPaise,
        5_000_000
    );
    const shirtAlloc = alloc.allocations.find((a) => a.category === 'Shirts');
    assert.ok(shirtAlloc && shirtAlloc.allocatedPaise <= 1912500);
    assert.ok(alloc.allocations.some((a) => a.category === 'Jeans'));
    assert.equal(alloc.allocations.some((a) => a.id === 'r3' || a.id === 'r4'), false);
    assert.ok(alloc.warnings.some((w) => /unknown/i.test(w)));
});

test('Desktop service, offline AI chat, and Cloud service run Phase 3 evaluators and preserve RBAC end-to-end', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-p3-'));
    const { PrismaClient } = require(path.join(root, 'prisma/generated/client'));
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + path.join(dir, 'p3.db').replaceAll('\\', '/') } } });
    try {
        const sql = execFileSync(
            process.execPath,
            [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', path.join(root, 'prisma/generated/client/schema.prisma'), '--script'],
            { encoding: 'utf8', cwd: root }
        );
        for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) await db.$executeRawUnsafe(stmt);

        const admin = await db.user.create({
            data: { username: 'p3-owner', password: 'pw', name: 'Owner', role: 'ADMIN', isActive: true, permViewCostPrice: true, permViewInsights: true },
        });
        const staff = await db.user.create({
            data: { username: 'p3-staff', password: 'pw', name: 'Staff', role: 'CASHIER', isActive: true, permViewCostPrice: false, permViewInsights: true },
        });
        const cat = await db.category.create({ data: { name: 'Shirts' } });
        const prod = await db.product.create({ data: { name: 'Linen Classic', categoryId: cat.id, taxRate: 5, isActive: true } });
        const vL = await db.productVariant.create({
            data: { productId: prod.id, sku: 'LIN-L', barcode: '3001', size: 'L', color: 'Color', mrp: 1299, sellingPrice: 1099, costPrice: 520, stock: 1, minStock: 5, isActive: true },
        });
        await db.sale.create({
            data: {
                billNo: 'P3-1', userId: admin.id, subtotal: 1099, discount: 0, taxAmount: 0, cgst: 0, sgst: 0,
                grandTotal: 4396, paidAmount: 4396, changeAmount: 0, createdAt: new Date(Date.now() - 3 * 86_400_000),
                items: { create: { variantId: vL.id, productName: 'Linen Classic', quantity: 4, mrp: 1299, sellingPrice: 1099, taxRate: 5, taxAmount: 0, total: 4396 } },
                payments: { create: { paymentMode: 'UPI', amount: 4396 } },
            },
        });

        const managerSvc = loadTs('electron/manager.service');
        const desktopReport = await managerSvc.getStoreManagerReport(db, admin);
        assert.ok(desktopReport.inventoryIntelligence);
        assert.equal(desktopReport.inventoryIntelligence.confidenceAudit.simplifiedColorSkus, 1);

        const desktopDecision = await managerSvc.evaluateDesktopPurchaseDecision(db, admin, {
            productName: 'Linen Classic',
            categoryName: 'Shirts',
            proposedQty: 20,
            unitCostPaise: 50000,
            proposedSellingPricePaise: 109900,
        });
        assert.ok(['BUY', 'BUY_SMALL_QUANTITY'].includes(desktopDecision.verdict));

        const budgetRes = await managerSvc.allocateDesktopBuyingBudget(db, admin, { confirmedBudgetPaise: 2_500_000 });
        assert.equal(budgetRes.hasValidBudget, true);
        assert.ok(budgetRes.allocations.some((a) => a.id === vL.id));

        const staffBudget = await managerSvc.allocateDesktopBuyingBudget(db, staff, { confirmedBudgetPaise: 2_500_000 });
        assert.equal(staffBudget.hasValidBudget, false);

        // Offline AI question routing for purchase quote and budget
        const chatQuote = managerAi.answerOfflineManagerQuestion(
            desktopReport,
            'Should I buy sweatshirts 40 pcs @ ₹450 selling ₹899 M L XL?'
        );
        assert.match(chatQuote.text, /Purchase Recommendation/i);
        const chatBudget = managerAi.answerOfflineManagerQuestion(desktopReport, 'Split ₹25,000 budget across restocks');
        assert.match(chatBudget.text, /Buying Budget Plan/i);

        // Cloud service integration & RBAC redaction
        const cloudMgr = require(path.join(root, 'zain-pos-api', 'dist', 'services', 'managerCloud.js'));
        const redacted = cloudMgr.redactReportForUser(desktopReport, staff);
        assert.equal(redacted.inventoryIntelligence.totalCostValuePaise, null);

        const mockCloudPrisma = {
            setting: { findUnique: async () => null },
            product: {
                findMany: async () => [
                    {
                        id: prod.id, name: 'Linen Classic', category: { name: 'Shirts' }, taxRate: 5,
                        variants: [{ id: vL.id, productId: prod.id, sku: 'LIN-L', barcode: '3001', size: 'L', color: 'Color', mrp: 1299, sellingPrice: 1099, costPrice: 520, lastPurchaseUnitCost: 510, lastSupplierName: 'Calicut Mills', stock: 1, minStock: 5, isActive: true, createdAt: new Date() }],
                    },
                ],
            },
            sale: {
                findMany: async () => [
                    { billNo: 'C-1', createdAt: new Date(Date.now() - 2 * 86_400_000), grandTotal: 4396, subtotal: 4396, discount: 0, discountPercent: 0, payments: [], items: [{ variantId: vL.id, productName: 'Linen Classic', quantity: 4, total: 4396 }] },
                ],
            },
            refund: { findMany: async () => [] },
            cashRegister: { findMany: async () => [] },
            whatsAppMessage: { findMany: async () => [] },
            productVariantGarmentProfile: { findMany: async () => [] },
            purchaseLineSummary: { findMany: async () => [] },
            storeManagerSnapshot: { findUnique: async () => null },
            managerDirective: { findMany: async () => [] },
        };

        const cloudIntel = await cloudMgr.getCloudInventoryIntelligence(mockCloudPrisma, admin);
        assert.equal(cloudIntel.confidenceAudit.simplifiedColorSkus, 1);
        const cloudDecision = await cloudMgr.evaluateCloudPurchaseDecision(mockCloudPrisma, admin, {
            productName: 'Linen Classic', categoryName: 'Shirts', proposedQty: 20, unitCostPaise: 50000, proposedSellingPricePaise: 109900,
        });
        assert.equal(cloudDecision.financials.costKnown, true);
        const cloudStaffDecision = await cloudMgr.evaluateCloudPurchaseDecision(mockCloudPrisma, staff, {
            productName: 'Linen Classic', categoryName: 'Shirts', proposedQty: 20, unitCostPaise: 50000, proposedSellingPricePaise: 109900,
        });
        assert.equal(cloudStaffDecision.verdict, 'INVESTIGATE_FURTHER');
        assert.equal(cloudStaffDecision.financials.costKnown, false);
    } finally {
        await db.$disconnect();
        if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('zain-p3-')) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});
