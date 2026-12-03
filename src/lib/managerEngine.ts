import { indiaDay, shiftDay } from './salesOutlook';
import { calculateSafeDiscount, resolveEffectiveCostPaise } from './managerDiscount';
import { buildDeterministicProactiveIdeas } from './managerIdeas';
import {
    analyzeInventoryIntelligence,
    type VariantIntelligenceInput,
    type VariantWindowStats,
} from './retailIntelligence';
import type {
    CostSource,
    ManagerConfig,
    ManagerPriorityAction,
    PeakTimingSummary,
    ProactiveIdea,
    ProactiveIdeaStatus,
    ReportBasis,
    RestockRecommendation,
    SafeDiscountPlan,
    SlowIssueType,
    SlowOrStopItem,
    SlowRecommendationType,
    StockTrustLevel,
    StoreLeakOrChange,
    StoreManagerReport,
} from '../types/manager';
import { DEFAULT_MANAGER_CONFIG } from '../types/manager';

export interface ManagerVariantInput {
    id: string;
    productId: string;
    productName: string;
    categoryName: string;
    sku: string;
    barcode: string;
    size: string | null;
    color: string | null;
    brand?: string | null;
    fabric?: string | null;
    mrp: number;
    sellingPrice: number;
    costPrice: number;
    stock: number;
    minStock: number;
    taxRate: number;
    isActive: boolean;
    isPrepared?: boolean;
    isTracked?: boolean;
    activatedAt?: string | null;
    createdAt?: string | null;
    fifoRemainingUnits?: number;
    fifoRemainingCostPaise?: number | null;
    oldestLotCreatedAt?: string | null;
    lastPurchaseUnitCostPaise?: number | null;
    lastSupplier?: string | null;
}

export interface ManagerSaleInput {
    id: string;
    billNo: string;
    effectiveDate: string; // YYYY-MM-DD (IST)
    createdAtIso: string;
    cashierName: string;
    customerPhone: string | null;
    subtotal: number;
    discount: number;
    discountPercent: number;
    grandTotal: number;
    paymentModes: Array<{ mode: string; amount: number }>;
    items: Array<{
        variantId: string;
        productName: string;
        quantity: number;
        total: number;
        sellingPrice: number;
    }>;
}

export interface ManagerReturnInput {
    date: string; // YYYY-MM-DD
    items: Array<{ variantId: string; quantity: number }>;
}

export interface ManagerRegisterInput {
    id: string;
    date: string;
    status: string;
    difference: number | null;
}

export interface ManagerEngineInput {
    now: Date;
    sourceBasis: ReportBasis;
    sourceNote: string;
    costAccessGranted: boolean;
    config?: Partial<ManagerConfig>;
    variants: ManagerVariantInput[];
    sales: ManagerSaleInput[]; // Completed, non-demo, non-historical sales within lookback (~120d)
    refunds: ManagerReturnInput[];
    exchangesReturned: ManagerReturnInput[];
    unclassifiedExpenseCount: number;
    unclassifiedExpensePaise: number;
    unpaidSupplierCount: number;
    unpaidSupplierDuePaise: number;
    openPastRegisters: ManagerRegisterInput[];
    registerVarianceIssues: ManagerRegisterInput[];
    activeCreditNotesCount: number;
    activeCreditNotesPaise: number;
    unresolvedExchangeBills: number;
    inboundInquiryTexts: string[];
    ideaStatuses?: Record<string, ProactiveIdeaStatus>;
    customIdeas?: ProactiveIdea[];
    geminiConfigured?: boolean;
    lastIdeaRefreshAt?: string | null;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const paise = (rupees: number) => (Number.isFinite(rupees) ? Math.round(rupees * 100) : 0);
const daysBetween = (earlierDay: string, laterDay: string): number => {
    const a = Date.parse(`${earlierDay}T00:00:00Z`);
    const b = Date.parse(`${laterDay}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return Math.max(0, Math.round((b - a) / 86_400_000));
};
const isDemoName = (name?: string | null) => /^\s*(?:\[)?DEMO(?:\b|[-_])/i.test(name || '');

export function buildStoreManagerReport(input: ManagerEngineInput): StoreManagerReport {
    const config: ManagerConfig = { ...DEFAULT_MANAGER_CONFIG, ...(input.config || {}) };
    const today = indiaDay(input.now);
    const throughDate = shiftDay(today, -1);
    const d28 = shiftDay(today, -28);
    const d56 = shiftDay(today, -56);
    const d60 = shiftDay(today, -60);

    // 1. Aggregate sales, returns, hours, weekdays, discounts, payment modes
    const sold28 = new Map<string, number>();
    const prev28Sold = new Map<string, number>();
    const sold60 = new Map<string, number>();
    const revenue60 = new Map<string, number>();
    const returned60 = new Map<string, number>();
    const lastSaleDayByVariant = new Map<string, string>();
    const soldTodayOrRecent = new Map<string, number>();

    let recentSales28Paise = 0;
    let prevSales28Paise = 0;
    let totalBills60 = 0;
    let totalRevenue60Paise = 0;
    let repeatBills60 = 0;
    let identifiedCustomerBills60 = 0;
    const customerSeen = new Set<string>();

    let paymentTotalPaise = 0;
    let upiPaise = 0;
    let cashPaise = 0;

    const hourStats = new Map<number, { bills: number; revenuePaise: number }>();
    const weekdayStats = new Map<number, { bills: number; revenuePaise: number }>();
    const highDiscountBills: Array<{ billNo: string; date: string; cashier: string; pct: number; amountPaise: number }> = [];

    const sortedSales = [...input.sales].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
    for (const s of sortedSales) {
        if (isDemoName(s.billNo)) continue;
        const revPaise = paise(s.grandTotal);
        if (s.effectiveDate >= d28 && s.effectiveDate < today) {
            recentSales28Paise += revPaise;
        } else if (s.effectiveDate >= d56 && s.effectiveDate < d28) {
            prevSales28Paise += revPaise;
        }

        if (s.effectiveDate >= d60 && s.effectiveDate <= today) {
            totalBills60++;
            totalRevenue60Paise += revPaise;

            if (s.customerPhone) {
                identifiedCustomerBills60++;
                if (customerSeen.has(s.customerPhone)) repeatBills60++;
                else customerSeen.add(s.customerPhone);
            }

            for (const pm of s.paymentModes) {
                const amt = Math.max(0, paise(pm.amount));
                paymentTotalPaise += amt;
                const mode = String(pm.mode || '').toUpperCase();
                if (mode === 'UPI') upiPaise += amt;
                else if (mode === 'CASH') cashPaise += amt;
            }

            // Hour & weekday in Asia/Kolkata
            const dt = new Date(s.createdAtIso);
            if (Number.isFinite(dt.getTime())) {
                const istMs = dt.getTime() + 5.5 * 3600 * 1000;
                const istDate = new Date(istMs);
                const hour = istDate.getUTCHours();
                const wday = istDate.getUTCDay();
                const hs = hourStats.get(hour) || { bills: 0, revenuePaise: 0 };
                hs.bills++;
                hs.revenuePaise += revPaise;
                hourStats.set(hour, hs);

                const ws = weekdayStats.get(wday) || { bills: 0, revenuePaise: 0 };
                ws.bills++;
                ws.revenuePaise += revPaise;
                weekdayStats.set(wday, ws);
            }

            const discPaise = paise(s.discount);
            const subPaise = Math.max(1, paise(s.subtotal || s.grandTotal + s.discount));
            const effectiveDiscPct = Math.max(s.discountPercent || 0, (discPaise / subPaise) * 100);
            if (effectiveDiscPct >= config.highBillDiscountPercent && discPaise >= 5000) {
                highDiscountBills.push({
                    billNo: s.billNo,
                    date: s.effectiveDate,
                    cashier: s.cashierName || 'Staff',
                    pct: Math.round(effectiveDiscPct * 10) / 10,
                    amountPaise: discPaise,
                });
            }
        }

        for (const item of s.items) {
            const prevDay = lastSaleDayByVariant.get(item.variantId);
            if (!prevDay || s.effectiveDate > prevDay) {
                lastSaleDayByVariant.set(item.variantId, s.effectiveDate);
            }
            if (s.effectiveDate >= d28 && s.effectiveDate < today) {
                sold28.set(item.variantId, (sold28.get(item.variantId) || 0) + item.quantity);
            } else if (s.effectiveDate >= d56 && s.effectiveDate < d28) {
                prev28Sold.set(item.variantId, (prev28Sold.get(item.variantId) || 0) + item.quantity);
            }
            if (s.effectiveDate >= d60 && s.effectiveDate <= today) {
                sold60.set(item.variantId, (sold60.get(item.variantId) || 0) + item.quantity);
                revenue60.set(item.variantId, (revenue60.get(item.variantId) || 0) + paise(item.total));
            }
            soldTodayOrRecent.set(item.variantId, (soldTodayOrRecent.get(item.variantId) || 0) + item.quantity);
        }
    }

    for (const r of [...input.refunds, ...input.exchangesReturned]) {
        for (const item of r.items) {
            if (r.date >= d28 && r.date < today) {
                sold28.set(item.variantId, (sold28.get(item.variantId) || 0) - item.quantity);
            } else if (r.date >= d56 && r.date < d28) {
                prev28Sold.set(item.variantId, (prev28Sold.get(item.variantId) || 0) - item.quantity);
            }
            if (r.date >= d60 && r.date <= today) {
                sold60.set(item.variantId, (sold60.get(item.variantId) || 0) - item.quantity);
                returned60.set(item.variantId, (returned60.get(item.variantId) || 0) + item.quantity);
            }
        }
    }

    // 2. Group active non-demo variants by product to detect broken size curves
    const activeVariants = input.variants.filter(
        (v) => v.isActive && !v.isPrepared && !isDemoName(v.productName) && !isDemoName(v.categoryName)
    );
    const variantsByProduct = new Map<string, ManagerVariantInput[]>();
    for (const v of activeVariants) {
        const list = variantsByProduct.get(v.productId) || [];
        list.push(v);
        variantsByProduct.set(v.productId, list);
    }

    const restockPlan: RestockRecommendation[] = [];
    const stopAndClearance: SlowOrStopItem[] = [];
    const safeDiscounts: SafeDiscountPlan[] = [];
    const belowCostItems: Array<{ name: string; barcode: string; sellingPaise: number; costPaise: number }> = [];

    let auditedVariants = 0;
    let legacyVariants = 0;
    let unknownCostVariants = 0;

    const targetCoverDays = Math.max(7, (config.leadTimeDays || 7) + (config.bufferDays || 21));

    const intelVariants: VariantIntelligenceInput[] = [];
    const intelStats: Record<string, VariantWindowStats> = {};
    const resolvedByVariant = new Map<string, { costPaise: number | null; source: CostSource }>();

    for (const v of activeVariants) {
        const fifoUnitCostPaise =
            v.fifoRemainingUnits && v.fifoRemainingUnits > 0 && v.fifoRemainingCostPaise != null
                ? Math.round(v.fifoRemainingCostPaise / v.fifoRemainingUnits)
                : null;
        const resolvedCost = resolveEffectiveCostPaise({
            fifoAvgCostPaise: fifoUnitCostPaise,
            lastPurchaseUnitCostPaise: v.lastPurchaseUnitCostPaise,
            catalogueCostRupees: v.costPrice,
        });
        resolvedByVariant.set(v.id, resolvedCost);

        intelVariants.push({
            id: v.id,
            productId: v.productId,
            productName: v.productName,
            categoryName: v.categoryName,
            sku: v.sku,
            barcode: v.barcode,
            size: v.size,
            color: v.color,
            brand: v.brand ?? null,
            fabric: v.fabric ?? null,
            sellingPricePaise: paise(v.sellingPrice),
            mrpPaise: Math.max(paise(v.sellingPrice), paise(v.mrp)),
            resolvedCostPaise: input.costAccessGranted ? resolvedCost.costPaise : null,
            costSource: input.costAccessGranted ? resolvedCost.source : 'UNKNOWN',
            stock: v.stock,
            minStock: v.minStock,
            isActive: v.isActive,
            isPrepared: v.isPrepared,
            isTracked: v.isTracked,
            activatedAt: v.activatedAt ?? null,
            createdAt: v.createdAt ?? null,
            oldestLotCreatedAt: v.oldestLotCreatedAt ?? null,
        });
        intelStats[v.id] = {
            net28: sold28.get(v.id) || 0,
            prev28: prev28Sold.get(v.id) || 0,
            net60: sold60.get(v.id) || 0,
            returned60: returned60.get(v.id) || 0,
            revenue60Paise: revenue60.get(v.id) || 0,
            lastSoldDay: lastSaleDayByVariant.get(v.id) || null,
        };
    }

    const inventoryIntelligence = analyzeInventoryIntelligence({
        todayIsoDate: today,
        costAccessGranted: input.costAccessGranted,
        deadStockDays: config.deadStockDays,
        slowStockDays: config.slowStockDays,
        variants: intelVariants,
        variantStats: intelStats,
    });

    for (const v of activeVariants) {
        const trust: StockTrustLevel = v.isTracked
            ? v.activatedAt && indiaDay(new Date(v.activatedAt)) <= d28
                ? 'AUDITED'
                : 'OBSERVING'
            : 'LEGACY';
        if (trust === 'LEGACY') legacyVariants++;
        else auditedVariants++;

        const resolvedCost = resolvedByVariant.get(v.id)!;
        if (resolvedCost.costPaise === null) unknownCostVariants++;

        const effectiveCostForReport: number | null = input.costAccessGranted ? resolvedCost.costPaise : null;
        const effectiveCostSource: CostSource = input.costAccessGranted ? resolvedCost.source : 'UNKNOWN';

        const net28 = sold28.get(v.id) || 0;
        const net60 = sold60.get(v.id) || 0;
        const ret60 = returned60.get(v.id) || 0;
        const gross60 = net60 + ret60;
        const returnRate = gross60 >= 3 ? Math.round((ret60 / gross60) * 1000) / 10 : null;

        const sellingPaise = paise(v.sellingPrice);
        const mrpPaise = Math.max(sellingPaise, paise(v.mrp));
        const dailyRate = net28 > 0 ? net28 / 28 : net60 > 2 ? net60 / 60 : 0;
        const daysCover = dailyRate > 0 && v.stock >= 0 ? Math.floor(v.stock / dailyRate) : null;

        // Check below-cost / margin leak
        if (input.costAccessGranted && resolvedCost.costPaise && sellingPaise > 0) {
            if (sellingPaise < resolvedCost.costPaise) {
                belowCostItems.push({
                    name: v.size ? `${v.productName} (${v.size})` : v.productName,
                    barcode: v.barcode,
                    sellingPaise,
                    costPaise: resolvedCost.costPaise,
                });
            }
        }

        // Restock check gated by Phase 3 replenishment intelligence (never auto-reorder declining, stagnant, or defective items)
        const triggerDays = Math.max(10, (config.leadTimeDays || 7) + 10);
        const targetUnits = Math.ceil(dailyRate * targetCoverDays);
        const rawRestockQty = dailyRate > 0 ? Math.max(0, targetUnits - Math.max(0, v.stock)) : 0;
        const gate = inventoryIntelligence.gatingByVariantId[v.id];
        const gateAllowed = !gate || gate.decision === 'ALLOW_REORDER';
        if (
            gateAllowed &&
            v.stock >= 0 &&
            (net28 >= 2 || net60 >= 4) &&
            ((daysCover !== null && daysCover <= triggerDays && rawRestockQty > 0) ||
                (v.stock <= Math.max(1, v.minStock) && net28 >= 2))
        ) {
            const qty = Math.max(1, rawRestockQty || Math.max(2, v.minStock * 2 - v.stock));
            const urgency: RestockRecommendation['urgency'] =
                v.stock === 0 || (daysCover !== null && daysCover <= Math.max(3, config.leadTimeDays))
                    ? 'CRITICAL'
                    : daysCover !== null && daysCover <= triggerDays
                    ? 'SOON'
                    : 'WATCH';
            restockPlan.push({
                variantId: v.id,
                productId: v.productId,
                name: v.productName,
                category: v.categoryName,
                size: v.size,
                color: v.color,
                barcode: v.barcode,
                sku: v.sku,
                currentStock: v.stock,
                minStock: v.minStock,
                netUnits28: net28,
                netUnits60: net60,
                daysCover,
                suggestedQty: qty,
                sellingPricePaise: sellingPaise,
                unitCostPaise: effectiveCostForReport,
                costSource: effectiveCostSource,
                estimatedBudgetPaise:
                    effectiveCostForReport !== null ? effectiveCostForReport * qty : null,
                lastSupplier: v.lastSupplier || null,
                stockTrust: trust,
                urgency,
                reason:
                    v.stock === 0
                        ? `Out of stock (${net28} sold in 28d). Reorder ${qty} pcs to cover ${targetCoverDays} days.`
                        : `Only ${daysCover ?? 0} days of cover left (${v.stock} in stock, ${net28} sold in 28d).`,
            });
        }

        // Stop Buying / Dead Stock / Broken Size Curve / High Returns check
        const lastSoldDay = lastSaleDayByVariant.get(v.id) || null;
        const createdDay = v.createdAt ? indiaDay(new Date(v.createdAt)) : null;
        const oldestLotDay = v.oldestLotCreatedAt ? indiaDay(new Date(v.oldestLotCreatedAt)) : createdDay;
        const daysSinceLastSale = lastSoldDay
            ? daysBetween(lastSoldDay, today)
            : oldestLotDay
            ? daysBetween(oldestLotDay, today)
            : null;
        const oldestLotAgeDays = oldestLotDay ? daysBetween(oldestLotDay, today) : null;

        // Detect broken size curve: siblings in same product sold fast & are out of stock, while this fringe size sits unsold
        const siblings = variantsByProduct.get(v.productId) || [];
        const hasOutOfStockFastSibling = siblings.some(
            (sib) => sib.id !== v.id && sib.stock === 0 && (sold60.get(sib.id) || 0) >= 3
        );
        const isBrokenSizeLeftover =
            siblings.length >= 2 && hasOutOfStockFastSibling && v.stock > 0 && net60 <= 1;

        let issueType: SlowIssueType | null = null;
        let recommendation: SlowRecommendationType = 'CLEARANCE_DISCOUNT';
        let slowReason = '';

        if (returnRate !== null && returnRate >= 20 && ret60 >= 2) {
            issueType = 'HIGH_RETURNS';
            recommendation = 'CHECK_QUALITY';
            slowReason = `${ret60} of ${gross60} pieces returned/exchanged (${returnRate}%). Check sizing label or fabric quality before reordering.`;
        } else if (v.stock > 0 && daysSinceLastSale !== null && daysSinceLastSale >= config.deadStockDays && net60 <= 0) {
            issueType = 'DEAD_STOCK';
            recommendation = v.stock >= 5 ? 'CLEARANCE_DISCOUNT' : 'STOP_REORDER';
            slowReason = `0 sold in ${daysSinceLastSale} days with ${v.stock} pcs sitting on shelves. Stop reordering and clear cash.`;
        } else if (isBrokenSizeLeftover) {
            issueType = 'BROKEN_SIZE_RUN';
            recommendation = 'CLEARANCE_DISCOUNT';
            slowReason = `Popular sizes of "${v.productName}" sold out, leaving ${v.stock} pcs in ${v.size || 'this size'} with slow movement.`;
        } else if (
            v.stock >= 3 &&
            daysSinceLastSale !== null &&
            daysSinceLastSale >= config.slowStockDays &&
            net28 <= 0
        ) {
            issueType = 'SLOW_MOVING';
            recommendation = 'CLEARANCE_DISCOUNT';
            slowReason = `Slow mover: ${v.stock} pcs left and no sales in the last ${daysSinceLastSale} days.`;
        }

        if (issueType && v.stock > 0) {
            const discountPlan = calculateSafeDiscount({
                variantId: v.id,
                productId: v.productId,
                name: v.productName,
                category: v.categoryName,
                size: v.size,
                color: v.color,
                barcode: v.barcode,
                stock: v.stock,
                mrpPaise,
                currentSellingPaise: sellingPaise,
                landedCostPaise: resolvedCost.costPaise,
                costSource: resolvedCost.source,
                taxRate: v.taxRate,
                config,
                costAccessGranted: input.costAccessGranted,
                stagnancyScore: issueType === 'DEAD_STOCK' ? 0.85 : 0.65,
            });
            if (discountPlan.canDiscountSafely || !input.costAccessGranted) {
                safeDiscounts.push(discountPlan);
            } else {
                safeDiscounts.push(discountPlan);
            }

            const lockedCash =
                effectiveCostForReport !== null ? effectiveCostForReport * v.stock : sellingPaise * v.stock;

            stopAndClearance.push({
                variantId: v.id,
                productId: v.productId,
                name: v.productName,
                category: v.categoryName,
                size: v.size,
                color: v.color,
                barcode: v.barcode,
                stock: v.stock,
                mrpPaise,
                sellingPricePaise: sellingPaise,
                landedCostPaise: effectiveCostForReport,
                costSource: effectiveCostSource,
                lockedCashPaise: input.costAccessGranted ? lockedCash : null,
                daysSinceLastSale,
                oldestLotAgeDays,
                unitsSold60: net60,
                returnedUnits60: ret60,
                returnRatePercent: returnRate,
                stockTrust: trust,
                issueType,
                recommendation,
                reason: slowReason,
                safeDiscount: discountPlan,
            });
        }
    }

    // Sort Restock by urgency then net28
    const urgencyRank = { CRITICAL: 0, SOON: 1, WATCH: 2 };
    restockPlan.sort(
        (a, b) =>
            urgencyRank[a.urgency] - urgencyRank[b.urgency] ||
            b.netUnits28 - a.netUnits28 ||
            a.name.localeCompare(b.name)
    );

    // Sort Slow/Dead Stock by locked cash desc
    stopAndClearance.sort(
        (a, b) =>
            (b.lockedCashPaise ?? b.sellingPricePaise * b.stock) -
                (a.lockedCashPaise ?? a.sellingPricePaise * a.stock) ||
            (b.daysSinceLastSale ?? 0) - (a.daysSinceLastSale ?? 0)
    );

    safeDiscounts.sort(
        (a, b) =>
            Number(b.canDiscountSafely) - Number(a.canDiscountSafely) ||
            b.estimatedCashUnlockPaise - a.estimatedCashUnlockPaise
    );

    // 3. Build Store Health & Profit Leaks
    const storeHealth: StoreLeakOrChange[] = [];

    if (belowCostItems.length > 0 && input.costAccessGranted) {
        const worst = belowCostItems[0];
        storeHealth.push({
            id: 'leak-below-cost',
            severity: 'HIGH',
            category: 'MARGIN_ALERT',
            title: `${belowCostItems.length} Item(s) Priced Below Cost`,
            plainEnglishSummary: `For example, ${worst.name} (${worst.barcode}) sells at ₹${Math.round(worst.sellingPaise / 100)} while recorded cost is ₹${Math.round(worst.costPaise / 100)}. Every bill on these items loses money.`,
            impactPaise: belowCostItems.reduce((s, i) => s + Math.max(0, i.costPaise - i.sellingPaise), 0),
            evidence: belowCostItems.slice(0, 4).map((i) => `${i.name}: Sell ₹${Math.round(i.sellingPaise / 100)} vs Cost ₹${Math.round(i.costPaise / 100)}`),
            suggestedFix: 'Raise selling prices above landed cost + GST immediately in Products.',
            deepLink: '/products',
        });
    }

    if (highDiscountBills.length > 0) {
        const totalLeakPaise = highDiscountBills.reduce((s, b) => s + b.amountPaise, 0);
        storeHealth.push({
            id: 'leak-high-discounts',
            severity: totalLeakPaise >= 200000 ? 'HIGH' : 'MEDIUM',
            category: 'DISCOUNT_LEAK',
            title: `${highDiscountBills.length} High-Discount Bills (≥${config.highBillDiscountPercent}% off) in 60 Days`,
            plainEnglishSummary: `₹${Math.round(totalLeakPaise / 100).toLocaleString('en-IN')} was given away in heavy bill discounts over the last 60 days. Uncontrolled counter discounts silently eat profit.`,
            impactPaise: totalLeakPaise,
            evidence: highDiscountBills.slice(0, 4).map((b) => `#${b.billNo} (${b.date}) · ${b.cashier} gave ${b.pct}% (₹${Math.round(b.amountPaise / 100)})`),
            suggestedFix: 'Tighten cashier max-discount limits in User Permissions or use safe clearance prices.',
            deepLink: '/permissions',
        });
    }

    if (input.openPastRegisters.length > 0 || input.registerVarianceIssues.length > 0) {
        const totalDiffPaise = input.registerVarianceIssues.reduce(
            (s, r) => s + Math.round(Math.abs(r.difference || 0) * 100),
            0
        );
        storeHealth.push({
            id: 'leak-cash-drawer',
            severity: 'HIGH',
            category: 'CASH_DRAWER',
            title:
                input.openPastRegisters.length > 0
                    ? `${input.openPastRegisters.length} Past Cash Register(s) Still Open`
                    : `${input.registerVarianceIssues.length} Cash Register Count Mismatch(es)`,
            plainEnglishSummary:
                input.openPastRegisters.length > 0
                    ? `Previous day register(s) (${input.openPastRegisters.map((r) => r.date).join(', ')}) were never closed. Close them to keep cash tracking accurate.`
                    : `Recent register closings differed from expected cash by ₹${Math.round(totalDiffPaise / 100).toLocaleString('en-IN')}.`,
            impactPaise: totalDiffPaise || null,
            evidence: [
                ...input.openPastRegisters.slice(0, 3).map((r) => `Open register: ${r.date}`),
                ...input.registerVarianceIssues
                    .slice(0, 3)
                    .map((r) => `${r.date}: diff ₹${Number(r.difference || 0).toFixed(0)}`),
            ],
            suggestedFix: 'Reconcile cash count and verify drawer cash-out notes in Cash Register.',
            deepLink: '/cash-drawer',
        });
    }

    if (input.unclassifiedExpenseCount > 0) {
        storeHealth.push({
            id: 'leak-unclassified-expenses',
            severity: 'MEDIUM',
            category: 'EXPENSE_HYGIENE',
            title: `${input.unclassifiedExpenseCount} Cash-Out Entries Need Expense Review`,
            plainEnglishSummary: `₹${Math.round(input.unclassifiedExpensePaise / 100).toLocaleString('en-IN')} taken out of the cash drawer hasn't been classified yet, which hides your true Operating Profit.`,
            impactPaise: input.unclassifiedExpensePaise,
            evidence: [`${input.unclassifiedExpenseCount} drawer payouts waiting in Expenses`],
            suggestedFix: 'Open Expenses and mark each drawer payout as Business Expense or Exclude (e.g. owner withdrawal).',
            deepLink: '/expenses',
        });
    }

    if (input.costAccessGranted && input.unpaidSupplierCount > 0 && input.unpaidSupplierDuePaise > 0) {
        storeHealth.push({
            id: 'leak-supplier-dues',
            severity: 'MEDIUM',
            category: 'SUPPLIER_DUE',
            title: `₹${Math.round(input.unpaidSupplierDuePaise / 100).toLocaleString('en-IN')} Owed Across ${input.unpaidSupplierCount} Purchase Bill(s)`,
            plainEnglishSummary: `Keep track of pending supplier payments before ordering new stock so cash flow stays healthy.`,
            impactPaise: input.unpaidSupplierDuePaise,
            evidence: [`${input.unpaidSupplierCount} unpaid or part-paid supplier invoices`],
            suggestedFix: 'Review pending supplier invoices and settle due balances in Purchases.',
            deepLink: '/purchases',
        });
    }

    if (legacyVariants > 0) {
        storeHealth.push({
            id: 'leak-legacy-stock',
            severity: legacyVariants > auditedVariants ? 'HIGH' : 'LOW',
            category: 'STOCK_TRUST',
            title: `${legacyVariants} Barcodes Not Yet Audited`,
            plainEnglishSummary: `${legacyVariants} active barcodes still rely on legacy/unverified stock counts. Audited counts give exact restock and dead-stock advice.`,
            impactPaise: null,
            evidence: [`${auditedVariants} audited/observing vs ${legacyVariants} legacy barcodes`],
            suggestedFix: 'Run a quick stock count or Excel audit on top-selling racks in Stock.',
            deepLink: '/stock',
        });
    }

    if (input.activeCreditNotesCount > 0 && input.activeCreditNotesPaise > 0) {
        storeHealth.push({
            id: 'leak-credit-notes',
            severity: 'LOW',
            category: 'CREDIT_NOTES',
            title: `${input.activeCreditNotesCount} Customers Hold ₹${Math.round(input.activeCreditNotesPaise / 100).toLocaleString('en-IN')} in Unused Store Credit`,
            plainEnglishSummary: `Customers with store credit already trust your shop and usually spend extra when they come back to redeem it.`,
            impactPaise: input.activeCreditNotesPaise,
            evidence: [`${input.activeCreditNotesCount} active store credit vouchers`],
            suggestedFix: 'Remind credit-note holders via WhatsApp when new stock drops.',
            deepLink: '/customers',
        });
    }

    // 4. Peak Timing & Shop Pattern Summary
    const hourlyDistribution = [...hourStats.entries()]
        .sort(([a], [b]) => a - b)
        .map(([h, v]) => ({
            hourLabel: `${h === 0 ? 12 : h > 12 ? h - 12 : h}${h >= 12 ? 'PM' : 'AM'}`,
            bills: v.bills,
            revenuePaise: v.revenuePaise,
        }));
    const weekdayDistribution = [...weekdayStats.entries()]
        .sort(([a], [b]) => a - b)
        .map(([w, v]) => ({
            weekday: WEEKDAYS[w],
            bills: v.bills,
            revenuePaise: v.revenuePaise,
        }));

    const bestHourEntry = [...hourStats.entries()].sort((a, b) => b[1].revenuePaise - a[1].revenuePaise)[0];
    const bestWdayEntry = [...weekdayStats.entries()].sort((a, b) => b[1].revenuePaise - a[1].revenuePaise)[0];
    const quietWdayEntry = [...weekdayStats.entries()].sort((a, b) => a[1].revenuePaise - b[1].revenuePaise)[0];

    const peakHourWindow = bestHourEntry
        ? `${bestHourEntry[0] === 0 ? 12 : bestHourEntry[0] > 12 ? bestHourEntry[0] - 12 : bestHourEntry[0]}:00–${
              (bestHourEntry[0] + 1) % 24 === 0 ? 12 : (bestHourEntry[0] + 1) % 24 > 12 ? ((bestHourEntry[0] + 1) % 24) - 12 : (bestHourEntry[0] + 1) % 24
          }:00 ${bestHourEntry[0] >= 12 ? 'PM' : 'AM'}`
        : null;
    const bestWeekday = bestWdayEntry ? WEEKDAYS[bestWdayEntry[0]] : null;
    const quietestWeekday = quietWdayEntry && quietWdayEntry[0] !== bestWdayEntry?.[0] ? WEEKDAYS[quietWdayEntry[0]] : null;

    const avgBillPaise = totalBills60 > 0 ? Math.round(totalRevenue60Paise / totalBills60) : null;
    const upiSharePercent = paymentTotalPaise > 0 ? Math.round((upiPaise / paymentTotalPaise) * 100) : null;
    const cashSharePercent = paymentTotalPaise > 0 ? Math.round((cashPaise / paymentTotalPaise) * 100) : null;
    const repeatCustomerSharePercent =
        identifiedCustomerBills60 > 0 ? Math.round((repeatBills60 / identifiedCustomerBills60) * 100) : null;

    const operationalAdvice: string[] = [];
    if (peakHourWindow) {
        operationalAdvice.push(
            `Peak counter rush is ${peakHourWindow} — keep fast-moving sizes ironed/displayed & schedule social posts 1–2 hours before rush.`
        );
    }
    if (quietestWeekday && bestWeekday) {
        operationalAdvice.push(
            `${bestWeekday} is your strongest day while ${quietestWeekday} is quietest — run slow-stock clearance deals or WhatsApp broadcasts on ${quietestWeekday} morning.`
        );
    }
    if (avgBillPaise !== null) {
        operationalAdvice.push(
            `Average bill is ₹${Math.round(avgBillPaise / 100).toLocaleString('en-IN')}. Offering ₹199–₹299 socks/belt add-ons at checkout can lift ticket size by 12–18%.`
        );
    }

    // 5. Proactive "Never Stocked Before" Ideas
    const productDemandMap = new Map<
        string,
        { productId: string; name: string; category: string; unitsSold60: number; sizesInStock: Set<string>; totalRevPaise: number; totalUnits: number }
    >();
    for (const v of activeVariants) {
        const entry = productDemandMap.get(v.productId) || {
            productId: v.productId,
            name: v.productName,
            category: v.categoryName,
            unitsSold60: 0,
            sizesInStock: new Set<string>(),
            totalRevPaise: 0,
            totalUnits: 0,
        };
        const u60 = Math.max(0, sold60.get(v.id) || 0);
        entry.unitsSold60 += u60;
        entry.totalRevPaise += u60 * paise(v.sellingPrice);
        entry.totalUnits += u60;
        if (v.size) entry.sizesInStock.add(v.size);
        productDemandMap.set(v.productId, entry);
    }

    const deterministicIdeas = buildDeterministicProactiveIdeas({
        todayIsoDate: today,
        activeProductNames: [...new Set(activeVariants.map((v) => v.productName))],
        activeCategoryNames: [...new Set(activeVariants.map((v) => v.categoryName))],
        topSellingProducts: [...productDemandMap.values()]
            .sort((a, b) => b.unitsSold60 - a.unitsSold60)
            .map((p) => ({
                productId: p.productId,
                name: p.name,
                category: p.category,
                unitsSold60: p.unitsSold60,
                sizesInStock: [...p.sizesInStock],
                avgSellingPaise: p.totalUnits > 0 ? Math.round(p.totalRevPaise / p.totalUnits) : 79900,
            })),
        avgBillPaise,
        inboundInquiryTexts: input.inboundInquiryTexts,
        savedStatuses: input.ideaStatuses,
    });

    const mergedIdeaMap = new Map<string, ProactiveIdea>();
    for (const idea of deterministicIdeas) mergedIdeaMap.set(idea.id, idea);
    for (const custom of input.customIdeas || []) {
        mergedIdeaMap.set(custom.id, {
            ...custom,
            status: input.ideaStatuses?.[custom.id] || custom.status || 'NEW',
        });
    }
    const proactiveIdeas = [...mergedIdeaMap.values()];

    // 6. Top 5 Prioritized Actions Across Pillars
    const topActions: ManagerPriorityAction[] = [];
    const criticalRestocks = restockPlan.filter((r) => r.urgency === 'CRITICAL');
    if (restockPlan.length > 0) {
        const topRestock = restockPlan.slice(0, 6);
        const totalQty = topRestock.reduce((s, r) => s + r.suggestedQty, 0);
        const budgetKnown = topRestock.every((r) => r.estimatedBudgetPaise !== null);
        const budgetPaise = budgetKnown ? topRestock.reduce((s, r) => s + (r.estimatedBudgetPaise || 0), 0) : null;
        topActions.push({
            id: 'action-restock-top',
            rank: 1,
            kind: 'RESTOCK_BATCH',
            urgency: criticalRestocks.length > 0 ? 'TODAY' : 'THIS_WEEK',
            title: `Reorder ${totalQty} pcs across ${topRestock.length} fast-selling items`,
            whyItMatters:
                criticalRestocks.length > 0
                    ? `${criticalRestocks.length} popular item(s) like "${criticalRestocks[0].name}" are out of stock or under ${config.leadTimeDays} days left.`
                    : `Fast-moving sizes will run low within your ${config.leadTimeDays}-day supplier delivery window.`,
            impactLabel: budgetPaise !== null ? `Est. budget ₹${Math.round(budgetPaise / 100).toLocaleString('en-IN')}` : `${totalQty} pcs needed`,
            actionLabel: 'Prepare Purchase Order',
            payload: { variantIds: topRestock.map((r) => r.variantId) },
        });
    }

    const safeClearanceCandidate = stopAndClearance.find((s) => s.safeDiscount?.canDiscountSafely);
    if (safeClearanceCandidate && safeClearanceCandidate.safeDiscount) {
        const sd = safeClearanceCandidate.safeDiscount;
        const slowTotalUnlock = safeDiscounts
            .filter((d) => d.canDiscountSafely)
            .slice(0, 8)
            .reduce((s, d) => s + d.estimatedCashUnlockPaise, 0);
        topActions.push({
            id: `action-discount-${safeClearanceCandidate.variantId}`,
            rank: 2,
            kind: 'APPLY_CLEARANCE_DISCOUNT',
            urgency: 'TODAY',
            title: `Give ${sd.recommendedDiscountPercent}% safe discount on "${safeClearanceCandidate.name}${
                safeClearanceCandidate.size ? ` (${safeClearanceCandidate.size})` : ''
            }"`,
            whyItMatters: `${safeClearanceCandidate.reason} Dropping ₹${Math.round(sd.currentSellingPaise / 100)} → ₹${Math.round(
                (sd.recommendedPricePaise ?? sd.currentSellingPaise) / 100
            )} still keeps ₹${Math.round((sd.discountedUnitMarginPaise ?? 0) / 100)}/pc profit.`,
            impactLabel: `Unlocks ₹${Math.round(slowTotalUnlock / 100).toLocaleString('en-IN')} cash`,
            actionLabel: 'Review & Apply Discount',
            payload: { variantId: safeClearanceCandidate.variantId },
        });
    }

    const stopItem = stopAndClearance.find((s) => s.issueType === 'DEAD_STOCK' || s.issueType === 'HIGH_RETURNS');
    if (stopItem) {
        topActions.push({
            id: `action-stop-${stopItem.variantId}`,
            rank: 3,
            kind: 'STOP_DEAD_ITEM',
            urgency: 'THIS_WEEK',
            title: `Stop buying "${stopItem.name}${stopItem.size ? ` (${stopItem.size})` : ''}"`,
            whyItMatters: stopItem.reason,
            impactLabel: `${stopItem.stock} pcs stagnant`,
            actionLabel: 'Review & Deactivate',
            payload: { variantId: stopItem.variantId },
        });
    }

    const topLeak = storeHealth.find((l) => l.severity === 'HIGH') || storeHealth[0];
    if (topLeak) {
        topActions.push({
            id: `action-leak-${topLeak.id}`,
            rank: 4,
            kind: 'FIX_STORE_LEAK',
            urgency: topLeak.severity === 'HIGH' ? 'TODAY' : 'THIS_WEEK',
            title: topLeak.title,
            whyItMatters: topLeak.plainEnglishSummary,
            impactLabel: topLeak.impactPaise ? `₹${Math.round(topLeak.impactPaise / 100).toLocaleString('en-IN')} at stake` : 'Store hygiene fix',
            actionLabel: 'Fix Now',
            deepLink: topLeak.deepLink,
        });
    }

    const topIdea = proactiveIdeas.find((i) => i.status === 'NEW') || proactiveIdeas[0];
    if (topIdea) {
        topActions.push({
            id: `action-idea-${topIdea.id}`,
            rank: 5,
            kind: 'TRY_NEW_IDEA',
            urgency: 'OPPORTUNITY',
            title: topIdea.title,
            whyItMatters: topIdea.whyNow,
            impactLabel: `Trial ~₹${Math.round(topIdea.estimatedBudgetPaise / 100).toLocaleString('en-IN')} · ~${topIdea.expectedMarginPercent}% margin`,
            actionLabel: 'Inspect Idea',
            payload: { ideaId: topIdea.id },
        });
    }

    // 7. Totals & Headline Plain-English Brief
    const estimatedRestockBudgetPaise =
        input.costAccessGranted && restockPlan.some((r) => r.estimatedBudgetPaise !== null)
            ? restockPlan.reduce((s, r) => s + (r.estimatedBudgetPaise || 0), 0)
            : null;
    const cashLockedInSlowStockPaise = input.costAccessGranted
        ? stopAndClearance.reduce((s, item) => s + (item.lockedCashPaise || 0), 0)
        : null;
    const cashUnlockPotentialPaise = safeDiscounts
        .filter((d) => d.canDiscountSafely)
        .reduce((s, d) => s + d.estimatedCashUnlockPaise, 0);
    const salesChangePercent =
        prevSales28Paise > 0
            ? Math.round(((recentSales28Paise - prevSales28Paise) / prevSales28Paise) * 1000) / 10
            : null;

    const briefParts: string[] = [];
    if (restockPlan.length > 0) {
        briefParts.push(`Restock ${restockPlan.slice(0, 6).length} urgent items (${criticalRestocks.length} critical)`);
    }
    if (stopAndClearance.length > 0) {
        briefParts.push(`clear or pause ${stopAndClearance.length} slow/dead SKUs`);
    }
    if (storeHealth.filter((l) => l.severity === 'HIGH').length > 0) {
        briefParts.push(`fix ${storeHealth.filter((l) => l.severity === 'HIGH').length} urgent store leak(s)`);
    }
    if (topIdea) {
        briefParts.push(`plus test a new product idea: "${topIdea.title.replace(/^Trial Stock:\s*/i, '')}"`);
    }
    const headlineBrief =
        briefParts.length > 0
            ? `Today's priority: ${briefParts.join(', ')}.`
            : 'Your store stock, discounts, and cash drawer look healthy today — check New Ideas to grow sales further.';

    const confidenceNotes: string[] = [];
    if (legacyVariants > 0) confidenceNotes.push(`${legacyVariants} active barcodes do not have audited stock tracking yet.`);
    if (input.costAccessGranted && unknownCostVariants > 0) confidenceNotes.push(`${unknownCostVariants} active barcodes have no recorded purchase or catalogue cost.`);
    if (input.unresolvedExchangeBills > 0) confidenceNotes.push(`${input.unresolvedExchangeBills} exchange bills need reconciliation for exact net profit.`);

    return {
        sourceBasis: input.sourceBasis,
        sourceNote: input.sourceNote,
        generatedAt: input.now.toISOString(),
        throughDate,
        costAccessGranted: input.costAccessGranted,
        config,
        headlineBrief,
        kpis: {
            recentSales28Paise: recentSales28Paise || 0,
            salesChangePercent,
            totalRestockItems: restockPlan.length,
            estimatedRestockBudgetPaise,
            deadOrSlowCount: stopAndClearance.length,
            cashLockedInSlowStockPaise,
            safeDiscountCandidates: safeDiscounts.filter((d) => d.canDiscountSafely).length,
            cashUnlockPotentialPaise,
            highSeverityLeaks: storeHealth.filter((l) => l.severity === 'HIGH').length,
            unpaidSupplierDuePaise: input.costAccessGranted ? input.unpaidSupplierDuePaise : null,
            proactiveIdeasCount: proactiveIdeas.filter((i) => i.status !== 'DISMISSED').length,
        },
        topActions,
        restockPlan,
        stopAndClearance,
        safeDiscounts,
        storeHealth,
        peakTiming: {
            bestWeekday,
            quietestWeekday,
            peakHourWindow,
            avgBillPaise,
            upiSharePercent,
            cashSharePercent,
            repeatCustomerSharePercent,
            hourlyDistribution,
            weekdayDistribution,
            operationalAdvice,
        },
        proactiveIdeas,
        dataConfidence: {
            auditedVariants,
            legacyVariants,
            unknownCostVariants: input.costAccessGranted ? unknownCostVariants : 0,
            unclassifiedExpensesCount: input.unclassifiedExpenseCount,
            unresolvedExchangeBills: input.unresolvedExchangeBills,
            notes: confidenceNotes,
        },
        aiStatus: {
            geminiConfigured: Boolean(input.geminiConfigured),
            lastIdeaRefreshAt: input.lastIdeaRefreshAt || null,
        },
        inventoryIntelligence,
    };
}
