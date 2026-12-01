import { PrismaClient, User } from '@prisma/client';
import { getShopId } from '../lib/runtime';
import { loadSocialConfig } from './socialPublisher';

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

    const [products, sales, refunds, registers, waMessages] = await Promise.all([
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
    ]);

    const sold28 = new Map<string, number>();
    const sold60 = new Map<string, number>();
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
            if (day >= d60) sold60.set(item.variantId, (sold60.get(item.variantId) || 0) + item.quantity);
        }
    }

    for (const r of refunds) {
        if (isDemo(r.invoice?.billNo)) continue;
        const day = istDay(new Date(r.refundDate));
        for (const item of r.items) {
            if (day >= d28 && day < today) sold28.set(item.variantId, (sold28.get(item.variantId) || 0) - item.quantity);
            if (day >= d60) {
                sold60.set(item.variantId, (sold60.get(item.variantId) || 0) - item.quantity);
                ret60.set(item.variantId, (ret60.get(item.variantId) || 0) + item.quantity);
            }
        }
    }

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
        for (const v of p.variants) {
            const n28 = sold28.get(v.id) || 0;
            const n60 = sold60.get(v.id) || 0;
            const rate = n28 > 0 ? n28 / 28 : n60 > 2 ? n60 / 60 : 0;
            const cover = rate > 0 && v.stock >= 0 ? Math.floor(v.stock / rate) : null;
            const costP = costAccess && v.costPrice > 0 ? paise(v.costPrice) : null;

            if (v.stock >= 0 && (n28 >= 2 || n60 >= 4) && ((cover !== null && cover <= config.leadTimeDays + 10) || v.stock <= Math.max(1, v.minStock))) {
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
                    costSource: costP ? 'CATALOGUE' : 'UNKNOWN',
                    estimatedBudgetPaise: costP ? costP * qty : null,
                    lastSupplier: null,
                    stockTrust: 'LEGACY',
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
    };
}

export async function getCloudManagerOverview(prisma: PrismaClient, actor: User) {
    const shopId = getShopId();
    const snap = await prisma.storeManagerSnapshot.findUnique({ where: { shopId } });
    const twentyFourHoursAgo = Date.now() - 24 * 60 * 60 * 1000;

    let report: any = null;
    if (snap && snap.syncedAt.getTime() >= twentyFourHoursAgo) {
        try {
            report = JSON.parse(snap.reportJson);
        } catch {
            report = null;
        }
    }
    if (!report) {
        report = await buildCloudFallbackReport(prisma, actor);
    }

    const directives = await prisma.managerDirective.findMany({
        where: { shopId },
        orderBy: { createdAt: 'desc' },
        take: 15,
    });

    return {
        report: redactReportForUser(report, actor),
        syncedAt: snap?.syncedAt?.toISOString() || null,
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
