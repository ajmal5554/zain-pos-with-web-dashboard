export type CostConfidenceTier = 'VERIFIED' | 'RECONSTRUCTED' | 'ESTIMATED' | 'UNKNOWN';

export type EvidenceTag =
    | 'ACTUAL_STORE_DATA'
    | 'CALCULATED'
    | 'ESTIMATE'
    | 'ASSUMPTION'
    | 'UNKNOWN'
    | 'EXTERNAL_RESEARCH';

export type AgeingCohortBucket = '0_30d' | '31_60d' | '61_90d' | '90d_plus' | 'UNKNOWN_AGE';

export type GarmentSizeFamily = 'TOP_LETTER' | 'WAIST_NUMERIC' | 'MUNDU_FREE' | 'OTHER';

export interface AgeingCohortSummary {
    bucket: AgeingCohortBucket;
    label: string;
    skuCount: number;
    totalUnits: number;
    retailValuePaise: number;
    costValuePaise: number | null;
    knownCostUnits: number;
    unknownCostUnits: number;
}

export interface CategorySizeMetric {
    size: string;
    stockUnits: number;
    sold60Units: number;
    salesSharePercent: number;
}

export interface CategoryIntelligenceSummary {
    categoryName: string;
    skuCount: number;
    totalUnits: number;
    stockRetailPaise: number;
    stockCostPaise: number | null;
    capitalSharePercent: number;
    sold28Units: number;
    prev28Units: number;
    sold60Units: number;
    trendPercent: number | null;
    sellThrough28Percent: number | null;
    daysCoverEstimate: number | null;
    deadUnits: number;
    deadSharePercent: number;
    unknownCostUnits: number;
    avgSellingPricePaise: number | null;
    sizeFamily: GarmentSizeFamily;
    sizeDistribution: CategorySizeMetric[];
    missingCoreSizes: string[];
    colorCoverage: {
        specificCount: number;
        simplifiedColorCount: number;
        unspecifiedCount: number;
    };
    healthTag: 'STAR' | 'HEALTHY' | 'OVERSTOCKED' | 'DECLINING' | 'LOW_COVERAGE';
}

export interface SizeCurveGapSummary {
    productId: string;
    productName: string;
    categoryName: string;
    outOfStockPopularSizes: Array<{ size: string; sold60: number }>;
    trappedSlowSizes: Array<{ size: string; stock: number; sold60: number }>;
    summary: string;
}

export interface DecliningVariantSummary {
    variantId: string;
    productId: string;
    productName: string;
    categoryName: string;
    size: string | null;
    stock: number;
    prev28Units: number;
    net28Units: number;
    dropPercent: number;
}

export interface VariantReplenishmentGate {
    variantId: string;
    decision: 'ALLOW_REORDER' | 'DECLINING_SKIP' | 'STAGNANT_SKIP' | 'QUALITY_HOLD';
    reason: string;
    trendPercent: number | null;
    costConfidence: CostConfidenceTier;
    daysSinceLastSale: number | null;
    ageDays: number | null;
}

export interface ConfidenceAuditSummary {
    verifiedCostSkus: number;
    reconstructedCostSkus: number;
    estimatedCostSkus: number;
    unknownCostSkus: number;
    auditedTrackingSkus: number;
    legacyTrackingSkus: number;
    simplifiedColorSkus: number;
    specificColorSkus: number;
    unspecifiedColorSkus: number;
}

export interface InventoryIntelligenceSummary {
    generatedForDate: string;
    totalActiveSkus: number;
    totalActiveUnits: number;
    totalRetailValuePaise: number;
    totalCostValuePaise: number | null;
    ageingCohorts: AgeingCohortSummary[];
    categories: CategoryIntelligenceSummary[];
    sizeCurveGaps: SizeCurveGapSummary[];
    decliningItems: DecliningVariantSummary[];
    gatingByVariantId: Record<string, VariantReplenishmentGate>;
    confidenceAudit: ConfidenceAuditSummary;
}

export interface VariantIntelligenceInput {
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
    sellingPricePaise: number;
    mrpPaise: number;
    resolvedCostPaise: number | null;
    costSource: 'FIFO_LOT' | 'LAST_PURCHASE' | 'CATALOGUE' | 'RECONSTRUCTED' | 'UNKNOWN';
    stock: number;
    minStock: number;
    isActive: boolean;
    isPrepared?: boolean;
    isTracked?: boolean;
    activatedAt?: string | null;
    createdAt?: string | null;
    oldestLotCreatedAt?: string | null;
}

export interface VariantWindowStats {
    net28: number;
    prev28: number;
    net60: number;
    returned60: number;
    revenue60Paise: number;
    lastSoldDay: string | null;
}

export interface FinancialScenarioResult {
    scenario: 'OPTIMISTIC' | 'EXPECTED' | 'PESSIMISTIC';
    label: string;
    fullPriceUnits: number;
    clearanceUnits: number;
    unsoldUnits: number;
    clearanceDiscountPercent: number;
    clearancePricePaise: number;
    netRevenuePaise: number;
    grossProfitPaise: number;
    grossMarginPercent: number;
    roiOnInvestmentPercent: number;
    estimatedRecoveryDays: number | null;
    summary: string;
}

export interface PurchaseFinancialInput {
    quantity: number;
    unitCostPaise: number | null;
    inputGstPercent?: number | null;
    gstMode?: 'EXCLUSIVE' | 'INCLUSIVE';
    gstCreditEligible?: boolean;
    freightTotalPaise?: number | null;
    otherPerPiecePaise?: number | null;
    proposedSellingPricePaise: number | null;
    mrpPaise?: number | null;
    outputGstPercent?: number | null;
    expectedDailySalesRate?: number | null;
    leadTimeDays?: number | null;
    minGrossMarginPercent?: number;
}

export interface PurchaseFinancialEvaluation {
    quantity: number;
    costKnown: boolean;
    sellingPriceKnown: boolean;
    gstTreatmentNote: string;
    gstThresholdWarning: string | null;
    baseUnitCostPaise: number | null;
    inputGstPerPiecePaise: number | null;
    allocatedFreightPerPiecePaise: number | null;
    cashLandedCostPerPiecePaise: number | null;
    effectiveCostPerPiecePaise: number | null;
    totalInvestmentPaise: number | null;
    proposedSellingPricePaise: number | null;
    mrpPaise: number | null;
    outputGstPercent: number;
    netSellingRealizationPaise: number | null;
    grossProfitPerPiecePaise: number | null;
    grossMarginPercent: number | null;
    breakEvenUnits: number | null;
    cashRecoveryDaysExpected: number | null;
    expectedSellThroughPercent: number | null;
    scenarios: FinancialScenarioResult[];
    missingInformation: string[];
}

export interface ParsedSupplierQuotation {
    supplierName: string | null;
    productDescription: string;
    quantity: number | null;
    moq: number | null;
    unitCostRupees: number | null;
    gstPercent: number | null;
    freightRupees: number | null;
    proposedSellingRupees: number | null;
    mrpRupees: number | null;
    paymentTerms: string | null;
    deliveryDays: number | null;
    fabricOrQuality: string | null;
    gsm: number | null;
    sizes: string[];
    colours: string[];
    usesSimplifiedColorAssortment: boolean;
    extractedFieldsCount: number;
}

export type PurchaseVerdict =
    | 'BUY'
    | 'BUY_SMALL_QUANTITY'
    | 'NEGOTIATE'
    | 'REJECT'
    | 'INVESTIGATE_FURTHER';

export interface PastPurchaseBenchmarkLine {
    productName: string;
    categoryName?: string | null;
    supplierName: string;
    invoiceDate: string;
    quantity: number;
    unitCostPaise: number;
    landedUnitCostPaise: number;
    sellingPricePaise: number;
}

export interface ExternalResearchBenchmark {
    source: string;
    researchDate: string; // YYYY-MM-DD
    finding: string;
    onlineRetailAvgPaise?: number | null;
    wholesaleLowPaise?: number | null;
    wholesaleHighPaise?: number | null;
}

export interface SeasonalSuitabilityHint {
    suitability: 'IDEAL' | 'MODERATE' | 'POOR' | 'UNKNOWN';
    windowLabel: string;
    summary: string;
    evidenceTag?: EvidenceTag;
}

export interface PurchaseDecisionInput {
    todayIsoDate: string;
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
    /** Explicit seasonal / local suitability context (injected directly by Phase 4) */
    seasonalHint?: SeasonalSuitabilityHint | null;
    /** Explicit web/marketplace benchmarks with source + date (Phase 4 or AI client) */
    externalBenchmarks?: ExternalResearchBenchmark[];
    /** Store snapshot inputs */
    variants: VariantIntelligenceInput[];
    variantStats: Record<string, VariantWindowStats>;
    inventoryIntelligence?: InventoryIntelligenceSummary;
    pastPurchaseLines?: PastPurchaseBenchmarkLine[];
    inboundInquiryTexts?: string[];
    minGrossMarginPercent?: number;
    costAccessGranted: boolean;
}

export interface PurchaseSizeAllocationRow {
    size: string;
    recommendedQty: number;
    sharePercent: number;
    basis: EvidenceTag;
    note: string;
}

export interface PurchaseEvidenceItem {
    tag: EvidenceTag;
    detail: string;
}

export interface PurchaseDecisionResult {
    verdict: PurchaseVerdict;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    productName: string;
    categoryName: string;
    recommendedQuantity: number;
    recommendedSizeDistribution: PurchaseSizeAllocationRow[];
    colourGuidance: {
        preservesSimplifiedColor: boolean;
        offeredColours: string[];
        recommendation: string;
        basis: EvidenceTag;
    };
    expectedInvestmentPaise: number | null;
    estimatedSellingPricePaise: number | null;
    potentialGrossProfitRangePaise: {
        pessimisticPaise: number;
        expectedPaise: number;
        optimisticPaise: number;
    } | null;
    financials: PurchaseFinancialEvaluation;
    internalDemand: {
        matchingSkus: number;
        onHandUnits: number;
        sold28MatchingUnits: number;
        sold60MatchingUnits: number;
        categoryStockUnits: number;
        categorySold28Units: number;
        categoryTrendPercent: number | null;
        categoryDeadSharePercent: number | null;
        matchingInquiriesCount: number;
        estimatedDailyRate: number | null;
        rateBasis: EvidenceTag;
    };
    benchmarkVsPastPurchases: {
        comparableLinesCount: number;
        historicalMedianLandedPaise: number | null;
        historicalMinLandedPaise: number | null;
        historicalMaxLandedPaise: number | null;
        latestSupplierName: string | null;
        quotedVsMedianPercent: number | null;
        summary: string;
    };
    risks: string[];
    negotiationTargets: string[];
    evidence: PurchaseEvidenceItem[];
    missingInformation: string[];
    recommendedNextAction: string;
    parsedQuotation: ParsedSupplierQuotation | null;
}

export interface BudgetRestockCandidate {
    variantId: string;
    productId: string;
    name: string;
    category: string;
    size: string | null;
    color: string | null;
    currentStock: number;
    suggestedQty: number;
    netUnits28: number;
    daysCover: number | null;
    urgency: 'CRITICAL' | 'SOON' | 'WATCH';
    unitCostPaise: number | null;
    costConfidence: CostConfidenceTier;
    sellingPricePaise: number;
    lastSupplier: string | null;
}

export interface BudgetTrialCandidate {
    id: string;
    title: string;
    category: string;
    suggestedQty: number;
    unitCostPaise: number | null;
    sellingPricePaise?: number | null;
    priorityBoost?: number;
}

export interface BudgetAllocationInput {
    confirmedBudgetPaise: number | null | undefined;
    reserveBufferPercent?: number;
    maxSingleCategorySharePercent?: number;
    restockCandidates: BudgetRestockCandidate[];
    trialCandidates?: BudgetTrialCandidate[];
    inventoryIntelligence?: InventoryIntelligenceSummary;
    costAccessGranted: boolean;
}

export interface BudgetAllocatedLine {
    kind: 'RESTOCK' | 'NEW_TRIAL';
    id: string;
    name: string;
    category: string;
    size: string | null;
    color: string | null;
    qty: number;
    unitCostPaise: number;
    allocatedPaise: number;
    costConfidence: CostConfidenceTier;
    priorityScore: number;
    supplier: string | null;
    reason: string;
}

export interface BudgetAllocationResult {
    hasValidBudget: boolean;
    confirmedBudgetPaise: number | null;
    reserveBufferPaise: number | null;
    investableBudgetPaise: number | null;
    allocatedTotalPaise: number;
    remainingUnallocatedPaise: number | null;
    allocations: BudgetAllocatedLine[];
    categoryBreakdown: Array<{
        category: string;
        allocatedPaise: number;
        shareOfBudgetPercent: number;
        totalUnits: number;
    }>;
    deferredOrSkipped: Array<{
        name: string;
        category: string;
        size: string | null;
        reason: string;
    }>;
    warnings: string[];
    missingInformation: string[];
}

const GENERIC_COLORS = new Set(['color', 'colour', 'assorted', 'mixed', 'multi', 'multicolor', 'multicolour']);
const CORE_TOP_SIZES = ['M', 'L', 'XL', 'XXL'];
const CORE_WAIST_SIZES = ['30', '32', '34', '36'];
const LETTER_ORDER: Record<string, number> = {
    XS: 1,
    S: 2,
    M: 3,
    L: 4,
    XL: 5,
    XXL: 6,
    '3XL': 7,
    '4XL': 8,
    '5XL': 9,
};

const daysBetweenIso = (earlierDay: string, laterDay: string): number => {
    const a = Date.parse(`${earlierDay.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${laterDay.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return Math.max(0, Math.round((b - a) / 86_400_000));
};

const isoDayFromAny = (value?: string | null): string | null => {
    if (!value) return null;
    const str = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
    const ms = Date.parse(str);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
};

export function isGenericNeutralColor(raw?: string | null): boolean {
    const clean = String(raw || '').trim().toLowerCase();
    return Boolean(clean && GENERIC_COLORS.has(clean));
}

export function normalizeGarmentSize(raw?: string | null): string {
    const s = String(raw || '').trim();
    if (!s) return 'UNSPECIFIED';
    const up = s.toUpperCase().replace(/\s+/g, '');
    if (up === '2XL' || up === 'XXL') return 'XXL';
    if (up === '3XL' || up === 'XXXL') return '3XL';
    if (up === '4XL' || up === 'XXXXL') return '4XL';
    if (up === '5XL') return '5XL';
    if (['XS', 'S', 'M', 'L', 'XL'].includes(up)) return up;
    const waistMatch = up.match(/^(?:SIZE|W)?(\d{2})W?$/);
    if (waistMatch) {
        const num = Number(waistMatch[1]);
        if (num >= 24 && num <= 52) return String(num);
    }
    if (up === 'FREESIZE' || up === 'FREE') return 'Free Size';
    if (up === 'SINGLE') return 'Single';
    if (up === 'DOUBLE') return 'Double';
    return s;
}

export function inferSizeFamily(normalizedSize: string): GarmentSizeFamily {
    if (LETTER_ORDER[normalizedSize]) return 'TOP_LETTER';
    const num = Number(normalizedSize);
    if (Number.isInteger(num) && num >= 24 && num <= 52) return 'WAIST_NUMERIC';
    if (normalizedSize === 'Single' || normalizedSize === 'Double' || normalizedSize === 'Free Size' || normalizedSize === 'Standard') {
        return 'MUNDU_FREE';
    }
    return 'OTHER';
}

export function toCostConfidenceTier(
    source: VariantIntelligenceInput['costSource'] | string | undefined,
    costPaise: number | null | undefined
): CostConfidenceTier {
    if (costPaise === null || costPaise === undefined || costPaise <= 0) return 'UNKNOWN';
    if (source === 'FIFO_LOT' || source === 'LAST_PURCHASE' || source === 'VERIFIED') return 'VERIFIED';
    if (source === 'RECONSTRUCTED') return 'RECONSTRUCTED';
    if (source === 'CATALOGUE' || source === 'ESTIMATED') return 'ESTIMATED';
    return 'UNKNOWN';
}

export function aggregateVariantSalesStats(
    todayIsoDate: string,
    sales: Array<{
        effectiveDate: string;
        items: Array<{ variantId: string; quantity: number; totalRupees?: number; totalPaise?: number }>;
    }>,
    returns: Array<{
        date: string;
        items: Array<{ variantId: string; quantity: number }>;
    }> = []
): Record<string, VariantWindowStats> {
    const shift = (day: string, delta: number) => {
        const ms = Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000;
        return new Date(ms).toISOString().slice(0, 10);
    };
    const d28 = shift(todayIsoDate, -28);
    const d56 = shift(todayIsoDate, -56);
    const d60 = shift(todayIsoDate, -60);
    const map: Record<string, VariantWindowStats> = {};
    const ensure = (id: string) => {
        if (!map[id]) {
            map[id] = { net28: 0, prev28: 0, net60: 0, returned60: 0, revenue60Paise: 0, lastSoldDay: null };
        }
        return map[id];
    };

    for (const s of sales) {
        const day = s.effectiveDate.slice(0, 10);
        for (const item of s.items) {
            const st = ensure(item.variantId);
            if (!st.lastSoldDay || day > st.lastSoldDay) st.lastSoldDay = day;
            const qty = Math.max(0, Number(item.quantity || 0));
            const revP =
                item.totalPaise != null
                    ? Math.round(item.totalPaise)
                    : Math.round(Number(item.totalRupees || 0) * 100);
            if (day >= d28 && day <= todayIsoDate) st.net28 += qty;
            else if (day >= d56 && day < d28) st.prev28 += qty;
            if (day >= d60 && day <= todayIsoDate) {
                st.net60 += qty;
                st.revenue60Paise += revP;
            }
        }
    }

    for (const r of returns) {
        const day = r.date.slice(0, 10);
        for (const item of r.items) {
            const st = ensure(item.variantId);
            const qty = Math.max(0, Number(item.quantity || 0));
            if (day >= d28 && day <= todayIsoDate) st.net28 -= qty;
            else if (day >= d56 && day < d28) st.prev28 -= qty;
            if (day >= d60 && day <= todayIsoDate) {
                st.net60 -= qty;
                st.returned60 += qty;
            }
        }
    }
    return map;
}

export function analyzeInventoryIntelligence(params: {
    todayIsoDate: string;
    costAccessGranted: boolean;
    deadStockDays?: number;
    slowStockDays?: number;
    variants: VariantIntelligenceInput[];
    variantStats: Record<string, VariantWindowStats>;
}): InventoryIntelligenceSummary {
    const today = params.todayIsoDate.slice(0, 10);
    const deadDays = Math.max(30, Number(params.deadStockDays || 60));
    const slowDays = Math.max(14, Number(params.slowStockDays || 30));
    const active = params.variants.filter((v) => v.isActive && !v.isPrepared);

    const cohorts: Record<AgeingCohortBucket, AgeingCohortSummary> = {
        '0_30d': { bucket: '0_30d', label: 'Fresh (0–30 days)', skuCount: 0, totalUnits: 0, retailValuePaise: 0, costValuePaise: params.costAccessGranted ? 0 : null, knownCostUnits: 0, unknownCostUnits: 0 },
        '31_60d': { bucket: '31_60d', label: 'Watch (31–60 days)', skuCount: 0, totalUnits: 0, retailValuePaise: 0, costValuePaise: params.costAccessGranted ? 0 : null, knownCostUnits: 0, unknownCostUnits: 0 },
        '61_90d': { bucket: '61_90d', label: 'Slow Ageing (61–90 days)', skuCount: 0, totalUnits: 0, retailValuePaise: 0, costValuePaise: params.costAccessGranted ? 0 : null, knownCostUnits: 0, unknownCostUnits: 0 },
        '90d_plus': { bucket: '90d_plus', label: 'Aged / Dead Risk (90+ days)', skuCount: 0, totalUnits: 0, retailValuePaise: 0, costValuePaise: params.costAccessGranted ? 0 : null, knownCostUnits: 0, unknownCostUnits: 0 },
        UNKNOWN_AGE: { bucket: 'UNKNOWN_AGE', label: 'Age Unrecorded', skuCount: 0, totalUnits: 0, retailValuePaise: 0, costValuePaise: params.costAccessGranted ? 0 : null, knownCostUnits: 0, unknownCostUnits: 0 },
    };

    const confidenceAudit: ConfidenceAuditSummary = {
        verifiedCostSkus: 0,
        reconstructedCostSkus: 0,
        estimatedCostSkus: 0,
        unknownCostSkus: 0,
        auditedTrackingSkus: 0,
        legacyTrackingSkus: 0,
        simplifiedColorSkus: 0,
        specificColorSkus: 0,
        unspecifiedColorSkus: 0,
    };

    const catAcc = new Map<
        string,
        {
            skuCount: number;
            totalUnits: number;
            stockRetailPaise: number;
            stockCostPaise: number;
            knownCostUnits: number;
            unknownCostUnits: number;
            sold28Units: number;
            prev28Units: number;
            sold60Units: number;
            revenue60Paise: number;
            deadUnits: number;
            sizes: Map<string, { stockUnits: number; sold60Units: number }>;
            families: Map<GarmentSizeFamily, number>;
            colorCoverage: { specificCount: number; simplifiedColorCount: number; unspecifiedCount: number };
        }
    >();

    const variantsByProduct = new Map<string, VariantIntelligenceInput[]>();
    const gatingByVariantId: Record<string, VariantReplenishmentGate> = {};
    const decliningItems: DecliningVariantSummary[] = [];

    let totalActiveUnits = 0;
    let totalRetailValuePaise = 0;
    let totalCostKnownPaise = 0;
    let anyKnownCost = false;

    for (const v of active) {
        const list = variantsByProduct.get(v.productId) || [];
        list.push(v);
        variantsByProduct.set(v.productId, list);

        const st = params.variantStats[v.id] || { net28: 0, prev28: 0, net60: 0, returned60: 0, revenue60Paise: 0, lastSoldDay: null };
        const stock = Math.max(0, Math.trunc(v.stock));
        const tier = toCostConfidenceTier(v.costSource, v.resolvedCostPaise);

        if (tier === 'VERIFIED') confidenceAudit.verifiedCostSkus++;
        else if (tier === 'RECONSTRUCTED') confidenceAudit.reconstructedCostSkus++;
        else if (tier === 'ESTIMATED') confidenceAudit.estimatedCostSkus++;
        else confidenceAudit.unknownCostSkus++;

        if (v.isTracked) confidenceAudit.auditedTrackingSkus++;
        else confidenceAudit.legacyTrackingSkus++;

        if (isGenericNeutralColor(v.color)) confidenceAudit.simplifiedColorSkus++;
        else if (String(v.color || '').trim()) confidenceAudit.specificColorSkus++;
        else confidenceAudit.unspecifiedColorSkus++;

        const lotDay = isoDayFromAny(v.oldestLotCreatedAt) || isoDayFromAny(v.activatedAt) || isoDayFromAny(v.createdAt);
        const ageDays = lotDay ? daysBetweenIso(lotDay, today) : null;
        const refLastSale = st.lastSoldDay || lotDay;
        const daysSinceLastSale = refLastSale ? daysBetweenIso(refLastSale, today) : null;

        // Replenishment gating (never blindly reorder declining, dead, or defective items)
        const gross60 = Math.max(0, st.net60) + Math.max(0, st.returned60);
        const returnRate = gross60 >= 3 ? st.returned60 / gross60 : 0;
        const trendPct =
            st.prev28 > 0 ? Math.round(((st.net28 - st.prev28) / st.prev28) * 1000) / 10 : null;

        let decision: VariantReplenishmentGate['decision'] = 'ALLOW_REORDER';
        let gateReason = 'Active velocity supports replenishment when cover dips.';

        if (st.returned60 >= 2 && returnRate >= 0.2) {
            decision = 'QUALITY_HOLD';
            gateReason = `${st.returned60} of ${gross60} pieces returned/exchanged (${Math.round(returnRate * 100)}%). Fix sizing/quality before reordering.`;
        } else if (st.prev28 >= 3 && st.net28 <= Math.floor(st.prev28 * 0.4) && st.net28 <= 1) {
            decision = 'DECLINING_SKIP';
            gateReason = `Sales dropped sharply (${st.prev28} sold prior 28d → ${st.net28} sold last 28d). Do not auto-reorder solely on minStock.`;
            if (stock >= 2) {
                decliningItems.push({
                    variantId: v.id,
                    productId: v.productId,
                    productName: v.productName,
                    categoryName: v.categoryName,
                    size: v.size,
                    stock,
                    prev28Units: st.prev28,
                    net28Units: st.net28,
                    dropPercent: Math.round(((st.prev28 - Math.max(0, st.net28)) / st.prev28) * 100),
                });
            }
        } else if (st.net28 <= 0 && daysSinceLastSale !== null && daysSinceLastSale >= slowDays && stock > 0) {
            decision = 'STAGNANT_SKIP';
            gateReason = `0 net units sold in ${daysSinceLastSale} days with ${stock} pcs already on shelves.`;
        }

        gatingByVariantId[v.id] = {
            variantId: v.id,
            decision,
            reason: gateReason,
            trendPercent: trendPct,
            costConfidence: params.costAccessGranted ? tier : 'UNKNOWN',
            daysSinceLastSale,
            ageDays,
        };

        // Ageing bucket (for positive stock)
        if (stock > 0) {
            totalActiveUnits += stock;
            const retailVal = stock * Math.max(0, Math.round(v.sellingPricePaise || 0));
            totalRetailValuePaise += retailVal;
            const bucket: AgeingCohortBucket =
                ageDays === null
                    ? 'UNKNOWN_AGE'
                    : ageDays <= 30
                    ? '0_30d'
                    : ageDays <= 60
                    ? '31_60d'
                    : ageDays <= 90
                    ? '61_90d'
                    : '90d_plus';
            const c = cohorts[bucket];
            c.skuCount++;
            c.totalUnits += stock;
            c.retailValuePaise += retailVal;
            if (params.costAccessGranted && v.resolvedCostPaise && v.resolvedCostPaise > 0) {
                const costVal = stock * v.resolvedCostPaise;
                c.costValuePaise = (c.costValuePaise || 0) + costVal;
                c.knownCostUnits += stock;
                totalCostKnownPaise += costVal;
                anyKnownCost = true;
            } else {
                c.unknownCostUnits += stock;
            }
        }

        // Category aggregation
        const catKey = String(v.categoryName || 'Uncategorized').trim() || 'Uncategorized';
        if (!catAcc.has(catKey)) {
            catAcc.set(catKey, {
                skuCount: 0,
                totalUnits: 0,
                stockRetailPaise: 0,
                stockCostPaise: 0,
                knownCostUnits: 0,
                unknownCostUnits: 0,
                sold28Units: 0,
                prev28Units: 0,
                sold60Units: 0,
                revenue60Paise: 0,
                deadUnits: 0,
                sizes: new Map(),
                families: new Map(),
                colorCoverage: { specificCount: 0, simplifiedColorCount: 0, unspecifiedCount: 0 },
            });
        }
        const cat = catAcc.get(catKey)!;
        cat.skuCount++;
        cat.totalUnits += stock;
        cat.stockRetailPaise += stock * Math.max(0, Math.round(v.sellingPricePaise || 0));
        if (params.costAccessGranted && v.resolvedCostPaise && v.resolvedCostPaise > 0) {
            cat.stockCostPaise += stock * v.resolvedCostPaise;
            cat.knownCostUnits += stock;
        } else {
            cat.unknownCostUnits += stock;
        }
        cat.sold28Units += Math.max(0, st.net28);
        cat.prev28Units += Math.max(0, st.prev28);
        cat.sold60Units += Math.max(0, st.net60);
        cat.revenue60Paise += Math.max(0, st.revenue60Paise);
        if (stock > 0 && st.net60 <= 0 && daysSinceLastSale !== null && daysSinceLastSale >= deadDays) {
            cat.deadUnits += stock;
        }

        const normSize = normalizeGarmentSize(v.size);
        const szEntry = cat.sizes.get(normSize) || { stockUnits: 0, sold60Units: 0 };
        szEntry.stockUnits += stock;
        szEntry.sold60Units += Math.max(0, st.net60);
        cat.sizes.set(normSize, szEntry);

        if (normSize !== 'UNSPECIFIED') {
            const fam = inferSizeFamily(normSize);
            cat.families.set(fam, (cat.families.get(fam) || 0) + 1);
        }
        if (isGenericNeutralColor(v.color)) cat.colorCoverage.simplifiedColorCount++;
        else if (String(v.color || '').trim()) cat.colorCoverage.specificCount++;
        else cat.colorCoverage.unspecifiedCount++;
    }

    const cohortList = (['0_30d', '31_60d', '61_90d', '90d_plus', 'UNKNOWN_AGE'] as const).map((b) => {
        const entry = cohorts[b];
        return {
            ...entry,
            costValuePaise: params.costAccessGranted && entry.knownCostUnits > 0 ? entry.costValuePaise : null,
        };
    });

    const categories: CategoryIntelligenceSummary[] = [];
    for (const [categoryName, cat] of catAcc.entries()) {
        const totalSizeSold = [...cat.sizes.values()].reduce((s, r) => s + r.sold60Units, 0);
        const sizeDistribution: CategorySizeMetric[] = [...cat.sizes.entries()]
            .filter(([size]) => size !== 'UNSPECIFIED')
            .map(([size, r]) => ({
                size,
                stockUnits: r.stockUnits,
                sold60Units: r.sold60Units,
                salesSharePercent: totalSizeSold > 0 ? Math.round((r.sold60Units / totalSizeSold) * 1000) / 10 : 0,
            }))
            .sort((a, b) => (LETTER_ORDER[a.size] ?? 99) - (LETTER_ORDER[b.size] ?? 99) || a.size.localeCompare(b.size, undefined, { numeric: true }));

        let dominantFamily: GarmentSizeFamily = 'OTHER';
        let bestFamCount = 0;
        for (const [fam, cnt] of cat.families.entries()) {
            if (cnt > bestFamCount) {
                bestFamCount = cnt;
                dominantFamily = fam;
            }
        }

        const expectedCore =
            dominantFamily === 'TOP_LETTER'
                ? CORE_TOP_SIZES
                : dominantFamily === 'WAIST_NUMERIC'
                ? CORE_WAIST_SIZES
                : [];
        const missingCoreSizes = expectedCore.filter((sz) => {
            const metric = cat.sizes.get(sz);
            return !metric || metric.stockUnits === 0;
        });

        const trendPercent =
            cat.prev28Units > 0 ? Math.round(((cat.sold28Units - cat.prev28Units) / cat.prev28Units) * 1000) / 10 : null;
        const denom = cat.sold28Units + cat.totalUnits;
        const sellThrough28Percent = denom > 0 ? Math.round((cat.sold28Units / denom) * 1000) / 10 : null;
        const dailyRate = cat.sold28Units > 0 ? cat.sold28Units / 28 : cat.sold60Units > 0 ? cat.sold60Units / 60 : 0;
        const daysCoverEstimate = dailyRate > 0 ? Math.round(cat.totalUnits / dailyRate) : null;
        const deadSharePercent = cat.totalUnits > 0 ? Math.round((cat.deadUnits / cat.totalUnits) * 1000) / 10 : 0;
        const capitalSharePercent =
            totalRetailValuePaise > 0 ? Math.round((cat.stockRetailPaise / totalRetailValuePaise) * 1000) / 10 : 0;

        let healthTag: CategoryIntelligenceSummary['healthTag'] = 'HEALTHY';
        if (deadSharePercent >= 35 || (daysCoverEstimate !== null && daysCoverEstimate >= 120 && cat.totalUnits >= 10)) {
            healthTag = 'OVERSTOCKED';
        } else if (trendPercent !== null && trendPercent <= -25) {
            healthTag = 'DECLINING';
        } else if (missingCoreSizes.length >= 2 && cat.sold28Units >= 4) {
            healthTag = 'LOW_COVERAGE';
        } else if ((sellThrough28Percent ?? 0) >= 35 && (trendPercent ?? 0) >= 0) {
            healthTag = 'STAR';
        }

        categories.push({
            categoryName,
            skuCount: cat.skuCount,
            totalUnits: cat.totalUnits,
            stockRetailPaise: cat.stockRetailPaise,
            stockCostPaise: params.costAccessGranted && cat.knownCostUnits > 0 ? cat.stockCostPaise : null,
            capitalSharePercent,
            sold28Units: cat.sold28Units,
            prev28Units: cat.prev28Units,
            sold60Units: cat.sold60Units,
            trendPercent,
            sellThrough28Percent,
            daysCoverEstimate,
            deadUnits: cat.deadUnits,
            deadSharePercent,
            unknownCostUnits: cat.unknownCostUnits,
            avgSellingPricePaise: cat.sold60Units > 0 && cat.revenue60Paise > 0 ? Math.round(cat.revenue60Paise / cat.sold60Units) : null,
            sizeFamily: dominantFamily,
            sizeDistribution,
            missingCoreSizes,
            colorCoverage: cat.colorCoverage,
            healthTag,
        });
    }
    categories.sort((a, b) => b.stockRetailPaise - a.stockRetailPaise || b.sold28Units - a.sold28Units);

    // Product-level size-curve imbalance detection
    const sizeCurveGaps: SizeCurveGapSummary[] = [];
    for (const [productId, siblings] of variantsByProduct.entries()) {
        if (siblings.length < 2) continue;
        const outPopular: Array<{ size: string; sold60: number }> = [];
        const trappedSlow: Array<{ size: string; stock: number; sold60: number }> = [];
        for (const s of siblings) {
            const st = params.variantStats[s.id] || { net60: 0 };
            const sizeLabel = normalizeGarmentSize(s.size);
            if (s.stock <= 0 && st.net60 >= 3) {
                outPopular.push({ size: sizeLabel, sold60: st.net60 });
            } else if (s.stock >= 2 && st.net60 <= 1) {
                trappedSlow.push({ size: sizeLabel, stock: s.stock, sold60: st.net60 });
            }
        }
        if (outPopular.length > 0 && trappedSlow.length > 0) {
            sizeCurveGaps.push({
                productId,
                productName: siblings[0].productName,
                categoryName: siblings[0].categoryName,
                outOfStockPopularSizes: outPopular,
                trappedSlowSizes: trappedSlow,
                summary: `${siblings[0].productName}: core sizes ${outPopular.map((x) => x.size).join(', ')} sold out while ${trappedSlow
                    .map((x) => `${x.size} (${x.stock} pcs)`)
                    .join(', ')} remain unsold.`,
            });
        }
    }

    decliningItems.sort((a, b) => b.dropPercent - a.dropPercent || b.stock - a.stock);

    return {
        generatedForDate: today,
        totalActiveSkus: active.length,
        totalActiveUnits,
        totalRetailValuePaise,
        totalCostValuePaise: params.costAccessGranted && anyKnownCost ? totalCostKnownPaise : null,
        ageingCohorts: cohortList,
        categories,
        sizeCurveGaps: sizeCurveGaps.slice(0, 25),
        decliningItems: decliningItems.slice(0, 25),
        gatingByVariantId,
        confidenceAudit,
    };
}

export function evaluatePurchaseFinancials(input: PurchaseFinancialInput): PurchaseFinancialEvaluation {
    const qty = Math.max(1, Math.round(Number(input.quantity || 0)));
    const minMarginPct = Math.max(0, Math.min(60, Number(input.minGrossMarginPercent ?? 15)));
    const gstMode = input.gstMode || 'EXCLUSIVE';
    const inputGstPct = Math.max(0, Math.min(28, Number(input.inputGstPercent ?? 5)));
    const missing: string[] = [];

    const unitCostRaw = input.unitCostPaise;
    const costKnown = typeof unitCostRaw === 'number' && Number.isFinite(unitCostRaw) && unitCostRaw > 0;
    const sellRaw = input.proposedSellingPricePaise;
    const sellingPriceKnown = typeof sellRaw === 'number' && Number.isFinite(sellRaw) && sellRaw > 0;

    const defaultOutGst = sellingPriceKnown && sellRaw! > 100_000 ? 12 : 5;
    const outputGstPercent = Math.max(0, Math.min(28, Number(input.outputGstPercent ?? defaultOutGst)));

    let gstThresholdWarning: string | null = null;
    if (sellingPriceKnown && sellRaw! > 100_000 && outputGstPercent < 12) {
        gstThresholdWarning = `Selling price ₹${Math.round(sellRaw! / 100)} exceeds ₹1,000; check Indian apparel GST 12% threshold vs ${outputGstPercent}% assumed.`;
    }

    if (!costKnown) {
        missing.push('Unit purchase cost is unknown — cannot compute landed cost, gross profit, or break-even quantity.');
        if (!sellingPriceKnown) missing.push('Proposed selling price is missing.');
        return {
            quantity: qty,
            costKnown: false,
            sellingPriceKnown,
            gstTreatmentNote: `${gstMode === 'INCLUSIVE' ? 'GST-inclusive' : `Base + ${inputGstPct}% GST`} (cost pending)`,
            gstThresholdWarning,
            baseUnitCostPaise: null,
            inputGstPerPiecePaise: null,
            allocatedFreightPerPiecePaise: null,
            cashLandedCostPerPiecePaise: null,
            effectiveCostPerPiecePaise: null,
            totalInvestmentPaise: null,
            proposedSellingPricePaise: sellingPriceKnown ? Math.round(sellRaw!) : null,
            mrpPaise: input.mrpPaise && input.mrpPaise > 0 ? Math.round(input.mrpPaise) : null,
            outputGstPercent,
            netSellingRealizationPaise: sellingPriceKnown ? Math.round(sellRaw! / (1 + outputGstPercent / 100)) : null,
            grossProfitPerPiecePaise: null,
            grossMarginPercent: null,
            breakEvenUnits: null,
            cashRecoveryDaysExpected: null,
            expectedSellThroughPercent: null,
            scenarios: [],
            missingInformation: missing,
        };
    }

    const baseUnitCostPaise =
        gstMode === 'INCLUSIVE' ? Math.round(unitCostRaw! / (1 + inputGstPct / 100)) : Math.round(unitCostRaw!);
    const inputGstPerPiecePaise =
        gstMode === 'INCLUSIVE'
            ? Math.max(0, Math.round(unitCostRaw!) - baseUnitCostPaise)
            : Math.round((baseUnitCostPaise * inputGstPct) / 100);
    const freightAllocatedTotal = Math.max(0, Math.round(input.freightTotalPaise || 0));
    const otherPerPiece = Math.max(0, Math.round(input.otherPerPiecePaise || 0));
    const allocatedFreightPerPiecePaise = Math.round(freightAllocatedTotal / qty) + otherPerPiece;

    const cashLandedCostPerPiecePaise = baseUnitCostPaise + inputGstPerPiecePaise + allocatedFreightPerPiecePaise;
    const effectiveCostPerPiecePaise = input.gstCreditEligible
        ? baseUnitCostPaise + allocatedFreightPerPiecePaise
        : cashLandedCostPerPiecePaise;
    const totalInvestmentPaise = cashLandedCostPerPiecePaise * qty;

    const gstTreatmentNote = input.gstCreditEligible
        ? `ITC-eligible basis: unit cost excl. refundable ${inputGstPct}% input GST + freight; cash outflow still includes GST upfront.`
        : `Cash landed basis (${inputGstPct}% input GST ${gstMode.toLowerCase()} + freight included in piece cost; conservative non-ITC view).`;

    if (!sellingPriceKnown) {
        missing.push('Proposed selling price is missing — cannot compute gross margin, break-even, or scenarios.');
        return {
            quantity: qty,
            costKnown: true,
            sellingPriceKnown: false,
            gstTreatmentNote,
            gstThresholdWarning,
            baseUnitCostPaise,
            inputGstPerPiecePaise,
            allocatedFreightPerPiecePaise,
            cashLandedCostPerPiecePaise,
            effectiveCostPerPiecePaise,
            totalInvestmentPaise,
            proposedSellingPricePaise: null,
            mrpPaise: input.mrpPaise && input.mrpPaise > 0 ? Math.round(input.mrpPaise) : null,
            outputGstPercent,
            netSellingRealizationPaise: null,
            grossProfitPerPiecePaise: null,
            grossMarginPercent: null,
            breakEvenUnits: null,
            cashRecoveryDaysExpected: null,
            expectedSellThroughPercent: null,
            scenarios: [],
            missingInformation: missing,
        };
    }

    const sellPaise = Math.round(sellRaw!);
    const mrpPaise = Math.max(sellPaise, Math.round(input.mrpPaise || sellPaise));
    const netSellingRealizationPaise = Math.round(sellPaise / (1 + outputGstPercent / 100));
    const grossProfitPerPiecePaise = netSellingRealizationPaise - effectiveCostPerPiecePaise;
    const grossMarginPercent =
        netSellingRealizationPaise > 0
            ? Math.round((grossProfitPerPiecePaise / netSellingRealizationPaise) * 1000) / 10
            : 0;

    const breakEvenUnitsRaw =
        netSellingRealizationPaise > 0 ? Math.ceil(totalInvestmentPaise / netSellingRealizationPaise) : null;
    const breakEvenUnits = breakEvenUnitsRaw !== null && breakEvenUnitsRaw <= qty ? breakEvenUnitsRaw : null;

    if (grossMarginPercent < minMarginPct) {
        missing.push(`Margin (${grossMarginPercent}%) is below store target minimum of ${minMarginPct}%.`);
    }

    const dailyRate =
        typeof input.expectedDailySalesRate === 'number' && input.expectedDailySalesRate > 0
            ? input.expectedDailySalesRate
            : null;
    const leadDays = Math.max(0, Math.round(input.leadTimeDays ?? 7));

    const buildScenario = (
        scenario: FinancialScenarioResult['scenario'],
        label: string,
        fullRatio: number,
        clearRatio: number,
        clearDiscPct: number,
        velMultiplier: number,
        summaryPrefix: string
    ): FinancialScenarioResult => {
        const fullUnits = Math.min(qty, Math.max(0, Math.round(qty * fullRatio)));
        const remAfterFull = Math.max(0, qty - fullUnits);
        const clearUnits =
            clearRatio > 0 ? Math.min(remAfterFull, Math.max(0, Math.round(qty * clearRatio))) : 0;
        const unsoldUnits = Math.max(0, qty - fullUnits - clearUnits);
        const clearSellPaise = Math.round((sellPaise * (100 - clearDiscPct)) / 100);
        const clearNetPaise = Math.round(clearSellPaise / (1 + outputGstPercent / 100));

        const totalNetRevenuePaise = fullUnits * netSellingRealizationPaise + clearUnits * clearNetPaise;
        const totalCostBasis = effectiveCostPerPiecePaise * qty;
        const totalGrossProfitPaise = totalNetRevenuePaise - totalCostBasis;
        const scMargin =
            totalNetRevenuePaise > 0 ? Math.round((totalGrossProfitPaise / totalNetRevenuePaise) * 1000) / 10 : 0;
        const roi =
            totalInvestmentPaise > 0 ? Math.round((totalGrossProfitPaise / totalInvestmentPaise) * 1000) / 10 : 0;

        const recoveryDays =
            dailyRate && breakEvenUnits !== null
                ? leadDays + Math.ceil(breakEvenUnits / Math.max(0.05, dailyRate * velMultiplier))
                : null;

        return {
            scenario,
            label,
            fullPriceUnits: fullUnits,
            clearanceUnits: clearUnits,
            unsoldUnits,
            clearanceDiscountPercent: clearDiscPct,
            clearancePricePaise: clearSellPaise,
            netRevenuePaise: totalNetRevenuePaise,
            grossProfitPaise: totalGrossProfitPaise,
            grossMarginPercent: scMargin,
            roiOnInvestmentPercent: roi,
            estimatedRecoveryDays: recoveryDays,
            summary: `${summaryPrefix}: ${fullUnits} full-price${
                clearUnits > 0 ? `, ${clearUnits} cleared at ${clearDiscPct}% off` : ''
            }${unsoldUnits > 0 ? `, ${unsoldUnits} unsold` : ''} → Net ₹${Math.round(
                totalNetRevenuePaise / 100
            ).toLocaleString('en-IN')}, Profit ${totalGrossProfitPaise >= 0 ? '+' : ''}₹${Math.round(
                totalGrossProfitPaise / 100
            ).toLocaleString('en-IN')} (${roi}% ROI).`,
        };
    };

    const scenarios: FinancialScenarioResult[] = [
        buildScenario('OPTIMISTIC', 'Optimistic (Full-price sell-through)', 1.0, 0, 0, 1.3, 'Best case'),
        buildScenario('EXPECTED', 'Expected (80% full + 15% light clearance)', 0.8, 0.15, 15, 1.0, 'Expected case'),
        buildScenario('PESSIMISTIC', 'Pessimistic (55% full + 30% heavy clearance + 15% unsold)', 0.55, 0.3, 25, 0.65, 'Downside case'),
    ];

    return {
        quantity: qty,
        costKnown: true,
        sellingPriceKnown: true,
        gstTreatmentNote,
        gstThresholdWarning,
        baseUnitCostPaise,
        inputGstPerPiecePaise,
        allocatedFreightPerPiecePaise,
        cashLandedCostPerPiecePaise,
        effectiveCostPerPiecePaise,
        totalInvestmentPaise,
        proposedSellingPricePaise: sellPaise,
        mrpPaise,
        outputGstPercent,
        netSellingRealizationPaise,
        grossProfitPerPiecePaise,
        grossMarginPercent,
        breakEvenUnits,
        cashRecoveryDaysExpected: scenarios[1].estimatedRecoveryDays,
        expectedSellThroughPercent: 95,
        scenarios,
        missingInformation: missing,
    };
}

export function parseSupplierQuoteText(rawText: string): ParsedSupplierQuotation {
    const text = String(rawText || '').trim();
    const numAfter = (regex: RegExp): number | null => {
        const m = text.match(regex);
        if (!m || !m[1]) return null;
        const clean = Number(m[1].replace(/,/g, ''));
        return Number.isFinite(clean) && clean >= 0 ? clean : null;
    };

    const supplierMatch = text.match(/(?:supplier|vendor|mill|wholesaler|from)\s*[:\-]\s*([^\n,;]{2,60})/i);
    const supplierName = supplierMatch ? supplierMatch[1].trim() : null;

    const quantity = numAfter(/(?:qty|quantity|pieces|pcs|order)\s*[:=\-]?\s*(\d{1,5})\b/i)
        ?? numAfter(/\b(\d{1,4})\s*(?:pcs|pieces|units)\b/i);
    const moq = numAfter(/\bmoq\s*[:=\-]?\s*(\d{1,4})\b/i);
    const unitCostRupees =
        numAfter(/(?:unit\s*cost|rate|cost|wholesale|purchase\s*price|@)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i)
        ?? numAfter(/(?:rs\.?|₹)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:\/|\s*per\s*pc|\s*each|\s*cost)/i);
    const mrpRupees = numAfter(/\bmrp\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
    const proposedSellingRupees = numAfter(/(?:sell(?:ing)?(?:\s*price)?|sp|retail)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
    const gstPercent = numAfter(/\bgst\s*[:=\-]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%?/i)
        ?? numAfter(/(\d{1,2}(?:\.\d{1,2})?)\s*%\s*gst\b/i);
    const freightRupees = numAfter(/(?:freight|transport|shipping|delivery\s*charge)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
    const deliveryDays = numAfter(/(?:delivery|dispatch|lead\s*time)\s*[:=\-]?\s*(?:in\s*)?(\d{1,3})\s*(?:day|days|d)\b/i);
    const gsm = numAfter(/(\d{2,3})\s*gsm\b/i);

    const termsMatch = text.match(/(?:payment(?:\s*terms)?|terms)\s*[:\-]\s*([^\n.;]{3,60})/i)
        || text.match(/\b(\d{1,3}\s*days?\s*credit|advance|cod|cash\s*on\s*delivery|50%\s*advance)\b/i);
    const paymentTerms = termsMatch ? termsMatch[1].trim() : null;

    const fabricMatches = text.match(/\b(100%\s*cotton|cotton|linen|fleece|french\s*terry|terry|lycra|denim|rayon|polyester|twill|khadi|oxford|poplin|hoodie|sweatshirt)\b/gi) || [];
    const fabricOrQuality = fabricMatches.length > 0 ? [...new Set(fabricMatches.map((m) => m.trim()))].join(', ') : null;

    const sizeSet = new Set<string>();
    const sizeTokens = text.match(/\b(XS|XXL|2XL|3XL|4XL|S|M|L|XL|28|30|32|34|36|38|40|Single|Double|Free Size)\b/g) || [];
    for (const st of sizeTokens) sizeSet.add(normalizeGarmentSize(st));

    const explicitColors = text.match(/\b(White|Black|Navy|Blue|Khaki|Olive|Grey|Gray|Maroon|Beige|Brown|Cream|Green|Red|Mustard)\b/gi) || [];
    const hasAssortedColorWord = /\b(color|colour|assorted|mixed|multi)\b/i.test(text);
    const colours = [...new Set(explicitColors.map((c) => c[0].toUpperCase() + c.slice(1).toLowerCase()))];
    if (hasAssortedColorWord && !colours.includes('Color')) colours.unshift('Color');

    const extractedFieldsCount = [
        supplierName,
        quantity,
        moq,
        unitCostRupees,
        mrpRupees,
        proposedSellingRupees,
        gstPercent,
        freightRupees,
        deliveryDays,
        paymentTerms,
        fabricOrQuality,
        sizeSet.size > 0 ? 'sz' : null,
    ].filter((x) => x !== null).length;

    return {
        supplierName,
        productDescription: text.split(/\r?\n/)[0].slice(0, 120),
        quantity,
        moq,
        unitCostRupees,
        gstPercent,
        freightRupees,
        proposedSellingRupees,
        mrpRupees,
        paymentTerms,
        deliveryDays,
        fabricOrQuality,
        gsm,
        sizes: [...sizeSet],
        colours,
        usesSimplifiedColorAssortment: colours.includes('Color') || colours.length === 0,
        extractedFieldsCount,
    };
}

export function evaluatePurchaseDecision(input: PurchaseDecisionInput): PurchaseDecisionResult {
    const parsedQuotation = input.quotationText ? parseSupplierQuoteText(input.quotationText) : null;
    const productName = String(input.productName || parsedQuotation?.productDescription || 'Proposed Garment').trim();
    const minMarginPct = Math.max(5, Math.min(60, Number(input.minGrossMarginPercent ?? 15)));

    const inv =
        input.inventoryIntelligence ||
        analyzeInventoryIntelligence({
            todayIsoDate: input.todayIsoDate,
            costAccessGranted: input.costAccessGranted,
            variants: input.variants,
            variantStats: input.variantStats,
        });

    const catInput = String(input.categoryName || '').trim();
    const keywords = productName
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !['mens', 'boys', 'shirt', 'shirts', 'wear', 'new', 'season', 'pack'].includes(w));

    const catSummary =
        (catInput
            ? inv.categories.find((c) => c.categoryName.toLowerCase() === catInput.toLowerCase()) ||
              inv.categories.find((c) => c.categoryName.toLowerCase().includes(catInput.toLowerCase()))
            : null) ||
        inv.categories.find((c) => productName.toLowerCase().includes(c.categoryName.toLowerCase()));

    const effectiveCategoryName = catInput || catSummary?.categoryName || 'Uncategorized / New Category';
    const activeVariants = input.variants.filter((v) => v.isActive && !v.isPrepared);
    const matchingVariants = activeVariants.filter((v) => {
        const hay = `${v.productName} ${v.categoryName} ${v.brand || ''} ${v.fabric || ''}`.toLowerCase();
        if (catInput && v.categoryName.toLowerCase().includes(catInput.toLowerCase())) {
            return keywords.length === 0 || keywords.some((kw) => hay.includes(kw));
        }
        return keywords.length > 0 && keywords.some((kw) => hay.includes(kw));
    });

    const onHandUnits = matchingVariants.reduce((s, v) => s + Math.max(0, v.stock), 0);
    let sold28Matching = 0;
    let sold60Matching = 0;
    for (const v of matchingVariants) {
        const st = input.variantStats[v.id];
        if (st) {
            sold28Matching += Math.max(0, st.net28);
            sold60Matching += Math.max(0, st.net60);
        }
    }

    const inquiryTokens = [...new Set([...(catInput ? [catInput.toLowerCase()] : []), ...keywords])];
    const matchingInquiriesCount = (input.inboundInquiryTexts || []).filter((t) => {
        const low = String(t || '').toLowerCase();
        return inquiryTokens.some((tok) => tok.length >= 3 && low.includes(tok));
    }).length;

    const unitCostPaise =
        input.unitCostPaise != null
            ? input.unitCostPaise
            : parsedQuotation?.unitCostRupees != null
            ? Math.round(parsedQuotation.unitCostRupees * 100)
            : null;
    const proposedSellingPricePaise =
        input.proposedSellingPricePaise != null
            ? input.proposedSellingPricePaise
            : parsedQuotation?.proposedSellingRupees != null
            ? Math.round(parsedQuotation.proposedSellingRupees * 100)
            : null;
    const mrpPaise =
        input.mrpPaise != null
            ? input.mrpPaise
            : parsedQuotation?.mrpRupees != null
            ? Math.round(parsedQuotation.mrpRupees * 100)
            : null;
    const gstPercent =
        input.inputGstPercent != null ? input.inputGstPercent : parsedQuotation?.gstPercent ?? 5;
    const freightTotalPaise =
        input.freightTotalPaise != null
            ? input.freightTotalPaise
            : parsedQuotation?.freightRupees != null
            ? Math.round(parsedQuotation.freightRupees * 100)
            : 0;
    const moq = input.moq ?? parsedQuotation?.moq ?? null;
    const paymentTerms = input.paymentTerms ?? parsedQuotation?.paymentTerms ?? null;
    const deliveryDays = input.deliveryDays ?? parsedQuotation?.deliveryDays ?? 7;

    // Velocity estimation
    const matchingDaily = sold28Matching > 0 ? sold28Matching / 28 : sold60Matching > 0 ? sold60Matching / 60 : 0;
    const catDaily = catSummary
        ? catSummary.sold28Units > 0
            ? catSummary.sold28Units / 28
            : catSummary.sold60Units > 0
            ? catSummary.sold60Units / 60
            : 0
        : 0;
    const estimatedDailyRate =
        matchingDaily > 0 ? Math.round(matchingDaily * 100) / 100 : catDaily > 0 ? Math.round(Math.min(catDaily * 0.35, 1.5) * 100) / 100 : null;
    const rateBasis: EvidenceTag =
        matchingDaily > 0 ? 'ACTUAL_STORE_DATA' : catDaily > 0 ? 'ESTIMATE' : 'UNKNOWN';

    const proposedQty = Math.max(1, Math.round(Number(input.proposedQty ?? parsedQuotation?.quantity ?? moq ?? 24)));

    // Benchmark against historical past PurchaseInvoice lines
    const comparableLines = (input.pastPurchaseLines || []).filter((line) => {
        if (line.landedUnitCostPaise <= 0) return false;
        const low = `${line.productName} ${line.categoryName || ''}`.toLowerCase();
        if (catInput && line.categoryName && line.categoryName.toLowerCase().includes(catInput.toLowerCase())) return true;
        return keywords.some((kw) => low.includes(kw));
    });
    const sortedPast = [...comparableLines].sort((a, b) => a.landedUnitCostPaise - b.landedUnitCostPaise);
    const historicalMedianLandedPaise =
        sortedPast.length > 0 ? sortedPast[Math.floor(sortedPast.length / 2)].landedUnitCostPaise : null;
    const historicalMinLandedPaise = sortedPast.length > 0 ? sortedPast[0].landedUnitCostPaise : null;
    const historicalMaxLandedPaise = sortedPast.length > 0 ? sortedPast[sortedPast.length - 1].landedUnitCostPaise : null;
    const latestLine = [...comparableLines].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate))[0] || null;

    const financials = evaluatePurchaseFinancials({
        quantity: proposedQty,
        unitCostPaise: input.costAccessGranted ? unitCostPaise : null,
        inputGstPercent: gstPercent,
        gstMode: input.gstMode || 'EXCLUSIVE',
        gstCreditEligible: input.gstCreditEligible,
        freightTotalPaise,
        proposedSellingPricePaise,
        mrpPaise,
        outputGstPercent: input.outputGstPercent,
        expectedDailySalesRate: estimatedDailyRate ?? 0.5,
        leadTimeDays: deliveryDays,
        minGrossMarginPercent: minMarginPct,
    });

    const quotedVsMedianPercent =
        financials.cashLandedCostPerPiecePaise !== null && historicalMedianLandedPaise && historicalMedianLandedPaise > 0
            ? Math.round(((financials.cashLandedCostPerPiecePaise - historicalMedianLandedPaise) / historicalMedianLandedPaise) * 1000) / 10
            : null;

    // Decision logic
    const risks: string[] = [];
    const negotiationTargets: string[] = [];
    const evidence: PurchaseEvidenceItem[] = [];
    const missingInformation = [...financials.missingInformation];

    if (matchingVariants.length > 0) {
        evidence.push({
            tag: 'ACTUAL_STORE_DATA',
            detail: `Found ${matchingVariants.length} matching SKU(s) on hand (${onHandUnits} pcs, ${sold28Matching} sold in 28d, ${sold60Matching} in 60d).`,
        });
    } else if (catSummary) {
        evidence.push({
            tag: 'ACTUAL_STORE_DATA',
            detail: `No direct style match stocked yet; category "${catSummary.categoryName}" holds ${catSummary.totalUnits} pcs and sold ${catSummary.sold28Units} pcs in 28d.`,
        });
    } else {
        evidence.push({
            tag: 'UNKNOWN',
            detail: `Never-stocked item/category ("${effectiveCategoryName}"): zero internal POS sales history exists to rely on.`,
        });
        missingInformation.push('No prior POS product-level sales history exists for this style — initial quantity should be kept as a small trial.');
    }

    if (matchingInquiriesCount > 0) {
        evidence.push({
            tag: 'ACTUAL_STORE_DATA',
            detail: `${matchingInquiriesCount} recent WhatsApp/customer inquiry message(s) mentioned matching items.`,
        });
    }

    if (historicalMedianLandedPaise !== null) {
        evidence.push({
            tag: 'ACTUAL_STORE_DATA',
            detail: `${comparableLines.length} past purchase line(s) for similar goods: landed median ₹${Math.round(
                historicalMedianLandedPaise / 100
            )} (range ₹${Math.round((historicalMinLandedPaise || 0) / 100)}–₹${Math.round(
                (historicalMaxLandedPaise || 0) / 100
            )}).`,
        });
    }

    if (input.seasonalHint) {
        evidence.push({
            tag: input.seasonalHint.evidenceTag || 'ASSUMPTION',
            detail: `${input.seasonalHint.windowLabel}: ${input.seasonalHint.summary}`,
        });
    } else {
        missingInformation.push('Live Kerala weather & local festival check not supplied to this evaluator (run with seasonal assessment in Phase 4).');
    }

    for (const ext of input.externalBenchmarks || []) {
        evidence.push({
            tag: 'EXTERNAL_RESEARCH',
            detail: `[${ext.source}, ${ext.researchDate}] ${ext.finding}`,
        });
    }

    if (catSummary && catSummary.deadSharePercent >= 30) {
        risks.push(`${catSummary.deadSharePercent}% of existing "${catSummary.categoryName}" stock (${catSummary.deadUnits} pcs) is already dead/unmoved.`);
    }
    if (catSummary && catSummary.trendPercent !== null && catSummary.trendPercent <= -20) {
        risks.push(`"${catSummary.categoryName}" category sales declined ${catSummary.trendPercent}% vs prior 28 days.`);
    }
    if (financials.gstThresholdWarning) risks.push(financials.gstThresholdWarning);
    if (!paymentTerms) missingInformation.push('Supplier payment terms (advance vs credit days) not specified.');

    let verdict: PurchaseVerdict = 'INVESTIGATE_FURTHER';
    let confidence: PurchaseDecisionResult['confidence'] = 'MEDIUM';
    let recommendedQty = proposedQty;
    let nextAction = '';

    const isNeverStocked = matchingVariants.length === 0;
    const catDeadPct = catSummary?.deadSharePercent ?? 0;
    const catCover = catSummary?.daysCoverEstimate ?? null;
    const expectedScenario = financials.scenarios.find((s) => s.scenario === 'EXPECTED') || null;
    const pessimisticScenario = financials.scenarios.find((s) => s.scenario === 'PESSIMISTIC') || null;

    if (!financials.costKnown || !financials.sellingPriceKnown) {
        verdict = 'INVESTIGATE_FURTHER';
        confidence = 'LOW';
        recommendedQty = isNeverStocked ? Math.min(proposedQty, 12) : proposedQty;
        nextAction = !input.costAccessGranted
            ? 'Run this purchase evaluation with an Owner/Admin session that has cost-price permission.'
            : 'Obtain supplier unit rate, GST %, freight estimate, and target selling price before placing an order.';
    } else if (
        (financials.grossMarginPercent ?? 0) < 5 ||
        (expectedScenario && expectedScenario.grossProfitPaise <= 0) ||
        (catDeadPct >= 40 && (catCover ?? 0) >= 120) ||
        (input.seasonalHint?.suitability === 'POOR' && proposedQty >= 20)
    ) {
        verdict = 'REJECT';
        confidence = matchingVariants.length > 0 || (financials.grossMarginPercent ?? 0) < 5 ? 'HIGH' : 'MEDIUM';
        recommendedQty = 0;
        if ((financials.grossMarginPercent ?? 0) < 5) {
            risks.push(`Net margin is only ${financials.grossMarginPercent}% after GST & freight — virtually no profit buffer for clearance.`);
        }
        if (input.seasonalHint?.suitability === 'POOR') {
            risks.push(`Seasonal timing mismatch: ${input.seasonalHint.summary}`);
        }
        nextAction = 'Decline this order or hold until dead stock in the category is cleared and unit economics improve.';
    } else if (
        (quotedVsMedianPercent !== null && quotedVsMedianPercent >= 10) ||
        (financials.grossMarginPercent ?? 0) < minMarginPct ||
        (moq !== null && estimatedDailyRate && moq > Math.max(24, Math.ceil(estimatedDailyRate * 75)))
    ) {
        verdict = 'NEGOTIATE';
        confidence = historicalMedianLandedPaise ? 'HIGH' : 'MEDIUM';
        if (quotedVsMedianPercent !== null && quotedVsMedianPercent >= 10 && historicalMedianLandedPaise) {
            const targetPrice = Math.round(historicalMedianLandedPaise / 100);
            negotiationTargets.push(
                `Ask supplier to match ≤ ₹${targetPrice}/pc landed (current quote is +${quotedVsMedianPercent}% above your past ₹${targetPrice} median rate).`
            );
            risks.push(`Quoted landed cost is ${quotedVsMedianPercent}% above your historical benchmark.`);
        }
        if ((financials.grossMarginPercent ?? 0) < minMarginPct) {
            negotiationTargets.push(
                `Push unit cost down or verify retail price so net margin clears your ${minMarginPct}% minimum (currently ${financials.grossMarginPercent}%).`
            );
        }
        if (moq !== null && estimatedDailyRate && moq > Math.max(24, Math.ceil(estimatedDailyRate * 75))) {
            const safeMoq = Math.max(12, Math.min(proposedQty, Math.ceil(estimatedDailyRate * 45)));
            negotiationTargets.push(`Request reducing MOQ from ${moq} pcs to ~${safeMoq} pcs (~45 days cover).`);
            recommendedQty = safeMoq;
            risks.push(`Supplier MOQ (${moq} pcs) exceeds 75 days of estimated demand.`);
        }
        nextAction = negotiationTargets[0] || 'Counter-offer lower unit cost / smaller MOQ or 30-day credit before committing cash.';
    } else if (
        isNeverStocked ||
        catDeadPct >= 25 ||
        input.seasonalHint?.suitability === 'MODERATE' ||
        (pessimisticScenario && pessimisticScenario.grossProfitPaise < 0)
    ) {
        verdict = 'BUY_SMALL_QUANTITY';
        const trialCap = isNeverStocked
            ? Math.max(8, Math.min(20, Math.round((estimatedDailyRate ?? 0.5) * 30)))
            : Math.max(12, Math.min(proposedQty, Math.round((estimatedDailyRate ?? 0.6) * 35)));
        recommendedQty = moq && moq <= trialCap * 1.25 ? moq : Math.min(proposedQty, trialCap);
        confidence = catSummary ? 'MEDIUM' : 'LOW';
        if (recommendedQty < proposedQty) {
            risks.push(`Scaled down from ${proposedQty} pcs to ${recommendedQty} pcs to protect working capital against slow sizes or unproven demand.`);
        }
        nextAction = `Place a small ${recommendedQty}-piece trial order across core sizes first; expand only after 21–30 days sell-through.`;
    } else {
        verdict = 'BUY';
        confidence = matchingVariants.length > 0 && historicalMedianLandedPaise !== null ? 'HIGH' : 'MEDIUM';
        recommendedQty = Math.max(moq || 1, proposedQty);
        nextAction = `Proceed with ${recommendedQty} pcs after confirming size split and delivery within ${deliveryDays} days.`;
    }

    // Recompute financials at recommendedQty if scaled down & > 0
    const finalFinancials =
        recommendedQty > 0 && recommendedQty !== proposedQty && financials.costKnown
            ? evaluatePurchaseFinancials({
                  quantity: recommendedQty,
                  unitCostPaise: input.costAccessGranted ? unitCostPaise : null,
                  inputGstPercent: gstPercent,
                  gstMode: input.gstMode || 'EXCLUSIVE',
                  gstCreditEligible: input.gstCreditEligible,
                  freightTotalPaise,
                  proposedSellingPricePaise,
                  mrpPaise,
                  outputGstPercent: input.outputGstPercent,
                  expectedDailySalesRate: estimatedDailyRate ?? 0.5,
                  leadTimeDays: deliveryDays,
                  minGrossMarginPercent: minMarginPct,
              })
            : financials;

    // Size allocation from Zain's actual category demand (or tagged assumption fallback)
    const sizeDistribution: PurchaseSizeAllocationRow[] = [];
    if (recommendedQty > 0) {
        const offeredNorm = (input.sizesOffered?.length ? input.sizesOffered : parsedQuotation?.sizes || []).map(normalizeGarmentSize);
        const catSizeRows = (catSummary?.sizeDistribution || []).filter((s) => s.sold60Units > 0);
        let weights: Array<{ size: string; weight: number; basis: EvidenceTag; note: string }> = [];

        if (catSizeRows.length > 0) {
            const scoped = offeredNorm.length > 0 ? catSizeRows.filter((c) => offeredNorm.includes(c.size)) : catSizeRows;
            const totalW = scoped.reduce((s, r) => s + r.sold60Units, 0);
            if (totalW > 0) {
                weights = scoped.map((r) => ({
                    size: r.size,
                    weight: r.sold60Units / totalW,
                    basis: 'ACTUAL_STORE_DATA' as EvidenceTag,
                    note: `${r.sold60Units} sold in 60d (${r.salesSharePercent}%)`,
                }));
            }
        }
        if (weights.length === 0) {
            const looksWaist =
                offeredNorm.some((s) => inferSizeFamily(s) === 'WAIST_NUMERIC') ||
                /jean|trouser|pant|denim|cargo|chino/i.test(`${productName} ${effectiveCategoryName}`);
            const fallbackCurve: Array<[string, number]> = looksWaist
                ? [['30', 0.2], ['32', 0.35], ['34', 0.3], ['36', 0.15]]
                : [['M', 0.3], ['L', 0.35], ['XL', 0.25], ['XXL', 0.1]];
            weights = fallbackCurve.map(([size, w]) => ({
                size,
                weight: w,
                basis: 'ASSUMPTION' as EvidenceTag,
                note: 'Standard menswear ratio (no category size history yet)',
            }));
        }

        const orderedWeights = [...weights].sort((a, b) => b.weight - a.weight);
        const counts = orderedWeights.map((w) => Math.max(0, Math.round(recommendedQty * w.weight)));
        let diff = recommendedQty - counts.reduce((s, c) => s + c, 0);
        for (let guard = 0; diff !== 0 && guard < 20; guard++) {
            const idx = guard % counts.length;
            if (diff > 0) {
                counts[idx]++;
                diff--;
            } else if (counts[idx] > 0) {
                counts[idx]--;
                diff++;
            }
        }
        orderedWeights.forEach((w, idx) => {
            const count = counts[idx];
            if (count > 0 || w.weight >= 0.1) {
                sizeDistribution.push({
                    size: w.size,
                    recommendedQty: count,
                    sharePercent: Math.round((count / recommendedQty) * 1000) / 10,
                    basis: w.basis,
                    note: w.note,
                });
            }
        });
        sizeDistribution.sort(
            (a, b) =>
                (LETTER_ORDER[a.size] ?? 99) - (LETTER_ORDER[b.size] ?? 99) ||
                a.size.localeCompare(b.size, undefined, { numeric: true })
        );
    }

    const offeredColours = input.coloursOffered?.length ? input.coloursOffered : parsedQuotation?.colours || [];
    const matchingColorVars = matchingVariants.filter((v) => v.color && !isGenericNeutralColor(v.color));
    const colourGuidance =
        matchingColorVars.length >= 2
            ? {
                  preservesSimplifiedColor: true,
                  offeredColours,
                  recommendation: `Focus ~70% on proven store neutrals (${[
                      ...new Set(matchingColorVars.slice(0, 4).map((v) => v.color!)),
                  ].join(', ')}) and keep remaining assortment tagged simply as 'Color'.`,
                  basis: 'ACTUAL_STORE_DATA' as EvidenceTag,
              }
            : {
                  preservesSimplifiedColor: true,
                  offeredColours,
                  recommendation:
                      "Keep bulk mixed shades tagged as 'Color' per store workflow; track only unmistakable fast-movers (White, Black, Khaki, Navy) individually when practical.",
                  basis: 'ASSUMPTION' as EvidenceTag,
              };

    const profitRange =
        finalFinancials.scenarios.length === 3
            ? {
                  pessimisticPaise: finalFinancials.scenarios[2].grossProfitPaise,
                  expectedPaise: finalFinancials.scenarios[1].grossProfitPaise,
                  optimisticPaise: finalFinancials.scenarios[0].grossProfitPaise,
              }
            : null;

    return {
        verdict,
        confidence,
        productName,
        categoryName: effectiveCategoryName,
        recommendedQuantity: recommendedQty,
        recommendedSizeDistribution: sizeDistribution,
        colourGuidance,
        expectedInvestmentPaise: recommendedQty > 0 ? finalFinancials.totalInvestmentPaise : 0,
        estimatedSellingPricePaise: finalFinancials.proposedSellingPricePaise,
        potentialGrossProfitRangePaise: profitRange,
        financials: finalFinancials,
        internalDemand: {
            matchingSkus: matchingVariants.length,
            onHandUnits,
            sold28MatchingUnits: sold28Matching,
            sold60MatchingUnits: sold60Matching,
            categoryStockUnits: catSummary?.totalUnits ?? 0,
            categorySold28Units: catSummary?.sold28Units ?? 0,
            categoryTrendPercent: catSummary?.trendPercent ?? null,
            categoryDeadSharePercent: catSummary?.deadSharePercent ?? null,
            matchingInquiriesCount,
            estimatedDailyRate,
            rateBasis,
        },
        benchmarkVsPastPurchases: {
            comparableLinesCount: comparableLines.length,
            historicalMedianLandedPaise,
            historicalMinLandedPaise,
            historicalMaxLandedPaise,
            latestSupplierName: latestLine?.supplierName || null,
            quotedVsMedianPercent,
            summary:
                historicalMedianLandedPaise !== null
                    ? `Past median landed cost ₹${Math.round(historicalMedianLandedPaise / 100)} (${comparableLines.length} lines, latest: ${latestLine?.supplierName}).`
                    : 'No comparable past purchase invoice rates recorded yet.',
        },
        risks,
        negotiationTargets,
        evidence,
        missingInformation: [...new Set(missingInformation)],
        recommendedNextAction: nextAction,
        parsedQuotation,
    };
}

export function allocateBuyingBudget(input: BudgetAllocationInput): BudgetAllocationResult {
    const budgetRaw = input.confirmedBudgetPaise;
    if (!input.costAccessGranted) {
        return {
            hasValidBudget: false,
            confirmedBudgetPaise: null,
            reserveBufferPaise: null,
            investableBudgetPaise: null,
            allocatedTotalPaise: 0,
            remainingUnallocatedPaise: null,
            allocations: [],
            categoryBreakdown: [],
            deferredOrSkipped: [],
            warnings: ['Cost-price permission is required to allocate purchase budgets across SKUs.'],
            missingInformation: ['Owner/Admin cost permission missing.'],
        };
    }

    if (typeof budgetRaw !== 'number' || !Number.isFinite(budgetRaw) || budgetRaw <= 0) {
        return {
            hasValidBudget: false,
            confirmedBudgetPaise: null,
            reserveBufferPaise: null,
            investableBudgetPaise: null,
            allocatedTotalPaise: 0,
            remainingUnallocatedPaise: null,
            allocations: [],
            categoryBreakdown: [],
            deferredOrSkipped: [],
            warnings: ['Confirmed rupee budget is required — never assume cash on hand without owner confirmation.'],
            missingInformation: ['Specify exact confirmed budget in rupees/paise (e.g. ₹50,000).'],
        };
    }

    const confirmedBudgetPaise = Math.round(budgetRaw);
    const reservePct = Math.max(0, Math.min(40, Number(input.reserveBufferPercent ?? 15)));
    const maxCatSharePct = Math.max(25, Math.min(100, Number(input.maxSingleCategorySharePercent ?? 45)));
    const reserveBufferPaise = Math.round((confirmedBudgetPaise * reservePct) / 100);
    const investableBudgetPaise = Math.max(0, confirmedBudgetPaise - reserveBufferPaise);
    const categoryCapPaise = Math.round((investableBudgetPaise * maxCatSharePct) / 100);

    const catMap = new Map<string, CategoryIntelligenceSummary>();
    for (const c of input.inventoryIntelligence?.categories || []) {
        catMap.set(c.categoryName.toLowerCase(), c);
    }
    const gating = input.inventoryIntelligence?.gatingByVariantId || {};

    const eligible: Array<{
        kind: 'RESTOCK' | 'NEW_TRIAL';
        id: string;
        name: string;
        category: string;
        size: string | null;
        color: string | null;
        maxQty: number;
        unitCostPaise: number;
        costConfidence: CostConfidenceTier;
        priorityScore: number;
        supplier: string | null;
        reason: string;
    }> = [];
    const deferredOrSkipped: BudgetAllocationResult['deferredOrSkipped'] = [];
    const warnings: string[] = [];
    let skippedUnknownCost = 0;

    for (const r of input.restockCandidates) {
        const gate = gating[r.variantId];
        if (gate && gate.decision !== 'ALLOW_REORDER') {
            deferredOrSkipped.push({ name: r.name, category: r.category, size: r.size, reason: gate.reason });
            continue;
        }
        if (!r.unitCostPaise || r.unitCostPaise <= 0 || r.costConfidence === 'UNKNOWN') {
            skippedUnknownCost++;
            deferredOrSkipped.push({
                name: r.name,
                category: r.category,
                size: r.size,
                reason: 'Purchase cost is unknown — verify supplier rate before allocating cash.',
            });
            continue;
        }
        const catStats = catMap.get(r.category.toLowerCase());
        if (catStats && catStats.deadSharePercent >= 40 && r.urgency !== 'CRITICAL') {
            deferredOrSkipped.push({
                name: r.name,
                category: r.category,
                size: r.size,
                reason: `Deferred because "${r.category}" already has ${catStats.deadSharePercent}% dead stock.`,
            });
            continue;
        }
        const urgencyBoost = r.urgency === 'CRITICAL' ? 100 : r.urgency === 'SOON' ? 60 : 30;
        const marginPct =
            r.sellingPricePaise > r.unitCostPaise
                ? ((r.sellingPricePaise - r.unitCostPaise) / r.sellingPricePaise) * 100
                : 0;
        const confidenceBoost = r.costConfidence === 'VERIFIED' ? 15 : 0;
        const score = Math.round(urgencyBoost + r.netUnits28 * 3 + Math.min(25, marginPct * 0.5) + confidenceBoost);
        eligible.push({
            kind: 'RESTOCK',
            id: r.variantId,
            name: r.name,
            category: r.category,
            size: r.size,
            color: r.color,
            maxQty: Math.max(1, Math.round(r.suggestedQty)),
            unitCostPaise: Math.round(r.unitCostPaise),
            costConfidence: r.costConfidence,
            priorityScore: score,
            supplier: r.lastSupplier,
            reason: `${r.urgency}: sold ${r.netUnits28} pcs/28d${r.daysCover != null ? `, ${r.daysCover}d cover left` : ''}`,
        });
    }

    for (const t of input.trialCandidates || []) {
        if (!t.unitCostPaise || t.unitCostPaise <= 0) {
            deferredOrSkipped.push({ name: t.title, category: t.category, size: null, reason: 'Trial unit cost unknown.' });
            continue;
        }
        eligible.push({
            kind: 'NEW_TRIAL',
            id: t.id,
            name: t.title,
            category: t.category,
            size: null,
            color: 'Color',
            maxQty: Math.max(1, Math.round(t.suggestedQty)),
            unitCostPaise: Math.round(t.unitCostPaise),
            costConfidence: 'ESTIMATED',
            priorityScore: Math.round(70 + (t.priorityBoost || 0)),
            supplier: null,
            reason: 'Approved seasonal / new-item trial allocation.',
        });
    }

    if (skippedUnknownCost > 0) {
        warnings.push(`${skippedUnknownCost} restock candidate(s) excluded from auto-allocation because landed cost is unknown.`);
    }

    eligible.sort((a, b) => b.priorityScore - a.priorityScore);

    let remainingBudget = investableBudgetPaise;
    const categorySpent = new Map<string, { paise: number; units: number }>();
    const allocations: BudgetAllocatedLine[] = [];

    for (const item of eligible) {
        if (remainingBudget < item.unitCostPaise) break;
        const catRec = categorySpent.get(item.category) || { paise: 0, units: 0 };
        const catHeadroom = Math.max(0, categoryCapPaise - catRec.paise);
        const usableForItem = Math.min(remainingBudget, catHeadroom);

        if (usableForItem < item.unitCostPaise) {
            deferredOrSkipped.push({
                name: item.name,
                category: item.category,
                size: item.size,
                reason: `Held by ${maxCatSharePct}% single-category concentration cap or remaining budget.`,
            });
            continue;
        }

        const affordableQty = Math.floor(usableForItem / item.unitCostPaise);
        const qty = Math.min(item.maxQty, affordableQty);
        if (qty <= 0) continue;

        const spend = qty * item.unitCostPaise;
        remainingBudget -= spend;
        catRec.paise += spend;
        catRec.units += qty;
        categorySpent.set(item.category, catRec);

        allocations.push({
            kind: item.kind,
            id: item.id,
            name: item.name,
            category: item.category,
            size: item.size,
            color: item.color,
            qty,
            unitCostPaise: item.unitCostPaise,
            allocatedPaise: spend,
            costConfidence: item.costConfidence,
            priorityScore: item.priorityScore,
            supplier: item.supplier,
            reason: qty < item.maxQty ? `${item.reason} (trimmed ${item.maxQty}→${qty} pcs to fit budget/cap)` : item.reason,
        });
    }

    const allocatedTotalPaise = investableBudgetPaise - remainingBudget;
    const categoryBreakdown = [...categorySpent.entries()]
        .map(([category, v]) => ({
            category,
            allocatedPaise: v.paise,
            shareOfBudgetPercent: confirmedBudgetPaise > 0 ? Math.round((v.paise / confirmedBudgetPaise) * 1000) / 10 : 0,
            totalUnits: v.units,
        }))
        .sort((a, b) => b.allocatedPaise - a.allocatedPaise);

    return {
        hasValidBudget: true,
        confirmedBudgetPaise,
        reserveBufferPaise,
        investableBudgetPaise,
        allocatedTotalPaise,
        remainingUnallocatedPaise: confirmedBudgetPaise - reserveBufferPaise - allocatedTotalPaise,
        allocations,
        categoryBreakdown,
        deferredOrSkipped,
        warnings,
        missingInformation: [],
    };
}
