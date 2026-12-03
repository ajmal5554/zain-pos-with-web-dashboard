import crypto from 'node:crypto';
import axios from 'axios';
import { exchangeRevenue } from './exchange-revenue.service';
import { ensureCatalogueSchema } from './catalogue.service';
import { indiaDay, shiftDay } from '../src/lib/salesOutlook';
import { buildStoreManagerReport, type ManagerVariantInput } from '../src/lib/managerEngine';
import { calculateSafeDiscount, resolveEffectiveCostPaise } from '../src/lib/managerDiscount';
import {
    aggregateVariantSalesStats,
    allocateBuyingBudget,
    evaluatePurchaseDecision,
    parseSupplierQuoteText,
    toCostConfidenceTier,
    type BudgetAllocationResult,
    type BudgetRestockCandidate,
    type BudgetTrialCandidate,
    type ExternalResearchBenchmark,
    type InventoryIntelligenceSummary,
    type PastPurchaseBenchmarkLine,
    type PurchaseDecisionResult,
    type SeasonalSuitabilityHint,
    type VariantIntelligenceInput,
} from '../src/lib/retailIntelligence';
import {
    evaluateGarmentSeasonalSuitability,
    getKeralaRetailSeasonContext,
    type KeralaSeasonalContext,
} from '../src/lib/keralaSeasonality';
import {
    fetchNileshwarWeatherForecast,
    researchExternalMarket,
} from '../src/lib/externalMarketResearch';
import { askStoreManager, generateProactiveIdeasWithAi } from './manager-ai.service';
import type {
    ManagerActionInput,
    ManagerActionResult,
    ManagerChatMessage,
    ManagerConfig,
    ManagerOperationsSummary,
    ProactiveIdea,
    ProactiveIdeaStatus,
    StoreManagerReport,
} from '../src/types/manager';
import { DEFAULT_MANAGER_CONFIG } from '../src/types/manager';

export const AI_MANAGER_CONFIG_KEY = 'AI_MANAGER_CONFIG';
export const AI_MANAGER_IDEAS_STATE_KEY = 'AI_MANAGER_IDEAS_STATE';
export const WHATSAPP_INQUIRY_SIGNALS_KEY = 'WHATSAPP_INQUIRY_SIGNALS';

const numberVal = (v: any) => (typeof v === 'bigint' ? Number(v) : Number(v || 0));
const isDemoName = (name?: string | null) => /^\s*(?:\[)?DEMO(?:\b|[-_])/i.test(name || '');
const istToday = (now = new Date()) =>
    new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(now);

function authorizeInsights(user: any) {
    if (!user?.id || user.isActive === false || !(user.role === 'ADMIN' || user.permViewInsights)) {
        throw new Error('Business insights permission is required for AI Store Manager.');
    }
}

function canViewCost(user: any): boolean {
    return Boolean(user?.id && user.isActive !== false && (user.role === 'ADMIN' || user.permViewCostPrice));
}

function maskSecret(raw?: string): string {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    if (clean.length > 10) return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
    return '****';
}

function maskPhoneLast4(raw?: string | null): string | null {
    const digits = String(raw || '').replace(/\D+/g, '');
    if (!digits) return null;
    if (digits.length < 5) return '****';
    return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export class TerminalDirectiveError extends Error {
    public readonly isTerminal = true;
    constructor(message: string) {
        super(message);
        this.name = 'TerminalDirectiveError';
    }
}

export async function ensureAppliedDirectiveSchema(db: any) {
    await db.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "AppliedDirective" (
            "directiveId" TEXT PRIMARY KEY,
            "operationId" TEXT UNIQUE,
            "actionType" TEXT NOT NULL,
            "status" TEXT NOT NULL,
            "resultMessage" TEXT,
            "appliedAt" TEXT NOT NULL
        )`
    );
}

async function readSettingJson<T>(db: any, key: string, fallback: T): Promise<T> {
    try {
        const row = await db.setting.findUnique({ where: { key } });
        if (row?.value) return { ...fallback, ...JSON.parse(row.value) };
    } catch {
        // Use fallback on malformed JSON
    }
    return fallback;
}

export async function getManagerConfig(db: any, user: any) {
    authorizeInsights(user);
    const saved = await readSettingJson<ManagerConfig>(db, AI_MANAGER_CONFIG_KEY, DEFAULT_MANAGER_CONFIG);
    const { geminiApiKey, ...safe } = saved;
    const hasLocalOrEnvKey = Boolean((geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
    return {
        ...safe,
        hasGeminiKey: hasLocalOrEnvKey,
        maskedGeminiKey: maskSecret(geminiApiKey || ''),
    };
}

export async function saveManagerConfig(db: any, input: Partial<ManagerConfig>, user: any) {
    if (!user?.id || user.isActive === false || !(user.role === 'ADMIN' || user.permEditSettings)) {
        throw new Error('Settings permission is required to update AI Manager guardrails.');
    }
    const current = await readSettingJson<ManagerConfig>(db, AI_MANAGER_CONFIG_KEY, DEFAULT_MANAGER_CONFIG);
    const clamp = (val: unknown, min: number, max: number, def: number) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
    };
    const next: ManagerConfig = {
        minGrossMarginPercent: clamp(input.minGrossMarginPercent, 0, 60, current.minGrossMarginPercent),
        deadStockDays: clamp(input.deadStockDays, 14, 365, current.deadStockDays),
        slowStockDays: clamp(input.slowStockDays, 7, 180, current.slowStockDays),
        leadTimeDays: clamp(input.leadTimeDays, 0, 90, current.leadTimeDays),
        bufferDays: clamp(input.bufferDays, 1, 90, current.bufferDays),
        highBillDiscountPercent: clamp(input.highBillDiscountPercent, 1, 80, current.highBillDiscountPercent),
        includeTaxInFloorCheck:
            typeof input.includeTaxInFloorCheck === 'boolean'
                ? input.includeTaxInFloorCheck
                : current.includeTaxInFloorCheck,
        autoApplyMobileDirectives:
            typeof input.autoApplyMobileDirectives === 'boolean'
                ? input.autoApplyMobileDirectives
                : current.autoApplyMobileDirectives,
        storeCity:
            typeof input.storeCity === 'string' && input.storeCity.trim()
                ? input.storeCity.trim().slice(0, 100)
                : current.storeCity,
        storeNiche:
            typeof input.storeNiche === 'string' && input.storeNiche.trim()
                ? input.storeNiche.trim().slice(0, 120)
                : current.storeNiche,
        geminiApiKey:
            typeof input.geminiApiKey === 'string' && input.geminiApiKey.trim()
                ? input.geminiApiKey.trim()
                : input.geminiApiKey === ''
                ? ''
                : current.geminiApiKey || '',
    };

    await db.setting.upsert({
        where: { key: AI_MANAGER_CONFIG_KEY },
        update: { value: JSON.stringify(next) },
        create: { key: AI_MANAGER_CONFIG_KEY, value: JSON.stringify(next) },
    });

    await db.auditLog.create({
        data: {
            action: 'AI_MANAGER_CONFIG_UPDATED',
            details: `Updated AI Store Manager guardrails (min margin ${next.minGrossMarginPercent}%, dead stock ${next.deadStockDays}d)`,
            userId: user.id,
        },
    });

    const { geminiApiKey, ...safe } = next;
    return {
        ...safe,
        hasGeminiKey: Boolean((geminiApiKey || process.env.GEMINI_API_KEY || '').trim()),
        maskedGeminiKey: maskSecret(geminiApiKey || ''),
    };
}

async function resolveGeminiKeyOrCloudProxy(db: any): Promise<{
    localKey: string;
    cloudUrl: string;
    syncSecret: string;
}> {
    const cfg = await readSettingJson<ManagerConfig>(db, AI_MANAGER_CONFIG_KEY, DEFAULT_MANAGER_CONFIG);
    const localKey = String(cfg.geminiApiKey || process.env.GEMINI_API_KEY || '').trim();
    let cloudUrl = '';
    let syncSecret = String(process.env.CLOUD_SYNC_SECRET || '').trim();
    try {
        const [urlRow, secretRow] = await Promise.all([
            db.setting.findUnique({ where: { key: 'CLOUD_API_URL' } }),
            db.setting.findUnique({ where: { key: 'CLOUD_SYNC_SECRET' } }),
        ]);
        cloudUrl = String(urlRow?.value || '').trim().replace(/\/+$/, '');
        if (!syncSecret && secretRow?.value) syncSecret = String(secretRow.value).trim();
    } catch {
        // Ignore setting lookup error
    }
    return { localKey, cloudUrl, syncSecret };
}

interface IdeasState {
    statuses: Record<string, ProactiveIdeaStatus>;
    customIdeas: ProactiveIdea[];
    lastIdeaRefreshAt: string | null;
}

async function readIdeasState(db: any): Promise<IdeasState> {
    return readSettingJson<IdeasState>(db, AI_MANAGER_IDEAS_STATE_KEY, {
        statuses: {},
        customIdeas: [],
        lastIdeaRefreshAt: null,
    });
}

/** Read-only aggregate analysis of the entire store database. Never creates tables on read. */
export async function getStoreManagerReport(
    db: any,
    user: any,
    now = new Date()
): Promise<StoreManagerReport> {
    authorizeInsights(user);
    const costAccess = canViewCost(user);
    const config = await readSettingJson<ManagerConfig>(db, AI_MANAGER_CONFIG_KEY, DEFAULT_MANAGER_CONFIG);
    const ideasState = await readIdeasState(db);
    const { geminiApiKey: _omitKey, ...safeConfig } = config;

    const today = indiaDay(now);
    const lookbackStartDay = shiftDay(today, -120);
    const begin = new Date(`${lookbackStartDay}T00:00:00+05:30`);
    const end = new Date(Date.parse(`${today}T00:00:00+05:30`) + 86_400_000);

    const keyInfo = await resolveGeminiKeyOrCloudProxy(db);
    const geminiConfigured = Boolean(keyInfo.localKey || (keyInfo.cloudUrl && keyInfo.syncSecret));

    return db.$transaction(
        async (tx: any) => {
            const tables = new Set<string>(
                (await tx.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'")).map((r: any) => r.name)
            );
            const pvCols: any[] = await tx.$queryRawUnsafe('PRAGMA table_info("ProductVariant")');
            const hasIsPreparedCol = pvCols.some((c) => c.name === 'isPrepared');

            const [products, salesRows, refundRows, exchangeRows, registerRows, waSignalsRow] = await Promise.all([
                tx.product.findMany({
                    where: { isActive: true },
                    include: {
                        category: { select: { name: true } },
                        variants: {
                            where: { isActive: true },
                            select: {
                                id: true,
                                productId: true,
                                sku: true,
                                barcode: true,
                                size: true,
                                color: true,
                                mrp: true,
                                sellingPrice: true,
                                costPrice: true,
                                stock: true,
                                minStock: true,
                                isActive: true,
                                createdAt: true,
                            },
                        },
                    },
                }),
                tx.sale.findMany({
                    where: {
                        status: 'COMPLETED',
                        isHistorical: false,
                        OR: [
                            { actualSaleDate: { gte: begin, lt: end } },
                            { actualSaleDate: null, createdAt: { gte: begin, lt: end } },
                        ],
                    },
                    include: {
                        user: { select: { name: true } },
                        items: true,
                        payments: true,
                        refunds: { include: { items: true } },
                        exchanges: { include: { items: true, payments: true } },
                    },
                }),
                tx.refund.findMany({
                    where: {
                        refundDate: { gte: begin, lt: end },
                        invoice: { status: 'COMPLETED', isHistorical: false },
                    },
                    include: { items: true, invoice: { select: { billNo: true } } },
                }),
                tx.exchange.findMany({
                    where: {
                        exchangeDate: { gte: begin, lt: end },
                        invoice: { status: 'COMPLETED', isHistorical: false },
                    },
                    include: { items: true, invoice: { select: { billNo: true } } },
                }),
                tables.has('CashRegister')
                    ? tx.cashRegister.findMany({
                          orderBy: { date: 'desc' },
                          take: 60,
                          select: { id: true, date: true, status: true, difference: true },
                      })
                    : Promise.resolve([]),
                tx.setting.findUnique({ where: { key: WHATSAPP_INQUIRY_SIGNALS_KEY } }).catch(() => null),
            ]);

            // Optional sidecar lookups (strictly read-only when tables exist)
            const trackingMap = new Map<string, { activatedAt: string; isPrepared: boolean }>();
            if (tables.has('StockVariantTracking')) {
                const trackedRows: any[] = await tx.$queryRawUnsafe(
                    `SELECT st.variantId, st.activatedAt, ${hasIsPreparedCol ? 'v.isPrepared' : '0'} AS isPrepared
                     FROM StockVariantTracking st JOIN ProductVariant v ON v.id = st.variantId`
                );
                for (const r of trackedRows) {
                    trackingMap.set(r.variantId, {
                        activatedAt: String(r.activatedAt || ''),
                        isPrepared: Boolean(Number(r.isPrepared)),
                    });
                }
            } else if (hasIsPreparedCol) {
                const prepRows: any[] = await tx.$queryRawUnsafe(
                    `SELECT id, isPrepared FROM ProductVariant WHERE isPrepared <> 0`
                );
                for (const r of prepRows) {
                    trackingMap.set(r.id, { activatedAt: '', isPrepared: true });
                }
            }

            const garmentMap = new Map<string, { brand?: string | null; fabric?: string | null; isPrepared?: boolean }>();
            if (tables.has('ProductVariantGarmentDetail')) {
                const details: any[] = await tx.$queryRawUnsafe(
                    'SELECT variantId, brand, fabric, isPrepared FROM ProductVariantGarmentDetail'
                );
                for (const d of details) {
                    garmentMap.set(d.variantId, {
                        brand: d.brand ?? null,
                        fabric: d.fabric ?? null,
                        isPrepared: Boolean(Number(d.isPrepared)),
                    });
                }
            }

            const fifoMap = new Map<string, { units: number; costPaise: number | null; oldestCreatedAt: string | null }>();
            if (tables.has('StockCostLot')) {
                const lots: any[] = await tx.$queryRawUnsafe(
                    `SELECT variantId, SUM(remainingQuantity) AS remQty,
                            SUM(CASE WHEN remainingCostPaise IS NOT NULL THEN remainingCostPaise ELSE 0 END) AS knownCost,
                            COUNT(CASE WHEN remainingCostPaise IS NULL THEN 1 END) AS unknownLots,
                            MIN(createdAt) AS oldestAt
                     FROM StockCostLot WHERE remainingQuantity > 0 GROUP BY variantId`
                );
                for (const l of lots) {
                    const remQty = numberVal(l.remQty);
                    const unknownLots = numberVal(l.unknownLots);
                    fifoMap.set(l.variantId, {
                        units: remQty,
                        costPaise: remQty > 0 && unknownLots === 0 ? numberVal(l.knownCost) : null,
                        oldestCreatedAt: l.oldestAt ? String(l.oldestAt) : null,
                    });
                }
            }

            const lastPurchaseMap = new Map<string, { unitCostPaise: number; supplier: string }>();
            let unpaidSupplierCount = 0;
            let unpaidSupplierDuePaise = 0;
            const operationsSummary: ManagerOperationsSummary = {
                suppliers: [],
                recentPurchases: [],
                expensesSummary: { totalReviewedPaise: 0, byCategory: [], recentExpenses: [] },
                activeCreditNotes: [],
            };
            if (tables.has('PurchaseInvoice') && tables.has('PurchaseReceiptLine')) {
                const supplierMetaMap = new Map<string, { paymentTerms?: string | null; leadTimeDays?: number | null; moq?: number | null }>();
                if (tables.has('Supplier')) {
                    const sRows: any[] = await tx.$queryRawUnsafe(
                        `SELECT supplierKey, paymentTerms, leadTimeDays, moq FROM Supplier WHERE isActive = 1`
                    );
                    for (const s of sRows) {
                        supplierMetaMap.set(String(s.supplierKey || ''), {
                            paymentTerms: s.paymentTerms ?? null,
                            leadTimeDays: s.leadTimeDays != null ? numberVal(s.leadTimeDays) : null,
                            moq: s.moq != null ? numberVal(s.moq) : null,
                        });
                    }
                }
                const lastLines: any[] = await tx.$queryRawUnsafe(
                    `SELECT prl.variantId, prl.unitCostPaise, prl.landedTotalPaise, prl.quantity, pi.supplier, pi.invoiceDate
                     FROM PurchaseReceiptLine prl
                     JOIN PurchaseInvoice pi ON pi.id = prl.purchaseId
                     ORDER BY pi.invoiceDate DESC, pi.createdAt DESC`
                );
                for (const line of lastLines) {
                    if (!lastPurchaseMap.has(line.variantId)) {
                        const qty = Math.max(1, numberVal(line.quantity));
                        const landedTotal = numberVal(line.landedTotalPaise);
                        const landedUnit = landedTotal > 0 ? Math.round(landedTotal / qty) : numberVal(line.unitCostPaise);
                        lastPurchaseMap.set(line.variantId, {
                            unitCostPaise: landedUnit,
                            supplier: String(line.supplier || ''),
                        });
                    }
                }
                const adjJoin = tables.has('PurchaseAdjustment')
                    ? `COALESCE((SELECT SUM(creditPaise) FROM PurchaseAdjustment WHERE purchaseId=i.id), 0)`
                    : '0';
                const cancelCheck = tables.has('PurchaseAdjustment')
                    ? `NOT EXISTS(SELECT 1 FROM PurchaseAdjustment WHERE purchaseId=i.id AND kind='CANCEL')`
                    : '1=1';
                const payJoin = tables.has('PurchasePayment')
                    ? `COALESCE((SELECT SUM(amountPaise) FROM PurchasePayment WHERE purchaseId=i.id), 0)`
                    : '0';
                const invoiceRows: any[] = await tx.$queryRawUnsafe(
                    `SELECT i.id, i.supplier, i.invoiceNumber, i.invoiceDate, i.batchName, i.totalPaise,
                            (${adjJoin}) AS creditPaise, (${payJoin}) AS paidPaise,
                            (i.totalPaise - ${adjJoin} - ${payJoin}) AS duePaise,
                            (SELECT COUNT(*) FROM PurchaseReceiptLine l WHERE l.purchaseId=i.id) AS lineCount,
                            (SELECT COALESCE(SUM(l.quantity), 0) FROM PurchaseReceiptLine l WHERE l.purchaseId=i.id) AS totalUnits
                     FROM PurchaseInvoice i WHERE ${cancelCheck}
                     ORDER BY i.invoiceDate DESC, i.createdAt DESC`
                );
                const supplierAgg = new Map<string, { invoiceCount: number; totalPurchasedPaise: number; paidPaise: number; duePaise: number; lastInvoiceDate: string }>();
                for (const row of invoiceRows) {
                    const due = Math.max(0, numberVal(row.duePaise));
                    if (due > 100) {
                        unpaidSupplierCount++;
                        unpaidSupplierDuePaise += due;
                    }
                    const supplierName = String(row.supplier || 'Unknown Supplier');
                    const invDate = String(row.invoiceDate || '');
                    const netTotal = Math.max(0, numberVal(row.totalPaise) - numberVal(row.creditPaise));
                    const paid = Math.max(0, numberVal(row.paidPaise));
                    const agg = supplierAgg.get(supplierName) || {
                        invoiceCount: 0,
                        totalPurchasedPaise: 0,
                        paidPaise: 0,
                        duePaise: 0,
                        lastInvoiceDate: invDate,
                    };
                    agg.invoiceCount++;
                    agg.totalPurchasedPaise += netTotal;
                    agg.paidPaise += paid;
                    agg.duePaise += due;
                    if (invDate > agg.lastInvoiceDate) agg.lastInvoiceDate = invDate;
                    supplierAgg.set(supplierName, agg);
                    if (operationsSummary.recentPurchases.length < 30) {
                        operationsSummary.recentPurchases.push({
                            id: String(row.id),
                            supplier: supplierName,
                            invoiceNumber: String(row.invoiceNumber || ''),
                            invoiceDate: invDate,
                            batchName: String(row.batchName || ''),
                            totalPaise: costAccess ? netTotal : null,
                            paidPaise: costAccess ? paid : null,
                            duePaise: costAccess ? due : null,
                            lineCount: numberVal(row.lineCount),
                            totalUnits: numberVal(row.totalUnits),
                        });
                    }
                }
                operationsSummary.suppliers = [...supplierAgg.entries()]
                    .map(([supplier, agg]) => {
                        const meta = supplierMetaMap.get(supplier.toLowerCase());
                        return {
                            supplier,
                            invoiceCount: agg.invoiceCount,
                            totalPurchasedPaise: costAccess ? agg.totalPurchasedPaise : null,
                            paidPaise: costAccess ? agg.paidPaise : null,
                            duePaise: costAccess ? agg.duePaise : null,
                            lastInvoiceDate: agg.lastInvoiceDate,
                            ...(meta?.paymentTerms ? { paymentTerms: meta.paymentTerms } : {}),
                            ...(meta?.leadTimeDays != null ? { leadTimeDays: meta.leadTimeDays } : {}),
                            ...(meta?.moq != null ? { moq: meta.moq } : {}),
                        };
                    })
                    .sort((a, b) => (b.duePaise ?? b.invoiceCount) - (a.duePaise ?? a.invoiceCount))
                    .slice(0, 40);
            }

            if (tables.has('ShopExpense')) {
                const expRows: any[] = await tx.$queryRawUnsafe(
                    `SELECT id, expenseDate, category, amountPaise, note, paymentSource
                     FROM ShopExpense WHERE status = 'ACTIVE'
                     ORDER BY expenseDate DESC, createdAt DESC LIMIT 50`
                );
                const byCat = new Map<string, { count: number; totalPaise: number }>();
                let totalExp = 0;
                for (const r of expRows) {
                    const amt = numberVal(r.amountPaise);
                    const cat = String(r.category || 'OTHER');
                    totalExp += amt;
                    const entry = byCat.get(cat) || { count: 0, totalPaise: 0 };
                    entry.count++;
                    entry.totalPaise += amt;
                    byCat.set(cat, entry);
                    if (operationsSummary.expensesSummary.recentExpenses.length < 25) {
                        operationsSummary.expensesSummary.recentExpenses.push({
                            id: String(r.id),
                            date: String(r.expenseDate || ''),
                            category: cat,
                            amountPaise: amt,
                            note: String(r.note || '').slice(0, 140),
                            paymentSource: String(r.paymentSource || 'CASH_DRAWER'),
                        });
                    }
                }
                operationsSummary.expensesSummary.totalReviewedPaise = totalExp;
                operationsSummary.expensesSummary.byCategory = [...byCat.entries()]
                    .map(([category, v]) => ({ category, ...v }))
                    .sort((a, b) => b.totalPaise - a.totalPaise);
            }

            // Unclassified cash-drawer expenses (REVIEW projection from expenses.service.ts)
            let unclassifiedExpenseCount = 0;
            let unclassifiedExpensePaise = 0;
            if (tables.has('CashRegister') && tables.has('CashDrawerTx')) {
                const expCheck = tables.has('ShopExpense')
                    ? `AND NOT EXISTS(SELECT 1 FROM ShopExpense e WHERE e.drawerTxId=ct.id)`
                    : '';
                const purCheck = tables.has('PurchasePayment')
                    ? `AND NOT EXISTS(SELECT 1 FROM PurchasePayment p WHERE p.drawerTxId=ct.id)`
                    : '';
                const unrev: any[] = await tx.$queryRawUnsafe(
                    `SELECT ct.amount FROM CashDrawerTx ct JOIN CashRegister cr ON cr.id=ct.registerId
                     WHERE ct.type='CASH_OUT' AND ct.category IN ('EXPENSE','FREIGHT','MUNICIPALITY')
                     ${expCheck} ${purCheck}`
                );
                unclassifiedExpenseCount = unrev.length;
                unclassifiedExpensePaise = unrev.reduce((s, r) => s + Math.round(Number(r.amount || 0) * 100), 0);
            }

            // Active Store Credit Notes
            let activeCreditNotesCount = 0;
            let activeCreditNotesPaise = 0;
            if (tables.has('CreditNote')) {
                const cnRows: any[] = await tx.$queryRawUnsafe(
                    `SELECT code, customerName, customerPhone, originalBillNo, amountPaise, remainingPaise, reason, createdAt
                     FROM CreditNote WHERE status = 'ACTIVE' AND remainingPaise > 0
                     ORDER BY createdAt DESC LIMIT 50`
                );
                for (const r of cnRows) {
                    const rem = numberVal(r.remainingPaise);
                    activeCreditNotesCount++;
                    activeCreditNotesPaise += rem;
                    operationsSummary.activeCreditNotes.push({
                        code: String(r.code || ''),
                        customerName: r.customerName ? String(r.customerName) : null,
                        customerPhoneMasked: maskPhoneLast4(r.customerPhone),
                        originalBillNo: r.originalBillNo ? String(r.originalBillNo) : null,
                        amountPaise: numberVal(r.amountPaise),
                        remainingPaise: rem,
                        reason: r.reason ? String(r.reason).slice(0, 140) : null,
                        createdAt: String(r.createdAt || ''),
                    });
                }
            }

            // Build normalized variants
            const variantMetaMap = new Map<string, { productName: string; categoryName: string; isDemo: boolean }>();
            const variants: ManagerVariantInput[] = [];
            for (const p of products) {
                const catName = p.category?.name || 'Uncategorized';
                const prodDemo = isDemoName(p.name) || isDemoName(catName);
                for (const v of p.variants) {
                    variantMetaMap.set(v.id, { productName: p.name, categoryName: catName, isDemo: prodDemo });
                    if (prodDemo) continue;
                    const tracked = trackingMap.get(v.id);
                    const garment = garmentMap.get(v.id);
                    const fifo = fifoMap.get(v.id);
                    const lastP = lastPurchaseMap.get(v.id);
                    variants.push({
                        id: v.id,
                        productId: p.id,
                        productName: p.name,
                        categoryName: catName,
                        sku: v.sku,
                        barcode: v.barcode,
                        size: v.size ?? null,
                        color: v.color ?? null,
                        brand: garment?.brand ?? null,
                        fabric: garment?.fabric ?? null,
                        mrp: Number(v.mrp || 0),
                        sellingPrice: Number(v.sellingPrice || 0),
                        costPrice: costAccess ? Number(v.costPrice || 0) : 0,
                        stock: Number(v.stock || 0),
                        minStock: Number(v.minStock || 5),
                        taxRate: Number(p.taxRate ?? 5),
                        isActive: Boolean(v.isActive),
                        isPrepared: Boolean(tracked?.isPrepared || garment?.isPrepared),
                        isTracked: Boolean(tracked),
                        activatedAt: tracked?.activatedAt || null,
                        createdAt: v.createdAt ? new Date(v.createdAt).toISOString() : null,
                        fifoRemainingUnits: fifo?.units ?? 0,
                        fifoRemainingCostPaise: costAccess ? (fifo?.costPaise ?? null) : null,
                        oldestLotCreatedAt: fifo?.oldestCreatedAt ?? null,
                        lastPurchaseUnitCostPaise: costAccess ? (lastP?.unitCostPaise ?? null) : null,
                        lastSupplier: lastP?.supplier ?? null,
                    });
                }
            }

            const eligibleSale = (s: any) =>
                !isDemoName(s?.billNo) &&
                !s?.items?.some((i: any) => isDemoName(i.productName) || variantMetaMap.get(i.variantId)?.isDemo);

            const cleanSales = salesRows.filter(eligibleSale);
            const reconciliation = await exchangeRevenue(tx, cleanSales);

            const sales = cleanSales.map((s: any) => ({
                id: s.id,
                billNo: s.billNo,
                effectiveDate: indiaDay(new Date(s.actualSaleDate || s.createdAt)),
                createdAtIso: new Date(s.actualSaleDate || s.createdAt).toISOString(),
                cashierName: s.user?.name || 'Staff',
                customerPhone: s.customerPhone || null,
                subtotal: Number(s.subtotal || 0),
                discount: Number(s.discount || 0),
                discountPercent: Number(s.discountPercent || 0),
                grandTotal: Number(s.grandTotal || 0),
                paymentModes: (s.payments || []).map((p: any) => ({
                    mode: String(p.paymentMode || s.paymentMethod || 'CASH'),
                    amount: Number(p.amount || 0),
                })),
                items: (s.items || []).map((i: any) => ({
                    variantId: i.variantId,
                    productName: i.productName,
                    quantity: Number(i.quantity || 0),
                    total: Number(i.total || 0),
                    sellingPrice: Number(i.sellingPrice || 0),
                })),
            }));

            const refunds = refundRows
                .filter((r: any) => !isDemoName(r.invoice?.billNo))
                .map((r: any) => ({
                    date: indiaDay(new Date(r.refundDate)),
                    items: (r.items || []).map((i: any) => ({
                        variantId: i.variantId,
                        quantity: Number(i.quantity || 0),
                    })),
                }));

            const exchangesReturned = exchangeRows
                .filter((ex: any) => !isDemoName(ex.invoice?.billNo))
                .map((ex: any) => ({
                    date: indiaDay(new Date(ex.exchangeDate)),
                    items: (ex.items || [])
                        .filter((i: any) => Boolean(i.returnedItemId) && Number(i.returnedQty || 0) > 0)
                        .map((i: any) => ({
                            variantId: String(i.returnedItemId),
                            quantity: Number(i.returnedQty || 0),
                        })),
                }));

            const openPastRegisters = registerRows.filter(
                (r: any) => r.status === 'OPEN' && r.date < today
            );
            const registerVarianceIssues = registerRows.filter(
                (r: any) =>
                    r.status === 'CLOSED' &&
                    r.difference !== null &&
                    Math.abs(Number(r.difference)) >= 10
            );

            let inboundInquiryTexts: string[] = [];
            if (waSignalsRow?.value) {
                try {
                    const parsed = JSON.parse(waSignalsRow.value);
                    if (Array.isArray(parsed)) inboundInquiryTexts = parsed.map(String);
                } catch {
                    // ignore
                }
            }

            const report = buildStoreManagerReport({
                now,
                sourceBasis: 'DESKTOP_FULL',
                sourceNote:
                    'Full shop report using local SQLite sales, FIFO purchase lots, expenses, cash registers, and audited stock.',
                costAccessGranted: costAccess,
                config: { ...safeConfig, geminiApiKey: '' },
                variants,
                sales,
                refunds,
                exchangesReturned,
                unclassifiedExpenseCount,
                unclassifiedExpensePaise,
                unpaidSupplierCount,
                unpaidSupplierDuePaise,
                openPastRegisters,
                registerVarianceIssues,
                activeCreditNotesCount,
                activeCreditNotesPaise,
                unresolvedExchangeBills: reconciliation.unresolvedBills,
                inboundInquiryTexts,
                ideaStatuses: ideasState.statuses,
                customIdeas: ideasState.customIdeas,
                geminiConfigured,
                lastIdeaRefreshAt: ideasState.lastIdeaRefreshAt,
            });
            report.operationsSummary = operationsSummary;
            return report;
        },
        { timeout: 60_000 }
    );
}

export async function askDesktopStoreManager(
    db: any,
    args: { question: string; history?: ManagerChatMessage[] },
    user: any
) {
    authorizeInsights(user);
    const question = String(args?.question || '').trim();
    if (!question || question.length > 1000) {
        throw new Error('Please type a clear question (under 1000 characters).');
    }
    const report = await getStoreManagerReport(db, user);
    const keyInfo = await resolveGeminiKeyOrCloudProxy(db);

    if (!keyInfo.localKey && keyInfo.cloudUrl && keyInfo.syncSecret) {
        try {
            const res = await axios.post(
                `${keyInfo.cloudUrl}/api/manager/proxy-ask`,
                { report, question, history: args?.history || [] },
                { headers: { 'x-sync-secret': keyInfo.syncSecret }, timeout: 20_000 }
            );
            if (res.data?.success && res.data?.data?.text) {
                return res.data.data;
            }
        } catch {
            // Fall back smoothly to local offline rules engine
        }
    }

    return askStoreManager({
        report,
        question,
        history: args?.history,
        apiKey: keyInfo.localKey,
    });
}

export async function refreshDesktopProactiveIdeas(db: any, user: any): Promise<ProactiveIdea[]> {
    authorizeInsights(user);
    const report = await getStoreManagerReport(db, user);
    const keyInfo = await resolveGeminiKeyOrCloudProxy(db);
    let aiIdeas: ProactiveIdea[] = [];

    if (keyInfo.localKey) {
        aiIdeas = await generateProactiveIdeasWithAi({ report, apiKey: keyInfo.localKey });
    } else if (keyInfo.cloudUrl && keyInfo.syncSecret) {
        try {
            const res = await axios.post(
                `${keyInfo.cloudUrl}/api/manager/proxy-ideas`,
                { report },
                { headers: { 'x-sync-secret': keyInfo.syncSecret }, timeout: 20_000 }
            );
            if (res.data?.success && Array.isArray(res.data?.data)) {
                aiIdeas = res.data.data;
            }
        } catch {
            // Ignore proxy error; deterministic ideas still present
        }
    }

    if (aiIdeas.length > 0) {
        const current = await readIdeasState(db);
        const merged = [...aiIdeas, ...current.customIdeas].slice(0, 6);
        const nextState: IdeasState = {
            ...current,
            customIdeas: merged,
            lastIdeaRefreshAt: new Date().toISOString(),
        };
        await db.setting.upsert({
            where: { key: AI_MANAGER_IDEAS_STATE_KEY },
            update: { value: JSON.stringify(nextState) },
            create: { key: AI_MANAGER_IDEAS_STATE_KEY, value: JSON.stringify(nextState) },
        });
    }

    const updated = await getStoreManagerReport(db, user);
    return updated.proactiveIdeas;
}

export async function getMcpConnectionInfo(db: any, user: any) {
    authorizeInsights(user);
    const urlRow = await db.setting.findUnique({ where: { key: 'CLOUD_API_URL' } }).catch(() => null);
    const cloudUrl = String(urlRow?.value || '').trim().replace(/\/+$/, '');
    if (!cloudUrl) {
        return {
            configured: false,
            cloudUrl: '',
            mcpUrl: '',
            sseUrl: '',
            reachable: false,
            error: 'Configure Cloud API URL in Settings -> Cloud Sync first so your phone AI apps can reach your store over HTTPS.',
        };
    }

    let reachable = false;
    let checkError = '';
    try {
        const res = await axios.get(`${cloudUrl}/.well-known/oauth-protected-resource`, { timeout: 8000 });
        reachable = Boolean(res.data?.resource);
        if (!reachable) checkError = 'Cloud API responded, but MCP metadata was not found. Redeploy zain-pos-api.';
    } catch (err: any) {
        checkError = err?.response?.status === 404
            ? 'Cloud API is online, but needs redeployment to enable the /mcp endpoint.'
            : err?.message || 'Could not reach Cloud API right now.';
    }

    return {
        configured: true,
        cloudUrl,
        mcpUrl: `${cloudUrl}/mcp`,
        sseUrl: `${cloudUrl}/mcp/sse`,
        reachable,
        error: checkError || null,
    };
}

export async function executeManagerAction(
    db: any,
    input: ManagerActionInput,
    user: any
): Promise<ManagerActionResult> {
    if (!user?.id || user.isActive === false) {
        throw new Error('Authentication required.');
    }

    if (input.type === 'APPLY_SAFE_PRICE') {
        if (!(user.role === 'ADMIN' || user.permManageProducts)) {
            throw new TerminalDirectiveError('Product management permission is required to adjust selling prices.');
        }
        const newPriceRupees = Number(input.newSellingPriceRupees);
        if (!Number.isFinite(newPriceRupees) || newPriceRupees <= 0 || newPriceRupees > 1_000_000) {
            throw new TerminalDirectiveError('Enter a valid positive selling price.');
        }
        const newPricePaise = Math.round(newPriceRupees * 100);
        const roundedRupees = newPricePaise / 100;

        await ensureCatalogueSchema(db);
        await ensureAppliedDirectiveSchema(db);
        const config = await readSettingJson<ManagerConfig>(db, AI_MANAGER_CONFIG_KEY, DEFAULT_MANAGER_CONFIG);

        return db.$transaction(async (tx: any) => {
            await tx.$executeRawUnsafe('UPDATE "CatalogueWriteLock" SET "token" = "token" WHERE "id" = 1');

            const opKey = input.operationId || input.directiveId || null;
            if (opKey || input.directiveId) {
                const existingApplied: any[] = await tx.$queryRawUnsafe(
                    `SELECT "directiveId", "status", "resultMessage" FROM "AppliedDirective" WHERE "operationId" = ? OR "directiveId" = ? LIMIT 1`,
                    opKey || '',
                    input.directiveId || opKey || ''
                );
                if (existingApplied.length > 0 && existingApplied[0].status === 'APPLIED') {
                    return {
                        success: true,
                        mode: 'APPLIED',
                        alreadyApplied: true,
                        directiveId: input.directiveId,
                        message: existingApplied[0].resultMessage || 'Directive already applied on Shop PC.',
                    };
                }
            }

            const variant = await tx.productVariant.findUnique({
                where: { id: input.variantId },
                include: { product: { include: { category: true } } },
            });
            if (!variant || !variant.isActive) {
                throw new TerminalDirectiveError('This product variant is missing or already inactive.');
            }
            if (roundedRupees > Number(variant.mrp)) {
                throw new TerminalDirectiveError(`Selling price ₹${roundedRupees} cannot exceed MRP ₹${variant.mrp}.`);
            }

            if (input.precondition) {
                const p = input.precondition;
                if (p.expectedIsActive === true && !variant.isActive) {
                    throw new TerminalDirectiveError('Precondition failed: variant is no longer active on Shop PC.');
                }
                if (
                    p.expectedSellingPriceRupees != null &&
                    Math.abs(Number(variant.sellingPrice) - Number(p.expectedSellingPriceRupees)) > 0.01
                ) {
                    throw new TerminalDirectiveError(
                        `Precondition failed: price changed locally on Shop PC from ₹${p.expectedSellingPriceRupees} to ₹${variant.sellingPrice}.`
                    );
                }
                if (
                    p.expectedMrpRupees != null &&
                    Math.abs(Number(variant.mrp) - Number(p.expectedMrpRupees)) > 0.01
                ) {
                    throw new TerminalDirectiveError(
                        `Precondition failed: MRP changed locally from ₹${p.expectedMrpRupees} to ₹${variant.mrp}.`
                    );
                }
                if (
                    p.expectedCostPriceRupees != null &&
                    Number(p.expectedCostPriceRupees) > 0 &&
                    Math.abs(Number(variant.costPrice || 0) - Number(p.expectedCostPriceRupees)) > 0.01
                ) {
                    throw new TerminalDirectiveError(
                        `Precondition failed: cost changed locally from ₹${p.expectedCostPriceRupees} to ₹${variant.costPrice}.`
                    );
                }
            }

            // Compute floor safety check
            const tables = new Set<string>(
                (await tx.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'")).map((r: any) => r.name)
            );
            let fifoAvg: number | null = null;
            if (tables.has('StockCostLot')) {
                const lots: any[] = await tx.$queryRawUnsafe(
                    `SELECT SUM(remainingQuantity) AS qty, SUM(CASE WHEN remainingCostPaise IS NOT NULL THEN remainingCostPaise ELSE 0 END) AS cost,
                            COUNT(CASE WHEN remainingCostPaise IS NULL THEN 1 END) AS unknownLots
                     FROM StockCostLot WHERE variantId=? AND remainingQuantity>0`,
                    variant.id
                );
                const qty = numberVal(lots[0]?.qty);
                if (qty > 0 && numberVal(lots[0]?.unknownLots) === 0) {
                    fifoAvg = Math.round(numberVal(lots[0]?.cost) / qty);
                }
            }
            const resolved = resolveEffectiveCostPaise({
                fifoAvgCostPaise: fifoAvg,
                catalogueCostRupees: variant.costPrice,
            });
            const plan = calculateSafeDiscount({
                variantId: variant.id,
                productId: variant.productId,
                name: variant.product.name,
                category: variant.product.category?.name || '',
                size: variant.size,
                color: variant.color,
                barcode: variant.barcode,
                stock: variant.stock,
                mrpPaise: Math.round(Number(variant.mrp) * 100),
                currentSellingPaise: Math.round(Number(variant.sellingPrice) * 100),
                landedCostPaise: resolved.costPaise,
                costSource: resolved.source,
                taxRate: Number(variant.product.taxRate ?? 5),
                config,
                costAccessGranted: true,
            });

            if (plan.floorPricePaise !== null && newPricePaise < plan.floorPricePaise) {
                if (!(input.allowBelowFloorOverride && canViewCost(user))) {
                    throw new TerminalDirectiveError(
                        `Price ₹${roundedRupees} is below the safe floor of ₹${Math.round(plan.floorPricePaise / 100)} (${config.minGrossMarginPercent}% min margin). Confirm override as owner if intentional.`
                    );
                }
            }

            const prevPrice = Number(variant.sellingPrice);
            await tx.productVariant.update({
                where: { id: variant.id },
                data: {
                    sellingPrice: roundedRupees,
                    isSynced: false,
                    updatedAt: new Date(),
                },
            });

            await tx.auditLog.create({
                data: {
                    action: 'AI_MANAGER_PRICE_UPDATE',
                    details: `${variant.product.name}${variant.size ? ` (${variant.size})` : ''} [${variant.barcode}] selling price ₹${prevPrice} -> ₹${roundedRupees}${input.reason ? ` · ${input.reason}` : ''}`,
                    userId: user.id,
                },
            });

            const msg = `Updated ${variant.product.name}${variant.size ? ` (${variant.size})` : ''} price from ₹${prevPrice} to ₹${roundedRupees}.`;
            if (opKey || input.directiveId) {
                const dirId = input.directiveId || opKey!;
                await tx.$executeRawUnsafe(
                    `INSERT OR IGNORE INTO "AppliedDirective" ("directiveId", "operationId", "actionType", "status", "resultMessage", "appliedAt")
                     VALUES (?, ?, ?, 'APPLIED', ?, ?)`,
                    dirId,
                    opKey,
                    'APPLY_SAFE_PRICE',
                    msg,
                    new Date().toISOString()
                );
            }

            return {
                success: true,
                mode: 'APPLIED',
                directiveId: input.directiveId,
                message: msg,
            };
        });
    }

    if (input.type === 'DEACTIVATE_VARIANT') {
        if (!(user.role === 'ADMIN' || user.permManageProducts)) {
            throw new TerminalDirectiveError('Product management permission is required to deactivate items.');
        }
        await ensureCatalogueSchema(db);
        await ensureAppliedDirectiveSchema(db);
        return db.$transaction(async (tx: any) => {
            await tx.$executeRawUnsafe('UPDATE "CatalogueWriteLock" SET "token" = "token" WHERE "id" = 1');

            const opKey = input.operationId || input.directiveId || null;
            if (opKey || input.directiveId) {
                const existingApplied: any[] = await tx.$queryRawUnsafe(
                    `SELECT "directiveId", "status", "resultMessage" FROM "AppliedDirective" WHERE "operationId" = ? OR "directiveId" = ? LIMIT 1`,
                    opKey || '',
                    input.directiveId || opKey || ''
                );
                if (existingApplied.length > 0 && existingApplied[0].status === 'APPLIED') {
                    return {
                        success: true,
                        mode: 'APPLIED',
                        alreadyApplied: true,
                        directiveId: input.directiveId,
                        message: existingApplied[0].resultMessage || 'Directive already applied on Shop PC.',
                    };
                }
            }

            const variant = await tx.productVariant.findUnique({
                where: { id: input.variantId },
                include: { product: true },
            });
            if (!variant) throw new TerminalDirectiveError('Variant not found.');
            if (input.precondition?.expectedMrpRupees != null && Math.abs(Number(variant.mrp) - Number(input.precondition.expectedMrpRupees)) > 0.01) {
                throw new TerminalDirectiveError(
                    `Precondition failed: MRP changed locally from ₹${input.precondition.expectedMrpRupees} to ₹${variant.mrp}.`
                );
            }

            let msg = `Stopped & deactivated ${variant.product.name}${variant.size ? ` (${variant.size})` : ''}.`;
            if (!variant.isActive) {
                msg = 'Item is already inactive.';
            } else {
                await tx.productVariant.update({
                    where: { id: variant.id },
                    data: { isActive: false, isSynced: false, updatedAt: new Date() },
                });
                await tx.auditLog.create({
                    data: {
                        action: 'AI_MANAGER_STOP_VARIANT',
                        details: `Deactivated ${variant.product.name}${variant.size ? ` (${variant.size})` : ''} [${variant.barcode}] via AI Store Manager${input.reason ? ` · ${input.reason}` : ''}`,
                        userId: user.id,
                    },
                });
            }

            if (opKey || input.directiveId) {
                const dirId = input.directiveId || opKey!;
                await tx.$executeRawUnsafe(
                    `INSERT OR IGNORE INTO "AppliedDirective" ("directiveId", "operationId", "actionType", "status", "resultMessage", "appliedAt")
                     VALUES (?, ?, ?, 'APPLIED', ?, ?)`,
                    dirId,
                    opKey,
                    'DEACTIVATE_VARIANT',
                    msg,
                    new Date().toISOString()
                );
            }
            return {
                success: true,
                mode: 'APPLIED',
                directiveId: input.directiveId,
                message: msg,
            };
        });
    }

    if (input.type === 'BUILD_PURCHASE_DRAFT') {
        if (!(user.role === 'ADMIN' || (user.permManageInventory && user.permViewCostPrice))) {
            throw new Error('Inventory and cost-price permissions are required to prepare purchase orders.');
        }
        const ids = Array.isArray(input.variantIds) ? input.variantIds.slice(0, 50) : [];
        if (!ids.length) throw new Error('Select at least one restock item first.');

        const report = await getStoreManagerReport(db, user);
        const recById = new Map(report.restockPlan.map((r) => [r.variantId, r]));
        const trackedRows: any[] = await db.$queryRawUnsafe(
            `SELECT variantId FROM StockVariantTracking WHERE variantId IN (${ids.map(() => '?').join(',')})`,
            ...ids
        ).catch(() => []);
        const trackedSet = new Set(trackedRows.map((r) => r.variantId));

        const variants = await db.productVariant.findMany({
            where: { id: { in: ids }, isActive: true },
            include: { product: true },
        });

        const auditedVariants = variants.filter((v: any) => trackedSet.has(v.id));
        const skippedLegacyCount = variants.length - auditedVariants.length;
        if (!auditedVariants.length) {
            throw new Error('Selected items are still legacy/unaudited counts. Convert or audit them in Stock first before entering a Purchase Order.');
        }

        const options = auditedVariants.map((v: any) => ({
            id: v.id,
            name: v.product.name,
            barcode: v.barcode,
            size: v.size ?? null,
            description: null,
            sellingPrice: Number(v.sellingPrice),
            mrp: Number(v.mrp),
            stock: Number(v.stock),
        }));

        const lines = auditedVariants.map((v: any) => {
            const rec = recById.get(v.id);
            const unitCostRupees = rec?.unitCostPaise ? Math.round(rec.unitCostPaise) / 100 : Math.max(1, Number(v.costPrice || Math.round(v.sellingPrice * 0.6)));
            return {
                hsn: v.product.hsn || '',
                variantId: v.id,
                quantity: rec?.suggestedQty || Math.max(4, (v.minStock || 5) * 2),
                unitCost: unitCostRupees,
                sellingPrice: Number(v.sellingPrice),
                mrp: Number(v.mrp),
                expectedSellingPrice: Number(v.sellingPrice),
                expectedMrp: Number(v.mrp),
            };
        });

        const supplier = input.supplier || recById.get(auditedVariants[0].id)?.lastSupplier || '';
        const today = istToday();
        const draft = {
            form: {
                operationId: crypto.randomUUID(),
                supplier,
                invoiceNumber: '',
                invoiceDate: today,
                batchName: `Restock ${today}`,
                discount: 0,
                charges: 0,
                paid: 0,
                paymentMode: 'UPI',
                tax: { supplierGstin: '', cgst: 0, sgst: 0, igst: 0, roundOff: 0, itcStatus: 'PENDING' },
                lines,
            },
            options,
            pending: false,
        };

        await db.auditLog.create({
            data: {
                action: 'AI_MANAGER_PURCHASE_DRAFT',
                details: `Prepared purchase order draft for ${lines.length} restock item(s)${skippedLegacyCount ? ` (${skippedLegacyCount} legacy skipped)` : ''}`,
                userId: user.id,
            },
        });

        return {
            success: true,
            mode: 'DRAFT_READY',
            message: skippedLegacyCount
                ? `Loaded ${lines.length} audited item(s) into Purchase Draft. (${skippedLegacyCount} unaudited item(s) skipped — audit in Stock first.)`
                : `Loaded ${lines.length} restock item(s) into Purchase Draft.`,
            purchaseDraft: draft,
        };
    }

    if (input.type === 'BUILD_CLEARANCE_CAMPAIGN') {
        if (!(user.role === 'ADMIN' || user.permEditSettings)) {
            throw new Error('Marketing/Settings permission is required to prepare clearance campaigns.');
        }
        const variants = await db.productVariant.findMany({
            where: { id: { in: input.variantIds.slice(0, 10) }, isActive: true },
            include: { product: { include: { category: true } } },
        });
        if (!variants.length) throw new Error('No active variants found for clearance promo.');

        const primary = variants[0];
        const minPrice = Math.min(...variants.map((v: any) => Number(v.sellingPrice)));
        const sizes = Array.from(new Set(variants.map((v: any) => v.size).filter(Boolean))).join(', ') || 'Selected Sizes';
        const discText = input.discountPercent ? `Up to ${input.discountPercent}% OFF` : 'Special Clearance Offer';

        const campaignDraft = {
            campaignName: `Clearance Drop - ${primary.product.name}`,
            collectionName: `${primary.product.name} (${discText})`,
            details: `Limited pieces available at Zain Gents Palace, Nileshwar (${variants.length} style/size picks)`,
            sizes,
            startingPrice: String(Math.round(minPrice)),
            socialCategory: primary.product.category?.name || 'Shirt',
            socialFabric: 'Pure Cotton',
            captionSuggestion: `${discText} on ${primary.product.name}! Starting ₹${Math.round(minPrice)} in sizes ${sizes}. Visit Zain Gents Palace, Raja Road, Nileshwar or WhatsApp 9037106449 before pieces sell out.`,
        };

        await db.auditLog.create({
            data: {
                action: 'AI_MANAGER_CLEARANCE_DRAFT',
                details: `Prepared ${input.channel} clearance campaign draft for ${variants.length} variant(s)`,
                userId: user.id,
            },
        });

        return {
            success: true,
            mode: 'DRAFT_READY',
            message: 'Clearance campaign draft prepared — review photos and send when ready.',
            campaignDraft,
        };
    }

    if (input.type === 'SET_IDEA_STATUS') {
        authorizeInsights(user);
        const current = await readIdeasState(db);
        const nextCustom = input.ideaSnapshot && !current.customIdeas.some((c) => c.id === input.ideaId)
            ? [...current.customIdeas, input.ideaSnapshot]
            : current.customIdeas;
        const nextState: IdeasState = {
            ...current,
            statuses: { ...current.statuses, [input.ideaId]: input.status },
            customIdeas: nextCustom,
        };
        await db.setting.upsert({
            where: { key: AI_MANAGER_IDEAS_STATE_KEY },
            update: { value: JSON.stringify(nextState) },
            create: { key: AI_MANAGER_IDEAS_STATE_KEY, value: JSON.stringify(nextState) },
        });
        await db.auditLog.create({
            data: {
                action: 'AI_MANAGER_IDEA_STATUS',
                details: `Marked store idea ${input.ideaId} as ${input.status}`,
                userId: user.id,
            },
        });
        return {
            success: true,
            mode: 'APPLIED',
            message: `Idea updated to ${input.status.toLowerCase()}.`,
        };
    }

    if (input.type === 'PREPARE_NEW_ITEM_TEMPLATE') {
        if (!(user.role === 'ADMIN' || user.permManageProducts)) {
            throw new Error('Product management permission is required to prepare a new product.');
        }
        const idea = input.ideaSnapshot;
        const nums = String(idea?.suggestedPriceRangeRupees || '399')
            .replace(/,/g, '')
            .match(/\d+/g)
            ?.map(Number) || [399];
        const suggestedSell = nums[0] || 399;
        const costNums = String(idea?.suggestedCostRangeRupees || '')
            .replace(/,/g, '')
            .match(/\d+/g)
            ?.map(Number) || [];
        const suggestedCost = costNums[0] || Math.round(suggestedSell * 0.6);

        const current = await readIdeasState(db);
        await db.setting.upsert({
            where: { key: AI_MANAGER_IDEAS_STATE_KEY },
            update: {
                value: JSON.stringify({
                    ...current,
                    statuses: { ...current.statuses, [input.ideaId]: 'TRIAL_CREATED' },
                }),
            },
            create: {
                key: AI_MANAGER_IDEAS_STATE_KEY,
                value: JSON.stringify({
                    ...current,
                    statuses: { ...current.statuses, [input.ideaId]: 'TRIAL_CREATED' },
                }),
            },
        });

        return {
            success: true,
            mode: 'DRAFT_READY',
            message: 'Prepared new product template — assign barcode & verify sizes before saving.',
            newProductDraft: {
                name: (idea?.title || 'New Trial Item')
                    .replace(/^(Trial Stock:|Never-Stocked Drop:|Customers Asked on WhatsApp\/IG:|Add High-Margin)\s*/i, '')
                    .slice(0, 80),
                categoryHint: idea?.category || 'Accessories',
                suggestedSellingPrice: suggestedSell,
                suggestedMrp: Math.round(suggestedSell * 1.15),
                suggestedCostPrice: suggestedCost,
                notes: idea?.whyNow || '',
            },
        };
    }

    throw new Error('Unsupported AI Manager action.');
}

export async function getDesktopInventoryIntelligence(
    db: any,
    user: any,
    now = new Date()
): Promise<InventoryIntelligenceSummary | undefined> {
    const report = await getStoreManagerReport(db, user, now);
    return report.inventoryIntelligence;
}

export async function allocateDesktopBuyingBudget(
    db: any,
    user: any,
    input: {
        confirmedBudgetPaise: number | null | undefined;
        reserveBufferPercent?: number;
        maxSingleCategorySharePercent?: number;
        trialCandidates?: BudgetTrialCandidate[];
    },
    now = new Date()
): Promise<BudgetAllocationResult> {
    const report = await getStoreManagerReport(db, user, now);
    const restockCandidates: BudgetRestockCandidate[] = report.restockPlan.map((r) => ({
        variantId: r.variantId,
        productId: r.productId,
        name: r.name,
        category: r.category,
        size: r.size,
        color: r.color,
        currentStock: r.currentStock,
        suggestedQty: r.suggestedQty,
        netUnits28: r.netUnits28,
        daysCover: r.daysCover,
        urgency: r.urgency,
        unitCostPaise: r.unitCostPaise,
        costConfidence: toCostConfidenceTier(r.costSource, r.unitCostPaise),
        sellingPricePaise: r.sellingPricePaise,
        lastSupplier: r.lastSupplier,
    }));
    return allocateBuyingBudget({
        confirmedBudgetPaise: input.confirmedBudgetPaise,
        reserveBufferPercent: input.reserveBufferPercent,
        maxSingleCategorySharePercent: input.maxSingleCategorySharePercent,
        restockCandidates,
        trialCandidates: input.trialCandidates,
        inventoryIntelligence: report.inventoryIntelligence,
        costAccessGranted: report.costAccessGranted,
    });
}

export async function evaluateDesktopPurchaseDecision(
    db: any,
    user: any,
    input: {
        productName: string;
        categoryName?: string | null;
        brand?: string | null;
        fabric?: string | null;
        gsm?: number | null;
        proposedQty?: number | null;
        moq?: number | null;
        unitCostPaise?: number | null;
        inputGstPercent?: number | null;
        gstMode?: 'EXCLUSIVE' | 'INCLUSIVE';
        gstCreditEligible?: boolean;
        freightTotalPaise?: number | null;
        proposedSellingPricePaise?: number | null;
        mrpPaise?: number | null;
        outputGstPercent?: number | null;
        paymentTerms?: string | null;
        deliveryDays?: number | null;
        sizesOffered?: string[];
        coloursOffered?: string[];
        quotationText?: string | null;
        seasonalHint?: SeasonalSuitabilityHint | null;
        externalBenchmarks?: ExternalResearchBenchmark[];
        runWebResearch?: boolean;
        skipLiveExternal?: boolean;
        fetcher?: typeof fetch;
    },
    now = new Date()
): Promise<PurchaseDecisionResult & { seasonalContext?: KeralaSeasonalContext; externalResearchStatus?: string; localMarketContextNote?: string }> {
    authorizeInsights(user);
    const costAccess = canViewCost(user);
    const config = await readSettingJson<ManagerConfig>(db, AI_MANAGER_CONFIG_KEY, DEFAULT_MANAGER_CONFIG);
    const keyInfo = await resolveGeminiKeyOrCloudProxy(db);
    const tavilyRow = await db.setting.findUnique({ where: { key: 'TAVILY_API_KEY' } }).catch(() => null);
    const tavilyKey = String(process.env.TAVILY_API_KEY || tavilyRow?.value || '').trim();
    const today = indiaDay(now);
    const lookbackDay = shiftDay(today, -65);
    const begin = new Date(`${lookbackDay}T00:00:00+05:30`);
    const end = new Date(Date.parse(`${today}T00:00:00+05:30`) + 86_400_000);

    const parsedQuote = input.quotationText ? parseSupplierQuoteText(input.quotationText) : null;
    const weather = await fetchNileshwarWeatherForecast({
        todayIsoDate: today,
        fetcher: input.fetcher,
        skipNetwork: Boolean(input.skipLiveExternal),
    });
    const seasonalContext = getKeralaRetailSeasonContext(today, weather);
    const seasonalHint =
        input.seasonalHint ||
        evaluateGarmentSeasonalSuitability({
            productName: input.productName,
            categoryName: input.categoryName,
            fabric: input.fabric || parsedQuote?.fabricOrQuality,
            gsm: input.gsm ?? parsedQuote?.gsm ?? null,
            context: seasonalContext,
        });

    const extResearch = await researchExternalMarket({
        todayIsoDate: today,
        productName: input.productName,
        categoryName: input.categoryName,
        brand: input.brand,
        proposedSellingRupees:
            input.proposedSellingPricePaise != null ? Math.round(input.proposedSellingPricePaise / 100) : parsedQuote?.proposedSellingRupees,
        unitCostRupees:
            costAccess && input.unitCostPaise != null ? Math.round(input.unitCostPaise / 100) : costAccess ? parsedQuote?.unitCostRupees : null,
        clientFindings: input.externalBenchmarks,
        tavilyApiKey: input.runWebResearch === false ? '' : tavilyKey,
        geminiApiKey: input.runWebResearch ? keyInfo.localKey : '',
        fetcher: input.fetcher,
        skipNetwork: Boolean(input.skipLiveExternal),
    });

    const coreResult = await db.$transaction(async (tx: any) => {
        const tables = new Set<string>(
            (await tx.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table'")).map((r: any) => r.name)
        );
        const [products, salesRows, refundRows, exchangeRows, waSignalsRow] = await Promise.all([
            tx.product.findMany({
                where: { isActive: true },
                include: { category: { select: { name: true } }, variants: { where: { isActive: true } } },
            }),
            tx.sale.findMany({
                where: {
                    status: 'COMPLETED',
                    isHistorical: false,
                    OR: [{ actualSaleDate: { gte: begin, lt: end } }, { actualSaleDate: null, createdAt: { gte: begin, lt: end } }],
                },
                include: { items: true },
            }),
            tx.refund.findMany({
                where: { refundDate: { gte: begin, lt: end }, invoice: { status: 'COMPLETED', isHistorical: false } },
                include: { items: true, invoice: { select: { billNo: true } } },
            }),
            tx.exchange.findMany({
                where: { exchangeDate: { gte: begin, lt: end }, invoice: { status: 'COMPLETED', isHistorical: false } },
                include: { items: true, invoice: { select: { billNo: true } } },
            }),
            tx.setting.findUnique({ where: { key: WHATSAPP_INQUIRY_SIGNALS_KEY } }).catch(() => null),
        ]);

        const garmentMap = new Map<string, { brand?: string | null; fabric?: string | null; isPrepared?: boolean }>();
        if (tables.has('ProductVariantGarmentDetail')) {
            const rows: any[] = await tx.$queryRawUnsafe('SELECT variantId, brand, fabric, isPrepared FROM ProductVariantGarmentDetail');
            for (const r of rows) {
                garmentMap.set(r.variantId, { brand: r.brand ?? null, fabric: r.fabric ?? null, isPrepared: Boolean(Number(r.isPrepared)) });
            }
        }
        const fifoMap = new Map<string, { units: number; costPaise: number | null; oldestCreatedAt: string | null }>();
        if (tables.has('StockCostLot')) {
            const lots: any[] = await tx.$queryRawUnsafe(
                `SELECT variantId, SUM(remainingQuantity) AS remQty,
                        SUM(CASE WHEN remainingCostPaise IS NOT NULL THEN remainingCostPaise ELSE 0 END) AS knownCost,
                        COUNT(CASE WHEN remainingCostPaise IS NULL THEN 1 END) AS unknownLots,
                        MIN(createdAt) AS oldestAt
                 FROM StockCostLot WHERE remainingQuantity > 0 GROUP BY variantId`
            );
            for (const l of lots) {
                const remQty = numberVal(l.remQty);
                fifoMap.set(l.variantId, {
                    units: remQty,
                    costPaise: remQty > 0 && numberVal(l.unknownLots) === 0 ? numberVal(l.knownCost) : null,
                    oldestCreatedAt: l.oldestAt ? String(l.oldestAt) : null,
                });
            }
        }
        const pastPurchaseLines: PastPurchaseBenchmarkLine[] = [];
        const lastPurchaseUnitMap = new Map<string, number>();
        if (costAccess && tables.has('PurchaseInvoice') && tables.has('PurchaseReceiptLine')) {
            const pRows: any[] = await tx.$queryRawUnsafe(
                `SELECT prl.variantId, prl.name AS lineName, prl.quantity, prl.unitCostPaise, prl.landedTotalPaise,
                        prl.sellingPricePaise, pi.supplier, pi.invoiceDate,
                        p.name AS productName, c.name AS categoryName
                 FROM PurchaseReceiptLine prl
                 JOIN PurchaseInvoice pi ON pi.id = prl.purchaseId
                 LEFT JOIN ProductVariant pv ON pv.id = prl.variantId
                 LEFT JOIN Product p ON p.id = pv.productId
                 LEFT JOIN Category c ON c.id = p.categoryId
                 ORDER BY pi.invoiceDate DESC, pi.createdAt DESC LIMIT 300`
            );
            for (const r of pRows) {
                const q = Math.max(1, numberVal(r.quantity));
                const lt = numberVal(r.landedTotalPaise);
                const uc = numberVal(r.unitCostPaise);
                const landedUnit = lt > 0 ? Math.round(lt / q) : uc;
                if (!lastPurchaseUnitMap.has(r.variantId) && landedUnit > 0) lastPurchaseUnitMap.set(r.variantId, landedUnit);
                pastPurchaseLines.push({
                    productName: String(r.productName || r.lineName || ''),
                    categoryName: r.categoryName ? String(r.categoryName) : null,
                    supplierName: String(r.supplier || ''),
                    invoiceDate: String(r.invoiceDate || ''),
                    quantity: q,
                    unitCostPaise: uc,
                    landedUnitCostPaise: landedUnit,
                    sellingPricePaise: numberVal(r.sellingPricePaise),
                });
            }
        }

        const variants: VariantIntelligenceInput[] = [];
        for (const p of products) {
            const catName = p.category?.name || 'Uncategorized';
            if (isDemoName(p.name) || isDemoName(catName)) continue;
            for (const v of p.variants) {
                const gm = garmentMap.get(v.id);
                const fifo = fifoMap.get(v.id);
                const fifoUnit = fifo && fifo.units > 0 && fifo.costPaise != null ? Math.round(fifo.costPaise / fifo.units) : null;
                const resolved = resolveEffectiveCostPaise({
                    fifoAvgCostPaise: fifoUnit,
                    lastPurchaseUnitCostPaise: lastPurchaseUnitMap.get(v.id) ?? null,
                    catalogueCostRupees: v.costPrice,
                });
                variants.push({
                    id: v.id,
                    productId: p.id,
                    productName: p.name,
                    categoryName: catName,
                    sku: v.sku,
                    barcode: v.barcode,
                    size: v.size ?? null,
                    color: v.color ?? null,
                    brand: gm?.brand ?? null,
                    fabric: gm?.fabric ?? null,
                    sellingPricePaise: Math.round(Number(v.sellingPrice || 0) * 100),
                    mrpPaise: Math.round(Number(v.mrp || v.sellingPrice || 0) * 100),
                    resolvedCostPaise: costAccess ? resolved.costPaise : null,
                    costSource: costAccess ? resolved.source : 'UNKNOWN',
                    stock: Number(v.stock || 0),
                    minStock: Number(v.minStock || 5),
                    isActive: Boolean(v.isActive),
                    isPrepared: Boolean(v.isPrepared || gm?.isPrepared),
                    createdAt: v.createdAt ? new Date(v.createdAt).toISOString() : null,
                    oldestLotCreatedAt: fifo?.oldestCreatedAt ?? null,
                });
            }
        }

        const variantStats = aggregateVariantSalesStats(
            today,
            salesRows
                .filter((s: any) => !isDemoName(s.billNo))
                .map((s: any) => ({
                    effectiveDate: indiaDay(new Date(s.actualSaleDate || s.createdAt)),
                    items: (s.items || []).map((i: any) => ({
                        variantId: i.variantId,
                        quantity: Number(i.quantity || 0),
                        totalRupees: Number(i.total || 0),
                    })),
                })),
            [
                ...refundRows
                    .filter((r: any) => !isDemoName(r.invoice?.billNo))
                    .map((r: any) => ({
                        date: indiaDay(new Date(r.refundDate)),
                        items: (r.items || []).map((i: any) => ({ variantId: i.variantId, quantity: Number(i.quantity || 0) })),
                    })),
                ...exchangeRows
                    .filter((e: any) => !isDemoName(e.invoice?.billNo))
                    .map((e: any) => ({
                        date: indiaDay(new Date(e.exchangeDate)),
                        items: (e.items || [])
                            .filter((i: any) => i.returnedItemId && Number(i.returnedQty || 0) > 0)
                            .map((i: any) => ({ variantId: String(i.returnedItemId), quantity: Number(i.returnedQty || 0) })),
                    })),
            ]
        );

        let inboundInquiryTexts: string[] = [];
        if (waSignalsRow?.value) {
            try {
                const parsed = JSON.parse(waSignalsRow.value);
                if (Array.isArray(parsed)) inboundInquiryTexts = parsed.map(String);
            } catch {}
        }

        return evaluatePurchaseDecision({
            todayIsoDate: today,
            ...input,
            seasonalHint,
            externalBenchmarks: extResearch.findings,
            variants,
            variantStats,
            pastPurchaseLines,
            inboundInquiryTexts,
            minGrossMarginPercent: config.minGrossMarginPercent,
            costAccessGranted: costAccess,
        });
    });

    return {
        ...coreResult,
        missingInformation: [...new Set([...coreResult.missingInformation, ...extResearch.missingInformation])],
        seasonalContext,
        externalResearchStatus: extResearch.researchStatus,
        localMarketContextNote: extResearch.localMarketNote,
    };
}

export async function getDesktopSeasonalAndMarketContext(
    db: any,
    user: any,
    opts: {
        productName?: string;
        categoryName?: string | null;
        fabric?: string | null;
        gsm?: number | null;
        skipLiveExternal?: boolean;
        fetcher?: typeof fetch;
    } = {},
    now = new Date()
) {
    authorizeInsights(user);
    const today = indiaDay(now);
    const weather = await fetchNileshwarWeatherForecast({
        todayIsoDate: today,
        fetcher: opts.fetcher,
        skipNetwork: Boolean(opts.skipLiveExternal),
    });
    const seasonalContext = getKeralaRetailSeasonContext(today, weather);
    const suitability = opts.productName
        ? evaluateGarmentSeasonalSuitability({
              productName: opts.productName,
              categoryName: opts.categoryName,
              fabric: opts.fabric,
              gsm: opts.gsm,
              context: seasonalContext,
          })
        : null;
    return { seasonalContext, suitability };
}
