import { PrismaClient, User } from '@prisma/client';
import { getShopId } from '../lib/runtime';
import { loadSocialConfig } from './socialPublisher';
import {
    aggregateVariantSalesStats,
    allocateBuyingBudget,
    analyzeInventoryIntelligence,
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
    type VariantWindowStats,
} from '../lib/retailIntelligence';
import {
    evaluateGarmentSeasonalSuitability,
    getKeralaRetailSeasonContext,
    type KeralaSeasonalContext,
} from '../lib/keralaSeasonality';
import {
    fetchNileshwarWeatherForecast,
    researchExternalMarket,
} from '../lib/externalMarketResearch';

export const AI_MANAGER_CONFIG_KEY = 'AI_MANAGER_CONFIG';
export const AI_MANAGER_IDEAS_STATE_KEY = 'AI_MANAGER_IDEAS_STATE';

export interface CloudManagerConfig {
    minGrossMarginPercent: number;
    deadStockDays: number;
    slowStockDays: number;
    leadTimeDays: number;
    bufferDays: number;
    highBillDiscountPercent: number;
    includeTaxInFloorCheck: boolean;
    autoApplyMobileDirectives: boolean;
    storeCity: string;
    storeNiche: string;
    geminiApiKey?: string;
}

export const DEFAULT_CLOUD_MANAGER_CONFIG: CloudManagerConfig = {
    minGrossMarginPercent: 15,
    deadStockDays: 60,
    slowStockDays: 30,
    leadTimeDays: 7,
    bufferDays: 21,
    highBillDiscountPercent: 12,
    includeTaxInFloorCheck: true,
    autoApplyMobileDirectives: false,
    storeCity: 'Nileshwar, Kerala',
    storeNiche: 'Menswear & Boys Apparel (Zain Gents Palace)',
    geminiApiKey: '',
};

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const istDay = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const shiftIstDay = (day: string, delta: number) => {
    const ms = Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) =>
    Math.max(0, Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000));
const isDemo = (s?: string | null) => /^\s*(?:\[)?DEMO(?:\b|[-_])/i.test(s || '');
const paise = (r: number) => (Number.isFinite(r) ? Math.round(r * 100) : 0);
const inr = (p: number | null) => (p === null ? 'unavailable' : `₹${Math.round(p / 100).toLocaleString('en-IN')}`);

const DEFAULT_MODEL = 'gemini-2.5-flash';
const EXCLUDED = ['tts', 'audio', 'image', 'live', 'native', 'robotics', 'computer', 'embedding', 'aqa', 'bisect'];

const OVERVIEW_CACHE_TTL_MS = 30_000;
let overviewCacheEpoch = 0;
const overviewCacheByPrisma = new WeakMap<
    object,
    Map<string, { epoch: number; expiresAt: number; rawReport: any; syncedAt: string | null }>
>();
const inFlightOverviewByPrisma = new WeakMap<
    object,
    Map<string, Promise<{ rawReport: any; syncedAt: string | null }>>
>();

export function invalidateCloudOverviewCache(_shopId?: string) {
    overviewCacheEpoch++;
}

function parseGeminiJson<T>(raw: string): T {
    const cleaned = String(raw || '')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
    return JSON.parse(cleaned) as T;
}

async function discoverFlashModels(apiKey: string): Promise<string[]> {
    try {
        const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
            { signal: AbortSignal.timeout(8000) }
        );
        if (!res.ok) return [];
        const data: any = await res.json().catch(() => ({}));
        const models: any[] = Array.isArray(data?.models) ? data.models : [];
        return models
            .filter((m) => {
                if (typeof m?.name !== 'string') return false;
                const id = m.name.toLowerCase();
                if (!id.includes('flash') || id.includes('lite')) return false;
                if (EXCLUDED.some((kw) => id.includes(kw))) return false;
                return Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent');
            })
            .map((m) => String(m.name).replace(/^models\//, ''));
    } catch {
        return [];
    }
}

async function callGeminiText(apiKey: string, prompt: string, temperature = 0.35): Promise<string> {
    const attempt = async (model: string) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: 'application/json', temperature },
            }),
            signal: AbortSignal.timeout(15000),
        });
        const data: any = await res.json().catch(() => ({}));
        return { res, data, model };
    };

    const tried = new Set<string>();
    const fallbacks = [DEFAULT_MODEL, 'gemini-2.0-flash', 'gemini-flash-latest'];
    let last = await attempt(fallbacks[0]);
    tried.add(fallbacks[0]);

    const retryable = (res: Response, data: any) => {
        if (res.ok) return false;
        const msg = String(data?.error?.message || '').toLowerCase();
        return res.status === 404 || res.status === 400 || msg.includes('not found') || msg.includes('deprecated');
    };

    if (retryable(last.res, last.data)) {
        const discovered = await discoverFlashModels(apiKey);
        for (const candidate of Array.from(new Set([...discovered, ...fallbacks])).filter((m) => !tried.has(m)).slice(0, 3)) {
            tried.add(candidate);
            const next = await attempt(candidate);
            last = next;
            if (next.res.ok || !retryable(next.res, next.data)) break;
        }
    }

    if (!last.res.ok) {
        throw new Error(last.data?.error?.message || `Gemini HTTP ${last.res.status}`);
    }

    const parts = last.data?.candidates?.[0]?.content?.parts;
    return Array.isArray(parts) ? parts.map((p: any) => p?.text || '').join('\n').trim() : '';
}

export async function loadCloudManagerConfig(prisma: PrismaClient): Promise<CloudManagerConfig> {
    try {
        const row = await prisma.setting.findUnique({ where: { key: AI_MANAGER_CONFIG_KEY } });
        if (row?.value) return { ...DEFAULT_CLOUD_MANAGER_CONFIG, ...JSON.parse(row.value) };
    } catch {
        // fallback
    }
    return { ...DEFAULT_CLOUD_MANAGER_CONFIG };
}

export async function resolveCloudGeminiKey(prisma: PrismaClient): Promise<string> {
    const cfg = await loadCloudManagerConfig(prisma);
    if (cfg.geminiApiKey?.trim()) return cfg.geminiApiKey.trim();
    const social = await loadSocialConfig(prisma).catch(() => null);
    if (social?.geminiApiKey?.trim()) return social.geminiApiKey.trim();
    return String(process.env.GEMINI_API_KEY || '').trim();
}

export function maskKey(raw?: string): string {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    return clean.length > 10 ? `${clean.slice(0, 6)}...${clean.slice(-4)}` : '****';
}

export function redactReportForUser(report: any, actor: User) {
    const costAllowed = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    if (costAllowed || !report) return report;

    return {
        ...report,
        costAccessGranted: false,
        kpis: {
            ...report.kpis,
            estimatedRestockBudgetPaise: null,
            cashLockedInSlowStockPaise: null,
            unpaidSupplierDuePaise: null,
        },
        restockPlan: Array.isArray(report.restockPlan)
            ? report.restockPlan.map((r: any) => ({
                  ...r,
                  unitCostPaise: null,
                  costSource: 'UNKNOWN',
                  estimatedBudgetPaise: null,
              }))
            : [],
        stopAndClearance: Array.isArray(report.stopAndClearance)
            ? report.stopAndClearance.map((s: any) => ({
                  ...s,
                  landedCostPaise: null,
                  costSource: 'UNKNOWN',
                  lockedCashPaise: null,
                  safeDiscount: s.safeDiscount
                      ? {
                            ...s.safeDiscount,
                            landedCostPaise: null,
                            costSource: 'UNKNOWN',
                            floorPricePaise: null,
                            maxSafeDiscountPercent: null,
                            recommendedDiscountPercent: null,
                            recommendedPricePaise: null,
                            currentUnitMarginPaise: null,
                            discountedUnitMarginPaise: null,
                            canDiscountSafely: false,
                            warning: 'Cost-price permission is required to view safe discount margins.',
                        }
                      : null,
              }))
            : [],
        safeDiscounts: Array.isArray(report.safeDiscounts)
            ? report.safeDiscounts.map((d: any) => ({
                  ...d,
                  landedCostPaise: null,
                  costSource: 'UNKNOWN',
                  floorPricePaise: null,
                  maxSafeDiscountPercent: null,
                  recommendedDiscountPercent: null,
                  recommendedPricePaise: null,
                  currentUnitMarginPaise: null,
                  discountedUnitMarginPaise: null,
                  canDiscountSafely: false,
                  warning: 'Cost-price permission is required to view safe discount margins.',
              }))
            : [],
        storeHealth: Array.isArray(report.storeHealth)
            ? report.storeHealth.filter((l: any) => l.category !== 'MARGIN_ALERT' && l.category !== 'SUPPLIER_DUE')
            : [],
        operationsSummary: report.operationsSummary
            ? {
                  ...report.operationsSummary,
                  suppliers: Array.isArray(report.operationsSummary.suppliers)
                      ? report.operationsSummary.suppliers.map((s: any) => ({
                            ...s,
                            totalPurchasedPaise: null,
                            paidPaise: null,
                            duePaise: null,
                        }))
                      : [],
                  recentPurchases: Array.isArray(report.operationsSummary.recentPurchases)
                      ? report.operationsSummary.recentPurchases.map((p: any) => ({
                            ...p,
                            totalPaise: null,
                            paidPaise: null,
                            duePaise: null,
                        }))
                      : [],
              }
            : undefined,
        dataConfidence: {
            ...report.dataConfidence,
            unknownCostVariants: 0,
        },
        ...(report.inventoryIntelligence
            ? {
                  inventoryIntelligence: {
                      ...report.inventoryIntelligence,
                      totalCostValuePaise: null,
                      ageingCohorts: Array.isArray(report.inventoryIntelligence.ageingCohorts)
                          ? report.inventoryIntelligence.ageingCohorts.map((c: any) => ({ ...c, costValuePaise: null }))
                          : [],
                      categories: Array.isArray(report.inventoryIntelligence.categories)
                          ? report.inventoryIntelligence.categories.map((c: any) => ({ ...c, stockCostPaise: null }))
                          : [],
                      gatingByVariantId: report.inventoryIntelligence.gatingByVariantId
                          ? Object.fromEntries(
                                Object.entries(report.inventoryIntelligence.gatingByVariantId).map(([k, v]: [string, any]) => [
                                    k,
                                    { ...v, costConfidence: 'UNKNOWN' },
                                ])
                            )
                          : {},
                  },
              }
            : {}),
    };
}

function buildCloudSafeDiscount(params: {
    variantId: string;
    productId: string;
    name: string;
    category: string;
    size: string | null;
    color: string | null;
    barcode: string;
    stock: number;
    mrpPaise: number;
    currentSellingPaise: number;
    landedCostPaise: number | null;
    taxRate: number;
    config: CloudManagerConfig;
    costAccessGranted: boolean;
}) {
    const minMargin = Math.max(0, Math.min(60, params.config.minGrossMarginPercent || 15));
    const taxRate = Math.max(0, params.taxRate || 5);
    const basisNote = params.config.includeTaxInFloorCheck
        ? `Protects catalogue cost + ${taxRate}% GST buffer + ${minMargin}% min gross margin`
        : `Protects catalogue cost + ${minMargin}% min gross margin`;

    if (!params.costAccessGranted || !params.landedCostPaise || params.landedCostPaise <= 0 || params.currentSellingPaise <= 0) {
        return {
            variantId: params.variantId,
            productId: params.productId,
            name: params.name,
            category: params.category,
            size: params.size,
            color: params.color,
            barcode: params.barcode,
            stock: params.stock,
            mrpPaise: params.mrpPaise,
            currentSellingPaise: params.currentSellingPaise,
            landedCostPaise: params.costAccessGranted ? params.landedCostPaise : null,
            costSource: params.costAccessGranted && params.landedCostPaise ? 'CATALOGUE' : 'UNKNOWN',
            taxRate,
            minMarginPercent: minMargin,
            floorPricePaise: null,
            maxSafeDiscountPercent: null,
            recommendedDiscountPercent: null,
            recommendedPricePaise: null,
            currentUnitMarginPaise: null,
            discountedUnitMarginPaise: null,
            estimatedCashUnlockPaise: params.currentSellingPaise * params.stock,
            canDiscountSafely: false,
            basisNote,
            warning: !params.costAccessGranted
                ? 'Cost-price permission required.'
                : 'Cost price missing — update product cost or sync Shop PC.',
        };
    }

    const denom = Math.max(0.1, 1 - minMargin / 100);
    const floorNet = Math.ceil(params.landedCostPaise / denom);
    const floorRaw = params.config.includeTaxInFloorCheck ? Math.ceil(floorNet * (1 + taxRate / 100)) : floorNet;
    const floorPricePaise = Math.max(100, Math.round(floorRaw / 100) * 100);
    const currentNet = params.config.includeTaxInFloorCheck
        ? Math.round(params.currentSellingPaise / (1 + taxRate / 100))
        : params.currentSellingPaise;
    const currentUnitMarginPaise = currentNet - params.landedCostPaise;

    if (params.currentSellingPaise <= floorPricePaise) {
        return {
            variantId: params.variantId,
            productId: params.productId,
            name: params.name,
            category: params.category,
            size: params.size,
            color: params.color,
            barcode: params.barcode,
            stock: params.stock,
            mrpPaise: params.mrpPaise,
            currentSellingPaise: params.currentSellingPaise,
            landedCostPaise: params.landedCostPaise,
            costSource: 'CATALOGUE',
            taxRate,
            minMarginPercent: minMargin,
            floorPricePaise,
            maxSafeDiscountPercent: 0,
            recommendedDiscountPercent: 0,
            recommendedPricePaise: params.currentSellingPaise,
            currentUnitMarginPaise,
            discountedUnitMarginPaise: currentUnitMarginPaise,
            estimatedCashUnlockPaise: params.currentSellingPaise * params.stock,
            canDiscountSafely: false,
            basisNote,
            warning: 'Selling price is already near or below your minimum margin floor.',
        };
    }

    const maxSafeDiscountPercent = Math.max(
        0,
        Math.floor(((params.currentSellingPaise - floorPricePaise) / params.currentSellingPaise) * 1000) / 10
    );
    const recPct =
        [20, 15, 10, 5].find((s) => s <= maxSafeDiscountPercent) ?? Math.floor(maxSafeDiscountPercent);
    const recPrice = Math.max(
        floorPricePaise,
        Math.round((params.currentSellingPaise * (1 - recPct / 100)) / 100) * 100
    );
    const recNet = params.config.includeTaxInFloorCheck ? Math.round(recPrice / (1 + taxRate / 100)) : recPrice;

    return {
        variantId: params.variantId,
        productId: params.productId,
        name: params.name,
        category: params.category,
        size: params.size,
        color: params.color,
        barcode: params.barcode,
        stock: params.stock,
        mrpPaise: params.mrpPaise,
        currentSellingPaise: params.currentSellingPaise,
        landedCostPaise: params.landedCostPaise,
        costSource: 'CATALOGUE',
        taxRate,
        minMarginPercent: minMargin,
        floorPricePaise,
        maxSafeDiscountPercent,
        recommendedDiscountPercent: recPct,
        recommendedPricePaise: recPrice,
        currentUnitMarginPaise,
        discountedUnitMarginPaise: recNet - params.landedCostPaise,
        estimatedCashUnlockPaise: recPrice * params.stock,
        canDiscountSafely: maxSafeDiscountPercent >= 3,
        basisNote,
        warning: null,
    };
}

export async function buildCloudFallbackReport(prisma: PrismaClient, actor: User) {
    const now = new Date();
    const today = istDay(now);
    const throughDate = shiftIstDay(today, -1);
    const d28 = shiftIstDay(today, -28);
    const d56 = shiftIstDay(today, -56);
    const d60 = shiftIstDay(today, -60);
    const begin = new Date(`${shiftIstDay(today, -120)}T00:00:00+05:30`);

    const config = await loadCloudManagerConfig(prisma);
    const costAccess = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const geminiKey = await resolveCloudGeminiKey(prisma);

    let ideasState: { statuses: Record<string, string>; customIdeas: any[]; lastIdeaRefreshAt: string | null } = {
        statuses: {},
        customIdeas: [],
        lastIdeaRefreshAt: null,
    };
    try {
        const sRow = await prisma.setting.findUnique({ where: { key: AI_MANAGER_IDEAS_STATE_KEY } });
        if (sRow?.value) ideasState = { ...ideasState, ...JSON.parse(sRow.value) };
    } catch {
        // ignore
    }

    const [products, sales, refunds, registers, waMessages, garmentProfiles] = await Promise.all([
        prisma.product.findMany({
            where: { isActive: true },
            include: {
                category: true,
                variants: { where: { isActive: true } },
            },
        }),
        prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                isHistorical: false,
                OR: [{ actualSaleDate: { gte: begin } }, { actualSaleDate: null, createdAt: { gte: begin } }],
            },
            include: {
                user: { select: { name: true } },
                items: true,
                payments: true,
            },
        }),
        prisma.refund.findMany({
            where: { refundDate: { gte: begin }, invoice: { status: 'COMPLETED', isHistorical: false } },
            include: { items: true, invoice: { select: { billNo: true } } },
        }),
        prisma.cashRegister.findMany({ orderBy: { date: 'desc' }, take: 30 }),
        prisma.whatsAppMessage.findMany({
            where: { direction: 'INBOUND', type: 'text' },
            orderBy: { createdAt: 'desc' },
            take: 40,
            select: { body: true },
        }),
        ((prisma as any).productVariantGarmentProfile?.findMany?.().catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
    ]);

    const profileByVariant = new Map<string, any>();
    for (const gp of garmentProfiles) {
        if (gp?.variantId) profileByVariant.set(gp.variantId, gp);
    }

    const sold28 = new Map<string, number>();
    const prev28Sold = new Map<string, number>();
    const sold60 = new Map<string, number>();
    const rev60 = new Map<string, number>();
    const ret60 = new Map<string, number>();
    const lastSold = new Map<string, string>();
    let recent28Paise = 0;
    let prev28Paise = 0;
    let totalBills60 = 0;
    let totalRev60 = 0;
    let upiPaise = 0;
    let cashPaise = 0;
    let payTotal = 0;
    const hourStats = new Map<number, { bills: number; revenuePaise: number }>();
    const wdayStats = new Map<number, { bills: number; revenuePaise: number }>();
    const highDiscounts: any[] = [];

    for (const s of sales) {
        if (isDemo(s.billNo)) continue;
        const dt = new Date(s.actualSaleDate || s.createdAt);
        const day = istDay(dt);
        const rev = paise(s.grandTotal);
        if (day >= d28 && day < today) recent28Paise += rev;
        else if (day >= d56 && day < d28) prev28Paise += rev;
        if (day >= d60) {
            totalBills60++;
            totalRev60 += rev;
            const ist = new Date(dt.getTime() + IST_OFFSET_MS);
            const h = ist.getUTCHours();
            const w = ist.getUTCDay();
            const hs = hourStats.get(h) || { bills: 0, revenuePaise: 0 };
            hs.bills++;
            hs.revenuePaise += rev;
            hourStats.set(h, hs);
            const ws = wdayStats.get(w) || { bills: 0, revenuePaise: 0 };
            ws.bills++;
            ws.revenuePaise += rev;
            wdayStats.set(w, ws);

            for (const p of s.payments) {
                const amt = paise(p.amount);
                payTotal += amt;
                if (p.paymentMode === 'UPI') upiPaise += amt;
                else if (p.paymentMode === 'CASH') cashPaise += amt;
            }
            const disc = paise(s.discount);
            const sub = Math.max(1, paise(s.subtotal || s.grandTotal + s.discount));
            const pct = Math.max(s.discountPercent || 0, (disc / sub) * 100);
            if (pct >= config.highBillDiscountPercent && disc >= 5000) {
                highDiscounts.push({ billNo: s.billNo, date: day, cashier: s.user?.name || 'Staff', pct: Math.round(pct), disc });
            }
        }
        for (const item of s.items) {
            const prev = lastSold.get(item.variantId);
            if (!prev || day > prev) lastSold.set(item.variantId, day);
            if (day >= d28 && day < today) sold28.set(item.variantId, (sold28.get(item.variantId) || 0) + item.quantity);
            else if (day >= d56 && day < d28) prev28Sold.set(item.variantId, (prev28Sold.get(item.variantId) || 0) + item.quantity);
            if (day >= d60) {
                sold60.set(item.variantId, (sold60.get(item.variantId) || 0) + item.quantity);
                rev60.set(item.variantId, (rev60.get(item.variantId) || 0) + paise(Number(item.total || 0)));
            }
        }
    }

    for (const r of refunds) {
        if (isDemo(r.invoice?.billNo)) continue;
        const day = istDay(new Date(r.refundDate));
        for (const item of r.items) {
            if (day >= d28 && day < today) sold28.set(item.variantId, (sold28.get(item.variantId) || 0) - item.quantity);
            else if (day >= d56 && day < d28) prev28Sold.set(item.variantId, (prev28Sold.get(item.variantId) || 0) - item.quantity);
            if (day >= d60) {
                sold60.set(item.variantId, (sold60.get(item.variantId) || 0) - item.quantity);
                ret60.set(item.variantId, (ret60.get(item.variantId) || 0) + item.quantity);
            }
        }
    }

    const intelVariants: VariantIntelligenceInput[] = [];
    const intelStats: Record<string, VariantWindowStats> = {};
    for (const p of products) {
        const cat = p.category?.name || 'Apparel';
        if (isDemo(p.name) || isDemo(cat)) continue;
        for (const v of p.variants as any[]) {
            const gp = profileByVariant.get(v.id);
            const hasLastCost = v.lastPurchaseUnitCost != null && Number(v.lastPurchaseUnitCost) > 0;
            const resolvedCostRupees = hasLastCost ? Number(v.lastPurchaseUnitCost) : Number(v.costPrice || 0);
            const rawSource = hasLastCost ? 'LAST_PURCHASE' : Number(v.costPrice || 0) > 0 ? 'CATALOGUE' : 'UNKNOWN';
            intelVariants.push({
                id: v.id,
                productId: p.id,
                productName: p.name,
                categoryName: cat,
                sku: v.sku,
                barcode: v.barcode,
                size: v.size ?? null,
                color: v.color ?? null,
                brand: gp?.brand ?? null,
                fabric: gp?.fabric ?? null,
                sellingPricePaise: paise(v.sellingPrice),
                mrpPaise: paise(v.mrp || v.sellingPrice),
                resolvedCostPaise: costAccess && resolvedCostRupees > 0 ? paise(resolvedCostRupees) : null,
                costSource: costAccess ? (rawSource as any) : 'UNKNOWN',
                stock: Number(v.stock || 0),
                minStock: Number(v.minStock || 5),
                isActive: Boolean(v.isActive),
                isPrepared: Boolean(v.isPrepared || gp?.isPrepared),
                isTracked: Boolean(v.isTracked),
                createdAt: v.createdAt ? new Date(v.createdAt).toISOString() : null,
            });
            intelStats[v.id] = {
                net28: sold28.get(v.id) || 0,
                prev28: prev28Sold.get(v.id) || 0,
                net60: sold60.get(v.id) || 0,
                returned60: ret60.get(v.id) || 0,
                revenue60Paise: rev60.get(v.id) || 0,
                lastSoldDay: lastSold.get(v.id) || null,
            };
        }
    }

    const inventoryIntelligence = analyzeInventoryIntelligence({
        todayIsoDate: today,
        costAccessGranted: costAccess,
        deadStockDays: config.deadStockDays,
        slowStockDays: config.slowStockDays,
        variants: intelVariants,
        variantStats: intelStats,
    });

    const restockPlan: any[] = [];
    const stopAndClearance: any[] = [];
    const safeDiscounts: any[] = [];
    const targetDays = config.leadTimeDays + config.bufferDays;

    const allNames: string[] = [];
    const allCats: string[] = [];

    for (const p of products) {
        const cat = p.category?.name || 'Apparel';
        if (isDemo(p.name) || isDemo(cat)) continue;
        allNames.push(p.name);
        allCats.push(cat);
        for (const v of p.variants as any[]) {
            if (v.isPrepared || profileByVariant.get(v.id)?.isPrepared) continue;
            const n28 = sold28.get(v.id) || 0;
            const n60 = sold60.get(v.id) || 0;
            const rate = n28 > 0 ? n28 / 28 : n60 > 2 ? n60 / 60 : 0;
            const cover = rate > 0 && v.stock >= 0 ? Math.floor(v.stock / rate) : null;
            const effectiveUnit = v.lastPurchaseUnitCost > 0 ? Number(v.lastPurchaseUnitCost) : Number(v.costPrice || 0);
            const costP = costAccess && effectiveUnit > 0 ? paise(effectiveUnit) : null;
            const gate = inventoryIntelligence.gatingByVariantId[v.id];
            const gateAllowed = !gate || gate.decision === 'ALLOW_REORDER';

            if (gateAllowed && v.stock >= 0 && (n28 >= 2 || n60 >= 4) && ((cover !== null && cover <= config.leadTimeDays + 10) || v.stock <= Math.max(1, v.minStock))) {
                const qty = Math.max(1, Math.ceil(rate * targetDays) - v.stock);
                restockPlan.push({
                    variantId: v.id,
                    productId: p.id,
                    name: p.name,
                    category: cat,
                    size: v.size ?? null,
                    color: v.color ?? null,
                    barcode: v.barcode,
                    sku: v.sku,
                    currentStock: v.stock,
                    minStock: v.minStock,
                    netUnits28: n28,
                    netUnits60: n60,
                    daysCover: cover,
                    suggestedQty: qty,
                    sellingPricePaise: paise(v.sellingPrice),
                    unitCostPaise: costP,
                    costSource: costP ? (v.lastPurchaseUnitCost > 0 ? 'LAST_PURCHASE' : 'CATALOGUE') : 'UNKNOWN',
                    estimatedBudgetPaise: costP ? costP * qty : null,
                    lastSupplier: v.lastSupplierName ?? null,
                    stockTrust: v.isTracked ? 'AUDITED' : 'LEGACY',
                    urgency: v.stock === 0 || (cover !== null && cover <= config.leadTimeDays) ? 'CRITICAL' : 'SOON',
                    reason: v.stock === 0 ? `Out of stock (${n28} sold in 28d).` : `Only ${cover ?? 0} days cover left.`,
                });
            }

            const lastDay = lastSold.get(v.id) || istDay(new Date(v.createdAt));
            const daysUnsold = daysBetween(lastDay, today);
            if (v.stock > 0 && daysUnsold >= config.slowStockDays && n28 <= 0) {
                const isDead = daysUnsold >= config.deadStockDays && n60 <= 0;
                const sd = buildCloudSafeDiscount({
                    variantId: v.id,
                    productId: p.id,
                    name: p.name,
                    category: cat,
                    size: v.size ?? null,
                    color: v.color ?? null,
                    barcode: v.barcode,
                    stock: v.stock,
                    mrpPaise: paise(v.mrp),
                    currentSellingPaise: paise(v.sellingPrice),
                    landedCostPaise: costP,
                    taxRate: p.taxRate,
                    config,
                    costAccessGranted: costAccess,
                });
                safeDiscounts.push(sd);
                stopAndClearance.push({
                    variantId: v.id,
                    productId: p.id,
                    name: p.name,
                    category: cat,
                    size: v.size ?? null,
                    color: v.color ?? null,
                    barcode: v.barcode,
                    stock: v.stock,
                    mrpPaise: paise(v.mrp),
                    sellingPricePaise: paise(v.sellingPrice),
                    landedCostPaise: costP,
                    costSource: costP ? 'CATALOGUE' : 'UNKNOWN',
                    lockedCashPaise: costP ? costP * v.stock : null,
                    daysSinceLastSale: daysUnsold,
                    oldestLotAgeDays: null,
                    unitsSold60: n60,
                    returnedUnits60: ret60.get(v.id) || 0,
                    returnRatePercent: null,
                    stockTrust: 'LEGACY',
                    issueType: isDead ? 'DEAD_STOCK' : 'SLOW_MOVING',
                    recommendation: isDead && v.stock < 5 ? 'STOP_REORDER' : 'CLEARANCE_DISCOUNT',
                    reason: `${v.stock} pcs unsold for ${daysUnsold} days.`,
                    safeDiscount: sd,
                });
            }
        }
    }

    const storeHealth: any[] = [];
    if (highDiscounts.length > 0) {
        const leakP = highDiscounts.reduce((s, d) => s + d.disc, 0);
        storeHealth.push({
            id: 'leak-high-discounts',
            severity: leakP >= 200000 ? 'HIGH' : 'MEDIUM',
            category: 'DISCOUNT_LEAK',
            title: `${highDiscounts.length} High-Discount Bills in 60 Days`,
            plainEnglishSummary: `${inr(leakP)} discounted heavily at the counter.`,
            impactPaise: leakP,
            evidence: highDiscounts.slice(0, 3).map((d) => `#${d.billNo} (${d.date}) · ${d.cashier} gave ${d.pct}%`),
            suggestedFix: 'Review cashier max discount limits in Access / Permissions.',
            deepLink: '/permissions',
        });
    }
    const openRegs = registers.filter((r) => r.status === 'OPEN' && r.date < today);
    if (openRegs.length > 0) {
        storeHealth.push({
            id: 'leak-cash-drawer',
            severity: 'HIGH',
            category: 'CASH_DRAWER',
            title: `${openRegs.length} Unclosed Past Register(s)`,
            plainEnglishSummary: `Open register(s): ${openRegs.map((r) => r.date).join(', ')}.`,
            impactPaise: null,
            evidence: openRegs.map((r) => `Open: ${r.date}`),
            suggestedFix: 'Close pending cash drawer registers on the Shop PC.',
            deepLink: '/cash-drawer',
        });
    }

    // Minimal proactive cloud ideas fallback (Desktop snapshot carries full Opportunity Radar when synced)
    const corpus = [...allNames, ...allCats].join(' ').toLowerCase();
    const waCorpus = waMessages.map((m) => m.body).join(' ').toLowerCase();
    const proactiveIdeas: any[] = [...(ideasState.customIdeas || [])];
    if (!corpus.includes('balaclava') && !corpus.includes('beanie')) {
        proactiveIdeas.push({
            id: 'idea-balaclava-rider-pack',
            source: 'SEASONAL_GAP',
            title: 'Trial Stock: Rider Balaclavas, Caps & Winter Neck Warmers',
            category: 'Accessories / Winter Gear',
            neverStockedBefore: true,
            whyNow: 'Zero winter/rider headgear is stocked right now; early-morning/night bike commuters buy balaclavas as quick counter add-ons.',
            suggestedTrialQty: 24,
            suggestedCostRangeRupees: '₹90 – ₹140 / pc',
            suggestedPriceRangeRupees: '₹249 – ₹349 / pc',
            estimatedBudgetPaise: 276000,
            expectedMarginPercent: 54,
            actionSteps: ['Bring 24 mixed pieces near the billing counter.', 'Post a quick reel on Instagram.'],
            status: (ideasState.statuses['idea-balaclava-rider-pack'] as any) || 'NEW',
        });
    }
    if (!corpus.includes('socks') || !corpus.includes('belt')) {
        proactiveIdeas.push({
            id: 'idea-counter-impulse-packs',
            source: 'OPPORTUNITY_RADAR',
            title: 'Add High-Margin Checkout Impulse Packs (Socks, Belts & Wallets)',
            category: 'Counter Accessories',
            neverStockedBefore: true,
            whyNow: 'Sub-₹399 impulse accessories next to the cash counter lift average bill value with minimal shelf space.',
            suggestedTrialQty: 30,
            suggestedCostRangeRupees: '₹80 – ₹160 / pack',
            suggestedPriceRangeRupees: '₹199 – ₹399 / pack',
            estimatedBudgetPaise: 360000,
            expectedMarginPercent: 52,
            actionSteps: ['Place 3-pack cotton socks & belts near the counter.'],
            status: (ideasState.statuses['idea-counter-impulse-packs'] as any) || 'NEW',
        });
    }
    if (waCorpus.includes('cargo') || waCorpus.includes('linen')) {
        proactiveIdeas.push({
            id: 'idea-wa-demand-cloud',
            source: 'WHATSAPP_DEMAND',
            title: 'WhatsApp Shoppers Asked for Linen & Cargo Styles',
            category: 'In-Demand Styles',
            neverStockedBefore: true,
            whyNow: 'Recent WhatsApp customer chats mentioned linen or cargo fits — check WA Inbox and stock a small 12-pc batch.',
            suggestedTrialQty: 12,
            suggestedCostRangeRupees: '₹450 – ₹720 / pc',
            suggestedPriceRangeRupees: '₹899 – ₹1,399 / pc',
            estimatedBudgetPaise: 660000,
            expectedMarginPercent: 40,
            actionSteps: ['Inspect WA Inbox queries and message interested buyers once stocked.'],
            status: (ideasState.statuses['idea-wa-demand-cloud'] as any) || 'NEW',
        });
    }

    const bestHour = [...hourStats.entries()].sort((a, b) => b[1].revenuePaise - a[1].revenuePaise)[0];
    const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const bestWday = [...wdayStats.entries()].sort((a, b) => b[1].revenuePaise - a[1].revenuePaise)[0];
    const quietWday = [...wdayStats.entries()].sort((a, b) => a[1].revenuePaise - b[1].revenuePaise)[0];

    const salesChangePercent =
        prev28Paise > 0 ? Math.round(((recent28Paise - prev28Paise) / prev28Paise) * 1000) / 10 : null;
    const cashUnlockPotentialPaise = safeDiscounts
        .filter((d) => d.canDiscountSafely)
        .reduce((s, d) => s + d.estimatedCashUnlockPaise, 0);

    const topActions: any[] = [];
    if (restockPlan.length > 0) {
        topActions.push({
            id: 'action-restock-top',
            rank: 1,
            kind: 'RESTOCK_BATCH',
            urgency: 'TODAY',
            title: `Reorder ${restockPlan.slice(0, 6).reduce((s, r) => s + r.suggestedQty, 0)} pcs across ${Math.min(6, restockPlan.length)} fast-selling items`,
            whyItMatters: restockPlan[0].reason,
            impactLabel: `${Math.min(6, restockPlan.length)} items`,
            actionLabel: 'Review Restock List',
            payload: { variantIds: restockPlan.slice(0, 6).map((r) => r.variantId) },
        });
    }
    const safeDisc = stopAndClearance.find((s) => s.safeDiscount?.canDiscountSafely);
    if (safeDisc) {
        topActions.push({
            id: `action-discount-${safeDisc.variantId}`,
            rank: 2,
            kind: 'APPLY_CLEARANCE_DISCOUNT',
            urgency: 'TODAY',
            title: `Give ${safeDisc.safeDiscount.recommendedDiscountPercent}% safe discount on "${safeDisc.name}"`,
            whyItMatters: `${safeDisc.reason} Safe floor ${inr(safeDisc.safeDiscount.floorPricePaise)}.`,
            impactLabel: `Unlocks ${inr(safeDisc.safeDiscount.estimatedCashUnlockPaise)}`,
            actionLabel: 'Approve Discount for Shop PC',
            payload: { variantId: safeDisc.variantId },
        });
    }
    if (proactiveIdeas[0]) {
        topActions.push({
            id: `action-idea-${proactiveIdeas[0].id}`,
            rank: 3,
            kind: 'TRY_NEW_IDEA',
            urgency: 'OPPORTUNITY',
            title: proactiveIdeas[0].title,
            whyItMatters: proactiveIdeas[0].whyNow,
            impactLabel: `Trial ${inr(proactiveIdeas[0].estimatedBudgetPaise)}`,
            actionLabel: 'Inspect Idea',
            payload: { ideaId: proactiveIdeas[0].id },
        });
    }

    return {
        sourceBasis: 'CLOUD_LIVE_ESTIMATE',
        sourceNote: 'Cloud Live Estimate from synced sales & catalogue. Sync the Shop PC to include FIFO purchase lot ages, supplier dues, and audited stock flags.',
        generatedAt: now.toISOString(),
        throughDate,
        costAccessGranted: costAccess,
        config: { ...config, geminiApiKey: '' },
        headlineBrief:
            topActions.length > 0
                ? `Cloud Estimate: ${restockPlan.length} restock checks, ${stopAndClearance.length} slow items, plus ${proactiveIdeas.length} growth ideas.`
                : 'Cloud data looks balanced. Sync Shop PC for full FIFO purchase & expense insights.',
        kpis: {
            recentSales28Paise: recent28Paise,
            salesChangePercent,
            totalRestockItems: restockPlan.length,
            estimatedRestockBudgetPaise: costAccess
                ? restockPlan.reduce((s, r) => s + (r.estimatedBudgetPaise || 0), 0)
                : null,
            deadOrSlowCount: stopAndClearance.length,
            cashLockedInSlowStockPaise: costAccess
                ? stopAndClearance.reduce((s, i) => s + (i.lockedCashPaise || 0), 0)
                : null,
            safeDiscountCandidates: safeDiscounts.filter((d) => d.canDiscountSafely).length,
            cashUnlockPotentialPaise,
            highSeverityLeaks: storeHealth.filter((l) => l.severity === 'HIGH').length,
            unpaidSupplierDuePaise: null,
            proactiveIdeasCount: proactiveIdeas.filter((i) => i.status !== 'DISMISSED').length,
        },
        topActions,
        restockPlan: restockPlan.slice(0, 80),
        stopAndClearance: stopAndClearance.slice(0, 80),
        safeDiscounts: safeDiscounts.slice(0, 80),
        storeHealth,
        peakTiming: {
            bestWeekday: bestWday ? WEEKDAYS[bestWday[0]] : null,
            quietestWeekday: quietWday && quietWday[0] !== bestWday?.[0] ? WEEKDAYS[quietWday[0]] : null,
            peakHourWindow: bestHour
                ? `${bestHour[0] === 0 ? 12 : bestHour[0] > 12 ? bestHour[0] - 12 : bestHour[0]}:00 ${bestHour[0] >= 12 ? 'PM' : 'AM'}`
                : null,
            avgBillPaise: totalBills60 > 0 ? Math.round(totalRev60 / totalBills60) : null,
            upiSharePercent: payTotal > 0 ? Math.round((upiPaise / payTotal) * 100) : null,
            cashSharePercent: payTotal > 0 ? Math.round((cashPaise / payTotal) * 100) : null,
            repeatCustomerSharePercent: null,
            hourlyDistribution: [...hourStats.entries()].sort(([a], [b]) => a - b).map(([h, v]) => ({
                hourLabel: `${h === 0 ? 12 : h > 12 ? h - 12 : h}${h >= 12 ? 'PM' : 'AM'}`,
                bills: v.bills,
                revenuePaise: v.revenuePaise,
            })),
            weekdayDistribution: [...wdayStats.entries()].sort(([a], [b]) => a - b).map(([w, v]) => ({
                weekday: WEEKDAYS[w],
                bills: v.bills,
                revenuePaise: v.revenuePaise,
            })),
            operationalAdvice: [],
        },
        proactiveIdeas,
        dataConfidence: {
            auditedVariants: 0,
            legacyVariants: products.reduce((s, p) => s + p.variants.length, 0),
            unknownCostVariants: 0,
            unclassifiedExpensesCount: 0,
            unresolvedExchangeBills: 0,
            notes: ['Running on Cloud Live Estimate — run Sync Now on Shop PC for full audited & FIFO lot insights.'],
        },
        aiStatus: {
            geminiConfigured: Boolean(geminiKey),
            lastIdeaRefreshAt: ideasState.lastIdeaRefreshAt,
        },
        inventoryIntelligence,
    };
}

export async function getCloudManagerOverview(prisma: PrismaClient, actor: User) {
    const shopId = getShopId();
    const nowMs = Date.now();
    let prismaCache = overviewCacheByPrisma.get(prisma as any);
    if (!prismaCache) {
        prismaCache = new Map();
        overviewCacheByPrisma.set(prisma as any, prismaCache);
    }

    const hit = prismaCache.get(shopId);
    let base: { rawReport: any; syncedAt: string | null } | null =
        hit && hit.epoch === overviewCacheEpoch && hit.expiresAt > nowMs
            ? { rawReport: hit.rawReport, syncedAt: hit.syncedAt }
            : null;

    if (!base) {
        let inflightMap = inFlightOverviewByPrisma.get(prisma as any);
        if (!inflightMap) {
            inflightMap = new Map();
            inFlightOverviewByPrisma.set(prisma as any, inflightMap);
        }
        let pending = inflightMap.get(shopId);
        if (!pending) {
            const loadEpoch = overviewCacheEpoch;
            pending = (async () => {
                const snap = await prisma.storeManagerSnapshot.findUnique({ where: { shopId } });
                const twentyFourHoursAgo = Date.now() - 24 * 60 * 60 * 1000;
                let rawReport: any = null;
                if (snap && snap.syncedAt.getTime() >= twentyFourHoursAgo) {
                    try {
                        rawReport = JSON.parse(snap.reportJson);
                    } catch {
                        rawReport = null;
                    }
                }
                if (!rawReport) {
                    const privilegedForCache: User = { ...actor, role: 'ADMIN', permViewCostPrice: true };
                    rawReport = await buildCloudFallbackReport(prisma, privilegedForCache);
                }
                const loaded = { rawReport, syncedAt: snap?.syncedAt?.toISOString() || null };
                if (loadEpoch === overviewCacheEpoch) {
                    prismaCache!.set(shopId, {
                        epoch: loadEpoch,
                        expiresAt: Date.now() + OVERVIEW_CACHE_TTL_MS,
                        ...loaded,
                    });
                }
                return loaded;
            })();
            inflightMap.set(shopId, pending);
        }
        try {
            base = await pending;
        } finally {
            inflightMap.delete(shopId);
        }
    }

    const directives = await prisma.managerDirective.findMany({
        where: { shopId },
        orderBy: { createdAt: 'desc' },
        take: 15,
    });

    return {
        report: redactReportForUser(base.rawReport, actor),
        syncedAt: base.syncedAt,
        directives,
    };
}

export async function askCloudManager(
    prisma: PrismaClient,
    actor: User,
    question: string,
    history: any[] = [],
    overrideReport?: any
) {
    const report = overrideReport
        ? redactReportForUser(overrideReport, actor)
        : (await getCloudManagerOverview(prisma, actor)).report;

    const apiKey = await resolveCloudGeminiKey(prisma);
    if (apiKey) {
        try {
            const prompt = `You are the practical AI Store Manager for ${report.config?.storeNiche || 'Zain Gents Palace'} in ${report.config?.storeCity || 'Nileshwar, Kerala'}.
Give plain-English, actionable advice with Indian Rupees (₹), item names, and clear bullet points. Never invent data. If costAccessGranted is false, do NOT guess or show costs or margins.

STORE SNAPSHOT:
${JSON.stringify({
    throughDate: report.throughDate,
    costAccessGranted: report.costAccessGranted,
    kpis: report.kpis,
    topRestock: (report.restockPlan || []).slice(0, 10),
    slowAndStop: (report.stopAndClearance || []).slice(0, 10),
    storeHealth: (report.storeHealth || []).slice(0, 8),
    peakTiming: report.peakTiming,
    proactiveIdeas: (report.proactiveIdeas || []).slice(0, 5),
})}

RECENT CHAT:
${(history || []).slice(-6).map((m: any) => `${m.role === 'user' ? 'Owner' : 'AI Manager'}: ${m.text}`).join('\n') || '(none)'}

OWNER QUESTION: "${question}"

Return JSON only:
{"text": "clear plain-English answer (max 220 words)", "highlights": ["short highlight 1", "short highlight 2"]}`;

            const raw = await callGeminiText(apiKey, prompt, 0.35);
            const parsed = parseGeminiJson<{ text?: string; highlights?: string[] }>(raw);
            if (parsed?.text?.trim()) {
                return {
                    text: parsed.text.trim(),
                    mode: 'GEMINI' as const,
                    highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 4).map(String) : [],
                };
            }
        } catch {
            // Fall through to deterministic cloud response
        }
    }

    // Deterministic offline/fallback response
    const q = question.toLowerCase();
    const parts: string[] = [];
    const budgetRupeesMatch = q.match(/(?:rs\.?|inr|₹)?\s*([\d,]{4,7})\s*(?:budget|rupees|rs|to spend|split|allocate)?/i);
    if (/(budget|split|allocate|allocation)/i.test(q) && budgetRupeesMatch && report.costAccessGranted) {
        const budgetRupees = Number(budgetRupeesMatch[1].replace(/,/g, ''));
        if (Number.isFinite(budgetRupees) && budgetRupees >= 1000) {
            const alloc = allocateBuyingBudget({
                confirmedBudgetPaise: Math.round(budgetRupees * 100),
                restockCandidates: (report.restockPlan || []).map((r: any) => ({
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
                })),
                inventoryIntelligence: report.inventoryIntelligence,
                costAccessGranted: true,
            });
            parts.push(
                `Buying Budget Plan for ${inr(alloc.confirmedBudgetPaise)} (Reserve ${inr(alloc.reserveBufferPaise)}, Allocated ${inr(alloc.allocatedTotalPaise)}):`
            );
            for (const a of alloc.allocations.slice(0, 6)) {
                parts.push(`• ${a.name}${a.size ? ` (${a.size})` : ''}: ${a.qty} pcs @ ${inr(a.unitCostPaise)} = ${inr(a.allocatedPaise)}`);
            }
            return { text: parts.join('\n'), mode: 'OFFLINE_RULES' as const, highlights: [] };
        }
    }
    const looksLikePurchaseEval =
        (/(should i buy|should i purchase|evaluate quote|supplier quote|quotation)/i.test(q) ||
            (/(?:@|cost|rate|moq)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*\d+/i.test(q) && /(buy|purchase|quote|order|pcs|pieces)/i.test(q))) &&
        !/(discount|offer|clear|margin)/i.test(q);
    if (looksLikePurchaseEval) {
        const parsed = parseSupplierQuoteText(question);
        const categories = report.inventoryIntelligence?.categories || [];
        const matchedCat = categories.find((c: any) => q.includes(String(c.categoryName).toLowerCase()));
        const decision = evaluatePurchaseDecision({
            todayIsoDate: report.throughDate || istDay(new Date()),
            productName: parsed.productDescription || question.slice(0, 80),
            categoryName: matchedCat?.categoryName,
            quotationText: question,
            variants: [],
            variantStats: {},
            inventoryIntelligence: report.inventoryIntelligence,
            minGrossMarginPercent: report.config?.minGrossMarginPercent || 15,
            costAccessGranted: Boolean(report.costAccessGranted),
        });
        parts.push(`Purchase Verdict: ${decision.verdict} (Confidence: ${decision.confidence})`);
        parts.push(`• Recommended Qty: ${decision.recommendedQuantity} pcs${decision.expectedInvestmentPaise != null ? ` (${inr(decision.expectedInvestmentPaise)})` : ''}`);
        parts.push(`• Next Action: ${decision.recommendedNextAction}`);
        return { text: parts.join('\n'), mode: 'OFFLINE_RULES' as const, highlights: [] };
    }
    if (/(discount|offer|clear|margin)/i.test(q) && report.costAccessGranted) {
        const cands = (report.safeDiscounts || []).filter((d: any) => d.canDiscountSafely).slice(0, 5);
        parts.push(
            cands.length
                ? `Safe discounts protecting your ${report.config?.minGrossMarginPercent || 15}% margin:\n` +
                      cands
                          .map((d: any) => `• ${d.name}: give ${d.recommendedDiscountPercent}% off (${inr(d.currentSellingPaise)} → ${inr(d.recommendedPricePaise)}, floor ${inr(d.floorPricePaise)}).`)
                          .join('\n')
                : 'Margins are tight on slow stock — prefer bundle offers over flat percentage discounts.'
        );
    } else if (/(stock|restock|buy|order)/i.test(q) && !/(stop|dead)/i.test(q)) {
        const top = (report.restockPlan || []).slice(0, 5);
        parts.push(
            top.length
                ? `Top items to restock:\n` + top.map((r: any) => `• ${r.name}${r.size ? ` (${r.size})` : ''}: order ${r.suggestedQty} pcs (${r.reason})`).join('\n')
                : 'No urgent restock shortages right now.'
        );
    } else if (/(idea|new|balaclava|never)/i.test(q)) {
        const ideas = (report.proactiveIdeas || []).slice(0, 3);
        parts.push(
            ideas.map((i: any) => `• ${i.title} (Trial ~${inr(i.estimatedBudgetPaise)}): ${i.whyNow}`).join('\n')
        );
    } else {
        parts.push(report.headlineBrief || 'Here is your latest store overview.');
        for (const a of (report.topActions || []).slice(0, 4)) {
            parts.push(`${a.rank}. ${a.title} (${a.impactLabel}) — ${a.whyItMatters}`);
        }
    }
    return { text: parts.join('\n'), mode: 'OFFLINE_RULES' as const, highlights: [] };
}

export async function refreshCloudIdeas(prisma: PrismaClient, actor: User, overrideReport?: any) {
    const report = overrideReport
        ? redactReportForUser(overrideReport, actor)
        : (await getCloudManagerOverview(prisma, actor)).report;

    const apiKey = await resolveCloudGeminiKey(prisma);
    if (!apiKey) return report.proactiveIdeas || [];

    try {
        const prompt = `You are a practical retail merchandise manager for ${report.config?.storeNiche || 'Zain Gents Palace'} in ${report.config?.storeCity || 'Nileshwar, Kerala'}.
Suggest 3 brand-new, never-stocked-before product or store-improvement ideas (e.g., winter balaclavas, socks/belt counter combos, travel pouches, monsoon gear, extended sizes) relevant to ${report.throughDate}.
Return JSON array of 3 objects:
[{"title":"...","category":"...","whyNow":"...","suggestedTrialQty":15,"suggestedCostRangeRupees":"₹120 – ₹180 / pc","suggestedPriceRangeRupees":"₹299 – ₹399 / pc","estimatedBudgetRupees":2500,"expectedMarginPercent":45,"actionSteps":["Step 1","Step 2"]}]`;
        const raw = await callGeminiText(apiKey, prompt, 0.7);
        const parsed = parseGeminiJson<any[]>(raw);
        if (Array.isArray(parsed) && parsed.length) {
            const fresh = parsed.slice(0, 3).map((item, idx) => ({
                id: `gemini-cloud-${Date.now().toString(36)}-${idx}`,
                source: 'GEMINI_PITCH',
                title: String(item?.title || 'New Store Opportunity'),
                category: String(item?.category || 'New Category'),
                neverStockedBefore: true,
                whyNow: String(item?.whyNow || ''),
                suggestedTrialQty: Math.max(4, Math.round(Number(item?.suggestedTrialQty || 12))),
                suggestedCostRangeRupees: String(item?.suggestedCostRangeRupees || 'Check supplier'),
                suggestedPriceRangeRupees: String(item?.suggestedPriceRangeRupees || '₹399 – ₹799'),
                estimatedBudgetPaise: Math.max(500, Math.round(Number(item?.estimatedBudgetRupees || 3000))) * 100,
                expectedMarginPercent: Math.max(15, Math.min(75, Math.round(Number(item?.expectedMarginPercent || 35)))),
                actionSteps: Array.isArray(item?.actionSteps) ? item.actionSteps.slice(0, 3).map(String) : [],
                status: 'NEW',
            }));

            let state: any = { statuses: {}, customIdeas: [], lastIdeaRefreshAt: null };
            try {
                const row = await prisma.setting.findUnique({ where: { key: AI_MANAGER_IDEAS_STATE_KEY } });
                if (row?.value) state = { ...state, ...JSON.parse(row.value) };
            } catch {}
            state.customIdeas = [...fresh, ...(state.customIdeas || [])].slice(0, 6);
            state.lastIdeaRefreshAt = new Date().toISOString();
            await prisma.setting.upsert({
                where: { key: AI_MANAGER_IDEAS_STATE_KEY },
                update: { value: JSON.stringify(state) },
                create: { key: AI_MANAGER_IDEAS_STATE_KEY, value: JSON.stringify(state) },
            });
            return fresh;
        }
    } catch {
        // ignore
    }
    return report.proactiveIdeas || [];
}

export async function getCloudInventoryIntelligence(
    prisma: PrismaClient,
    actor: User
): Promise<InventoryIntelligenceSummary> {
    const overview = await getCloudManagerOverview(prisma, actor);
    if (overview?.report?.inventoryIntelligence) {
        return overview.report.inventoryIntelligence as InventoryIntelligenceSummary;
    }
    const fallback = await buildCloudFallbackReport(prisma, actor);
    return (fallback as any).inventoryIntelligence as InventoryIntelligenceSummary;
}

export async function allocateCloudBuyingBudget(
    prisma: PrismaClient,
    actor: User,
    input: {
        confirmedBudgetPaise: number | null | undefined;
        reserveBufferPercent?: number;
        maxSingleCategorySharePercent?: number;
        trialCandidates?: BudgetTrialCandidate[];
    }
): Promise<BudgetAllocationResult> {
    const overview = await getCloudManagerOverview(prisma, actor);
    const report = overview.report;
    const restockCandidates: BudgetRestockCandidate[] = (report.restockPlan || []).map((r: any) => ({
        variantId: r.variantId,
        productId: r.productId,
        name: r.name,
        category: r.category,
        size: r.size ?? null,
        color: r.color ?? null,
        currentStock: Number(r.currentStock || 0),
        suggestedQty: Number(r.suggestedQty || 1),
        netUnits28: Number(r.netUnits28 || 0),
        daysCover: r.daysCover ?? null,
        urgency: r.urgency || 'WATCH',
        unitCostPaise: r.unitCostPaise ?? null,
        costConfidence: toCostConfidenceTier(r.costSource, r.unitCostPaise),
        sellingPricePaise: Number(r.sellingPricePaise || 0),
        lastSupplier: r.lastSupplier ?? null,
    }));
    return allocateBuyingBudget({
        confirmedBudgetPaise: input.confirmedBudgetPaise,
        reserveBufferPercent: input.reserveBufferPercent,
        maxSingleCategorySharePercent: input.maxSingleCategorySharePercent,
        restockCandidates,
        trialCandidates: input.trialCandidates,
        inventoryIntelligence: report.inventoryIntelligence,
        costAccessGranted: Boolean(report.costAccessGranted),
    });
}

export async function evaluateCloudPurchaseDecision(
    prisma: PrismaClient,
    actor: User,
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
    }
): Promise<PurchaseDecisionResult & { seasonalContext?: KeralaSeasonalContext; externalResearchStatus?: string; localMarketContextNote?: string }> {
    const costAccess = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const config = await loadCloudManagerConfig(prisma);
    const geminiKey = input.runWebResearch ? await resolveCloudGeminiKey(prisma) : '';
    const tavilyRow =
        input.runWebResearch === false
            ? null
            : await prisma.setting.findUnique({ where: { key: 'TAVILY_API_KEY' } }).catch(() => null);
    const tavilyKey = input.runWebResearch === false ? '' : String(process.env.TAVILY_API_KEY || tavilyRow?.value || '').trim();
    const now = new Date();
    const today = istDay(now);
    const begin = new Date(`${shiftIstDay(today, -65)}T00:00:00+05:30`);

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
        tavilyApiKey: tavilyKey,
        geminiApiKey: geminiKey,
        fetcher: input.fetcher,
        skipNetwork: Boolean(input.skipLiveExternal),
    });

    const [products, sales, refunds, waMessages, garmentProfiles, purchaseLines] = await Promise.all([
        prisma.product.findMany({
            where: { isActive: true },
            include: { category: true, variants: { where: { isActive: true } } },
        }),
        prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                isHistorical: false,
                OR: [{ actualSaleDate: { gte: begin } }, { actualSaleDate: null, createdAt: { gte: begin } }],
            },
            include: { items: true },
        }),
        prisma.refund.findMany({
            where: { refundDate: { gte: begin }, invoice: { status: 'COMPLETED', isHistorical: false } },
            include: { items: true, invoice: { select: { billNo: true } } },
        }),
        prisma.whatsAppMessage
            .findMany({ where: { direction: 'INBOUND', type: 'text' }, orderBy: { createdAt: 'desc' }, take: 50, select: { body: true } })
            .catch(() => [] as any[]),
        ((prisma as any).productVariantGarmentProfile?.findMany?.().catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
        costAccess
            ? (((prisma as any).purchaseLineSummary
                  ?.findMany?.({
                      include: { purchase: true },
                      take: 300,
                  })
                  .catch(() => []) ?? Promise.resolve([])) as Promise<any[]>)
            : Promise.resolve([] as any[]),
    ]);

    const profileMap = new Map<string, any>();
    for (const gp of garmentProfiles) {
        if (gp?.variantId) profileMap.set(gp.variantId, gp);
    }

    const variants: VariantIntelligenceInput[] = [];
    const prodByVar = new Map<string, { categoryName: string }>();
    for (const p of products) {
        const catName = p.category?.name || 'Apparel';
        if (isDemo(p.name) || isDemo(catName)) continue;
        for (const v of p.variants as any[]) {
            prodByVar.set(v.id, { categoryName: catName });
            const gp = profileMap.get(v.id);
            const hasLastCost = v.lastPurchaseUnitCost != null && Number(v.lastPurchaseUnitCost) > 0;
            const unitRupees = hasLastCost ? Number(v.lastPurchaseUnitCost) : Number(v.costPrice || 0);
            const rawSrc = hasLastCost ? 'LAST_PURCHASE' : Number(v.costPrice || 0) > 0 ? 'CATALOGUE' : 'UNKNOWN';
            variants.push({
                id: v.id,
                productId: p.id,
                productName: p.name,
                categoryName: catName,
                sku: v.sku,
                barcode: v.barcode,
                size: v.size ?? null,
                color: v.color ?? null,
                brand: gp?.brand ?? null,
                fabric: gp?.fabric ?? null,
                sellingPricePaise: paise(v.sellingPrice),
                mrpPaise: paise(v.mrp || v.sellingPrice),
                resolvedCostPaise: costAccess && unitRupees > 0 ? paise(unitRupees) : null,
                costSource: costAccess ? (rawSrc as any) : 'UNKNOWN',
                stock: Number(v.stock || 0),
                minStock: Number(v.minStock || 5),
                isActive: Boolean(v.isActive),
                isPrepared: Boolean(v.isPrepared || gp?.isPrepared),
                isTracked: Boolean(v.isTracked),
                createdAt: v.createdAt ? new Date(v.createdAt).toISOString() : null,
            });
        }
    }

    const variantStats = aggregateVariantSalesStats(
        today,
        sales
            .filter((s: any) => !isDemo(s.billNo))
            .map((s: any) => ({
                effectiveDate: istDay(new Date(s.actualSaleDate || s.createdAt)),
                items: (s.items || []).map((i: any) => ({
                    variantId: i.variantId,
                    quantity: Number(i.quantity || 0),
                    totalRupees: Number(i.total || 0),
                })),
            })),
        refunds
            .filter((r: any) => !isDemo(r.invoice?.billNo))
            .map((r: any) => ({
                date: istDay(new Date(r.refundDate)),
                items: (r.items || []).map((i: any) => ({
                    variantId: i.variantId,
                    quantity: Number(i.quantity || 0),
                })),
            }))
    );

    const pastPurchaseLines: PastPurchaseBenchmarkLine[] = purchaseLines.map((l: any) => ({
        productName: String(l.productName || ''),
        categoryName: prodByVar.get(l.variantId)?.categoryName ?? null,
        supplierName: String(l.purchase?.supplierName || ''),
        invoiceDate: String(l.purchase?.invoiceDate || ''),
        quantity: Number(l.quantity || 1),
        unitCostPaise: Number(l.unitCostPaise || 0),
        landedUnitCostPaise: Number(l.landedUnitCostPaise || l.unitCostPaise || 0),
        sellingPricePaise: Number(l.sellingPricePaise || 0),
    }));

    const coreResult = evaluatePurchaseDecision({
        todayIsoDate: today,
        ...input,
        seasonalHint,
        externalBenchmarks: extResearch.findings,
        variants,
        variantStats,
        pastPurchaseLines,
        inboundInquiryTexts: waMessages.map((m: any) => String(m.body || '')),
        minGrossMarginPercent: config.minGrossMarginPercent,
        costAccessGranted: costAccess,
    });

    return {
        ...coreResult,
        missingInformation: [...new Set([...coreResult.missingInformation, ...extResearch.missingInformation])],
        seasonalContext,
        externalResearchStatus: extResearch.researchStatus,
        localMarketContextNote: extResearch.localMarketNote,
    };
}

export async function getCloudSeasonalAndMarketContext(
    _prisma: PrismaClient,
    _actor: User,
    opts: {
        productName?: string;
        categoryName?: string | null;
        fabric?: string | null;
        gsm?: number | null;
        skipLiveExternal?: boolean;
        fetcher?: typeof fetch;
    } = {}
) {
    const today = istDay(new Date());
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

export async function getCloudManagementReview(
    prisma: PrismaClient,
    actor: User,
    opts: {
        period: 'DAILY' | 'WEEKLY' | 'MONTHLY';
        referenceDate?: string;
        skipLiveExternal?: boolean;
        fetcher?: typeof fetch;
    }
) {
    const costAccess = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const period = opts.period;
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(opts.referenceDate || ''))
        ? String(opts.referenceDate).slice(0, 10)
        : istDay(new Date());

    const windowDays = period === 'DAILY' ? 1 : period === 'WEEKLY' ? 7 : 30;
    const currentEnd = period === 'DAILY' ? today : shiftIstDay(today, 0);
    const currentStart = period === 'DAILY' ? shiftIstDay(today, -1) : shiftIstDay(today, -(windowDays - 1));
    const prevEnd = shiftIstDay(currentStart, -1);
    const prevStart = shiftIstDay(prevEnd, -(windowDays - 1));

    const begin = new Date(`${prevStart}T00:00:00+05:30`);
    const end = new Date(Date.parse(`${currentEnd}T00:00:00+05:30`) + 86_400_000);

    const [sales, refunds, overview, seasonal] = await Promise.all([
        prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                isHistorical: false,
                OR: [
                    { actualSaleDate: { gte: begin, lt: end } },
                    { actualSaleDate: null, createdAt: { gte: begin, lt: end } },
                ],
            },
            include: { items: true },
        }),
        prisma.refund
            .findMany({
                where: { refundDate: { gte: begin, lt: end }, invoice: { status: 'COMPLETED', isHistorical: false } },
                include: { invoice: { select: { billNo: true } } },
            })
            .catch(() => [] as any[]),
        getCloudManagerOverview(prisma, actor),
        getCloudSeasonalAndMarketContext(prisma, actor, {
            skipLiveExternal: opts.skipLiveExternal,
            fetcher: opts.fetcher,
        }),
    ]);

    let curRevenuePaise = 0;
    let curBills = 0;
    let curDiscountPaise = 0;
    let curUnits = 0;
    let prevRevenuePaise = 0;
    let prevBills = 0;

    for (const s of sales as any[]) {
        if (isDemo(s.billNo)) continue;
        const day = istDay(new Date(s.actualSaleDate || s.createdAt));
        const revP = paise(Number(s.grandTotal || 0));
        const discP = paise(Number(s.discount || 0));
        const units = (s.items || []).reduce((sum: number, i: any) => sum + Number(i.quantity || 0), 0);
        if (day >= currentStart && day <= currentEnd) {
            curRevenuePaise += revP;
            curBills++;
            curDiscountPaise += discP;
            curUnits += units;
        } else if (day >= prevStart && day <= prevEnd) {
            prevRevenuePaise += revP;
            prevBills++;
        }
    }

    let curRefundPaise = 0;
    for (const rf of refunds as any[]) {
        if (isDemo(rf.invoice?.billNo)) continue;
        const day = istDay(new Date(rf.refundDate));
        if (day >= currentStart && day <= currentEnd) {
            curRefundPaise += paise(Number(rf.totalAmount || rf.amount || 0));
        }
    }

    const revChangePct =
        prevRevenuePaise > 0
            ? Math.round(((curRevenuePaise - prevRevenuePaise) / prevRevenuePaise) * 1000) / 10
            : null;
    const avgBillPaise = curBills > 0 ? Math.round(curRevenuePaise / curBills) : null;
    const r = overview.report;
    const intel = r.inventoryIntelligence;

    const ageingTotal90Plus = intel?.ageingCohorts?.find((c: any) => c.bucket === '90d_plus');
    const priorities: string[] = [];
    for (const a of (r.topActions || []).slice(0, 4)) {
        priorities.push(`[${a.urgency}] ${a.title} — ${a.whyItMatters}`);
    }
    if (ageingTotal90Plus && ageingTotal90Plus.totalUnits > 0) {
        priorities.push(
            `Aged 90d+ Inventory: ${ageingTotal90Plus.totalUnits} pcs (${inr(ageingTotal90Plus.retailValuePaise)} retail) sitting >90 days — focus clearance before next delivery.`
        );
    }
    if (seasonal.seasonalContext.upcomingWindows[0]) {
        const up = seasonal.seasonalContext.upcomingWindows[0];
        priorities.push(`Upcoming Kerala Window: ${up.name} — ${up.detail}`);
    }

    return {
        period,
        windowLabel: `${currentStart} to ${currentEnd}`,
        comparisonWindowLabel: `${prevStart} to ${prevEnd}`,
        syncedAt: overview.syncedAt,
        sourceBasis: r.sourceBasis,
        costAccessGranted: costAccess,
        performance: {
            revenuePaise: curRevenuePaise,
            netAfterRefundsPaise: curRevenuePaise - curRefundPaise,
            billsCount: curBills,
            unitsSold: curUnits,
            avgBillPaise,
            discountsGivenPaise: curDiscountPaise,
            refundsPaise: curRefundPaise,
            previousRevenuePaise: prevRevenuePaise,
            previousBillsCount: prevBills,
            revenueChangePercent: revChangePct,
        },
        inventoryHealth: {
            restockShortagesCount: r.kpis?.totalRestockItems ?? 0,
            estimatedRestockBudgetPaise: costAccess ? (r.kpis?.estimatedRestockBudgetPaise ?? null) : null,
            deadOrSlowCount: r.kpis?.deadOrSlowCount ?? 0,
            cashLockedInSlowStockPaise: costAccess ? (r.kpis?.cashLockedInSlowStockPaise ?? null) : null,
            aged90PlusUnits: ageingTotal90Plus?.totalUnits ?? 0,
            decliningSkusCount: intel?.decliningItems?.length ?? 0,
            sizeCurveGapsCount: intel?.sizeCurveGaps?.length ?? 0,
        },
        risksAndLeaks: (r.storeHealth || []).slice(0, 8),
        unpaidSupplierDuePaise: costAccess ? (r.kpis?.unpaidSupplierDuePaise ?? null) : null,
        nileshwarSeasonalOutlook: {
            weather: seasonal.seasonalContext.weather,
            activeWindows: seasonal.seasonalContext.activeWindows,
            upcomingWindows: seasonal.seasonalContext.upcomingWindows,
        },
        priorityChecklist: priorities,
    };
}

export async function auditCloudDataConfidence(prisma: PrismaClient, actor: User) {
    const costAccess = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const shopId = getShopId();

    const [variants, garmentProfiles, liveSalesCount, historicalSalesCount, purchaseCount, snap] = await Promise.all([
        prisma.productVariant.findMany({
            where: { isActive: true, product: { isActive: true } },
            select: {
                id: true,
                color: true,
                costPrice: true,
                isPrepared: true,
                isTracked: true,
                costConfidence: true,
                lastPurchaseUnitCost: true,
                product: { select: { name: true } },
            },
        }),
        ((prisma as any).productVariantGarmentProfile?.findMany?.({ select: { variantId: true, fabric: true, brand: true } }).catch(() => []) ??
            Promise.resolve([])) as Promise<any[]>,
        prisma.sale.count({ where: { status: 'COMPLETED', isHistorical: false } }),
        prisma.sale.count({ where: { isHistorical: true } }),
        ((prisma as any).purchaseInvoiceSummary?.count?.().catch(() => 0) ?? Promise.resolve(0)) as Promise<number>,
        prisma.storeManagerSnapshot.findUnique({ where: { shopId } }).catch(() => null),
    ]);

    const cleanVars = (variants as any[]).filter((v) => !isDemo(v.product?.name));
    const profileSet = new Set(garmentProfiles.map((g) => g.variantId));

    let verifiedCost = 0;
    let reconstructedCost = 0;
    let estimatedCost = 0;
    let unknownCost = 0;
    let auditedTracking = 0;
    let legacyTracking = 0;
    let preparedPending = 0;
    let simplifiedColor = 0;
    let specificColor = 0;
    let missingColor = 0;
    let garmentAttributed = 0;

    for (const v of cleanVars) {
        if (v.isPrepared) preparedPending++;
        if (v.isTracked) auditedTracking++;
        else legacyTracking++;
        if (profileSet.has(v.id)) garmentAttributed++;

        const colorClean = String(v.color || '').trim().toLowerCase();
        if (colorClean === 'color' || colorClean === 'colour' || colorClean === 'assorted' || colorClean === 'mixed') {
            simplifiedColor++;
        } else if (colorClean) {
            specificColor++;
        } else {
            missingColor++;
        }

        if (costAccess) {
            const conf = String(v.costConfidence || '').toUpperCase();
            if (conf === 'VERIFIED' || (v.lastPurchaseUnitCost && Number(v.lastPurchaseUnitCost) > 0)) verifiedCost++;
            else if (conf === 'RECONSTRUCTED') reconstructedCost++;
            else if (conf === 'ESTIMATED' || conf === 'CATALOGUE' || Number(v.costPrice || 0) > 0) estimatedCost++;
            else unknownCost++;
        }
    }

    const total = cleanVars.length;
    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);
    const syncedAtIso = snap?.syncedAt?.toISOString() || null;
    const syncAgeHours = snap?.syncedAt ? Math.round(((Date.now() - snap.syncedAt.getTime()) / 3_600_000) * 10) / 10 : null;

    const notes: string[] = [];
    if (historicalSalesCount > 0) {
        notes.push(`${historicalSalesCount} imported historical bill(s) exist without reliable item-level stock cost history.`);
    }
    if (simplifiedColor > 0) {
        notes.push(`${simplifiedColor} SKU(s) intentionally use simplified 'Color' labeling per physical stock audit design — valid data, not a gap.`);
    }
    if (legacyTracking > 0) {
        notes.push(`${legacyTracking} active SKU(s) are still un-audited legacy items (${pct(auditedTracking)}% tracked).`);
    }
    if (costAccess && unknownCost > 0) {
        notes.push(`${unknownCost} active SKU(s) have UNKNOWN purchase cost — exact profit/floor calculations are suppressed on them.`);
    }
    if (purchaseCount === 0) {
        notes.push('Normalized cloud PurchaseInvoiceSummary table has 0 synced invoices yet — sync Shop PC from an updated build.');
    }

    return {
        costAccessGranted: costAccess,
        activeSkus: total,
        preparedPendingSkus: preparedPending,
        garmentProfileSkus: garmentAttributed,
        stockAuditCoverage: {
            trackedCount: auditedTracking,
            trackedPercent: pct(auditedTracking),
            legacyCount: legacyTracking,
        },
        costConfidenceCoverage: costAccess
            ? {
                  verifiedCount: verifiedCost,
                  verifiedPercent: pct(verifiedCost),
                  reconstructedCount: reconstructedCost,
                  estimatedCount: estimatedCost,
                  unknownCount: unknownCost,
                  unknownPercent: pct(unknownCost),
              }
            : null,
        colorWorkflowCoverage: {
            simplifiedColorValidCount: simplifiedColor,
            specificNamedColorCount: specificColor,
            blankColorCount: missingColor,
            note: "Literal 'Color' is intentional & preserved by store audit policy.",
        },
        salesMapping: {
            liveMappedBills: liveSalesCount,
            historicalSummaryBills: historicalSalesCount,
            syncedPurchaseInvoices: purchaseCount,
        },
        syncFreshness: {
            snapshotSyncedAt: syncedAtIso,
            ageHours: syncAgeHours,
            isStaleOver24h: syncAgeHours === null || syncAgeHours > 24,
        },
        notes,
    };
}
