import type {
    InventoryIntelligenceSummary,
} from '../lib/retailIntelligence';

export type {
    AgeingCohortBucket,
    AgeingCohortSummary,
    BudgetAllocatedLine,
    BudgetAllocationInput,
    BudgetAllocationResult,
    BudgetRestockCandidate,
    BudgetTrialCandidate,
    CategoryIntelligenceSummary,
    CategorySizeMetric,
    ConfidenceAuditSummary,
    CostConfidenceTier,
    DecliningVariantSummary,
    EvidenceTag,
    ExternalResearchBenchmark,
    FinancialScenarioResult,
    GarmentSizeFamily,
    InventoryIntelligenceSummary,
    ParsedSupplierQuotation,
    PastPurchaseBenchmarkLine,
    PurchaseDecisionInput,
    PurchaseDecisionResult,
    PurchaseEvidenceItem,
    PurchaseFinancialEvaluation,
    PurchaseFinancialInput,
    PurchaseSizeAllocationRow,
    PurchaseVerdict,
    SeasonalSuitabilityHint,
    SizeCurveGapSummary,
    VariantIntelligenceInput,
    VariantReplenishmentGate,
    VariantWindowStats,
} from '../lib/retailIntelligence';

export type CostSource = 'FIFO_LOT' | 'LAST_PURCHASE' | 'CATALOGUE' | 'UNKNOWN';
export type StockTrustLevel = 'AUDITED' | 'LEGACY' | 'OBSERVING';
export type ReportBasis = 'DESKTOP_FULL' | 'CLOUD_LIVE_ESTIMATE';

export interface ManagerConfig {
    minGrossMarginPercent: number; // e.g. 15
    deadStockDays: number;         // e.g. 60
    slowStockDays: number;         // e.g. 30
    leadTimeDays: number;          // e.g. 7
    bufferDays: number;            // e.g. 21
    highBillDiscountPercent: number; // e.g. 12
    includeTaxInFloorCheck: boolean; // Conservative GST buffer on floor price
    autoApplyMobileDirectives: boolean;
    storeCity: string;
    storeNiche: string;
    geminiApiKey?: string;
}

export const DEFAULT_MANAGER_CONFIG: ManagerConfig = {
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

export interface RestockRecommendation {
    variantId: string;
    productId: string;
    name: string;
    category: string;
    size: string | null;
    color: string | null;
    barcode: string;
    sku: string;
    currentStock: number;
    minStock: number;
    netUnits28: number;
    netUnits60: number;
    daysCover: number | null;
    suggestedQty: number;
    sellingPricePaise: number;
    unitCostPaise: number | null;
    costSource: CostSource;
    estimatedBudgetPaise: number | null;
    lastSupplier: string | null;
    stockTrust: StockTrustLevel;
    urgency: 'CRITICAL' | 'SOON' | 'WATCH';
    reason: string;
}

export type SlowIssueType =
    | 'DEAD_STOCK'
    | 'SLOW_MOVING'
    | 'BROKEN_SIZE_RUN'
    | 'HIGH_RETURNS';

export type SlowRecommendationType =
    | 'STOP_REORDER'
    | 'CLEARANCE_DISCOUNT'
    | 'BUNDLE_WITH_BESTSELLER'
    | 'CHECK_QUALITY';

export interface SlowOrStopItem {
    variantId: string;
    productId: string;
    name: string;
    category: string;
    size: string | null;
    color: string | null;
    barcode: string;
    stock: number;
    mrpPaise: number;
    sellingPricePaise: number;
    landedCostPaise: number | null;
    costSource: CostSource;
    lockedCashPaise: number | null;
    daysSinceLastSale: number | null;
    oldestLotAgeDays: number | null;
    unitsSold60: number;
    returnedUnits60: number;
    returnRatePercent: number | null;
    stockTrust: StockTrustLevel;
    issueType: SlowIssueType;
    recommendation: SlowRecommendationType;
    reason: string;
    /** Safe discount info embedded when costPrice access is allowed and cost is known */
    safeDiscount: SafeDiscountPlan | null;
}

export interface SafeDiscountPlan {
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
    costSource: CostSource;
    taxRate: number;
    minMarginPercent: number;
    floorPricePaise: number | null;
    maxSafeDiscountPercent: number | null;
    recommendedDiscountPercent: number | null;
    recommendedPricePaise: number | null;
    currentUnitMarginPaise: number | null;
    discountedUnitMarginPaise: number | null;
    estimatedCashUnlockPaise: number;
    canDiscountSafely: boolean;
    basisNote: string;
    warning: string | null;
}

export interface DiscountSimulation {
    discountPercent: number;
    newSellingPaise: number;
    netRealizationPaise: number;
    unitProfitPaise: number | null;
    marginPercent: number | null;
    belowCost: boolean;
    belowTargetMargin: boolean;
    safe: boolean;
    message: string;
}

export type LeakCategory =
    | 'DISCOUNT_LEAK'
    | 'MARGIN_ALERT'
    | 'CASH_DRAWER'
    | 'EXPENSE_HYGIENE'
    | 'SUPPLIER_DUE'
    | 'STOCK_TRUST'
    | 'HIGH_RETURNS'
    | 'CREDIT_NOTES';

export interface StoreLeakOrChange {
    id: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    category: LeakCategory;
    title: string;
    plainEnglishSummary: string;
    impactPaise: number | null;
    evidence: string[];
    suggestedFix: string;
    deepLink: string;
}

export interface PeakTimingSummary {
    bestWeekday: string | null;
    quietestWeekday: string | null;
    peakHourWindow: string | null;
    avgBillPaise: number | null;
    upiSharePercent: number | null;
    cashSharePercent: number | null;
    repeatCustomerSharePercent: number | null;
    hourlyDistribution: Array<{ hourLabel: string; bills: number; revenuePaise: number }>;
    weekdayDistribution: Array<{ weekday: string; bills: number; revenuePaise: number }>;
    operationalAdvice: string[];
}

export type ProactiveIdeaSource =
    | 'OPPORTUNITY_RADAR'
    | 'WHATSAPP_DEMAND'
    | 'SEASONAL_GAP'
    | 'SIZE_GAP'
    | 'GEMINI_PITCH';

export type ProactiveIdeaStatus = 'NEW' | 'SAVED' | 'DISMISSED' | 'TRIAL_CREATED';

export interface ProactiveIdea {
    id: string;
    source: ProactiveIdeaSource;
    title: string;
    category: string;
    neverStockedBefore: boolean;
    whyNow: string;
    suggestedTrialQty: number;
    suggestedCostRangeRupees: string;
    suggestedPriceRangeRupees: string;
    estimatedBudgetPaise: number;
    expectedMarginPercent: number;
    actionSteps: string[];
    status: ProactiveIdeaStatus;
}

export type PriorityActionKind =
    | 'RESTOCK_BATCH'
    | 'APPLY_CLEARANCE_DISCOUNT'
    | 'STOP_DEAD_ITEM'
    | 'FIX_STORE_LEAK'
    | 'TRY_NEW_IDEA';

export interface ManagerPriorityAction {
    id: string;
    rank: number;
    kind: PriorityActionKind;
    urgency: 'TODAY' | 'THIS_WEEK' | 'OPPORTUNITY';
    title: string;
    whyItMatters: string;
    impactLabel: string;
    actionLabel: string;
    deepLink?: string;
    payload?: Record<string, any>;
}

export interface ManagerChatMessage {
    id: string;
    role: 'user' | 'manager';
    text: string;
    createdAt: string;
    mode?: 'GEMINI' | 'OFFLINE_RULES';
    highlights?: string[];
}

export interface ManagerOperationsSummary {
    suppliers: Array<{
        supplier: string;
        invoiceCount: number;
        totalPurchasedPaise: number | null;
        paidPaise: number | null;
        duePaise: number | null;
        lastInvoiceDate: string;
        paymentTerms?: string | null;
        leadTimeDays?: number | null;
        moq?: number | null;
    }>;
    recentPurchases: Array<{
        id: string;
        supplier: string;
        invoiceNumber: string;
        invoiceDate: string;
        batchName: string;
        totalPaise: number | null;
        paidPaise: number | null;
        duePaise: number | null;
        lineCount: number;
        totalUnits: number;
    }>;
    expensesSummary: {
        totalReviewedPaise: number;
        byCategory: Array<{ category: string; count: number; totalPaise: number }>;
        recentExpenses: Array<{
            id: string;
            date: string;
            category: string;
            amountPaise: number;
            note: string;
            paymentSource: string;
        }>;
    };
    activeCreditNotes: Array<{
        code: string;
        customerName: string | null;
        customerPhoneMasked: string | null;
        originalBillNo: string | null;
        amountPaise: number;
        remainingPaise: number;
        reason: string | null;
        createdAt: string;
    }>;
}

export interface StoreManagerReport {
    sourceBasis: ReportBasis;
    sourceNote: string;
    generatedAt: string;
    throughDate: string;
    costAccessGranted: boolean;
    config: ManagerConfig;
    headlineBrief: string;
    kpis: {
        recentSales28Paise: number | null;
        salesChangePercent: number | null;
        totalRestockItems: number;
        estimatedRestockBudgetPaise: number | null;
        deadOrSlowCount: number;
        cashLockedInSlowStockPaise: number | null;
        safeDiscountCandidates: number;
        cashUnlockPotentialPaise: number;
        highSeverityLeaks: number;
        unpaidSupplierDuePaise: number | null;
        proactiveIdeasCount: number;
    };
    topActions: ManagerPriorityAction[];
    restockPlan: RestockRecommendation[];
    stopAndClearance: SlowOrStopItem[];
    safeDiscounts: SafeDiscountPlan[];
    storeHealth: StoreLeakOrChange[];
    peakTiming: PeakTimingSummary;
    proactiveIdeas: ProactiveIdea[];
    dataConfidence: {
        auditedVariants: number;
        legacyVariants: number;
        unknownCostVariants: number;
        unclassifiedExpensesCount: number;
        unresolvedExchangeBills: number;
        notes: string[];
    };
    aiStatus: {
        geminiConfigured: boolean;
        lastIdeaRefreshAt: string | null;
    };
    inventoryIntelligence?: InventoryIntelligenceSummary;
    operationsSummary?: ManagerOperationsSummary;
}

export interface DirectivePrecondition {
    expectedIsActive?: boolean;
    expectedSellingPriceRupees?: number;
    expectedMrpRupees?: number;
    expectedCostPriceRupees?: number;
}

export type ManagerActionInput =
    | {
          type: 'APPLY_SAFE_PRICE';
          variantId: string;
          newSellingPriceRupees: number;
          allowBelowFloorOverride?: boolean;
          reason?: string;
          directiveId?: string;
          operationId?: string;
          precondition?: DirectivePrecondition;
      }
    | {
          type: 'DEACTIVATE_VARIANT';
          variantId: string;
          reason?: string;
          directiveId?: string;
          operationId?: string;
          precondition?: DirectivePrecondition;
      }
    | {
          type: 'BUILD_PURCHASE_DRAFT';
          variantIds: string[];
          supplier?: string;
      }
    | {
          type: 'BUILD_CLEARANCE_CAMPAIGN';
          variantIds: string[];
          discountPercent?: number;
          channel: 'WHATSAPP' | 'SOCIAL';
      }
    | {
          type: 'SET_IDEA_STATUS';
          ideaId: string;
          status: ProactiveIdeaStatus;
          ideaSnapshot?: ProactiveIdea;
      }
    | {
          type: 'PREPARE_NEW_ITEM_TEMPLATE';
          ideaId: string;
          ideaSnapshot?: ProactiveIdea;
      };

export interface ManagerActionResult {
    success: boolean;
    message: string;
    mode?: 'APPLIED' | 'QUEUED_FOR_PC' | 'DRAFT_READY';
    purchaseDraft?: {
        form: any;
        options: any[];
        pending: boolean;
    };
    campaignDraft?: {
        campaignName: string;
        collectionName: string;
        details: string;
        sizes: string;
        startingPrice: string;
        socialCategory: string;
        socialFabric: string;
        captionSuggestion: string;
    };
    newProductDraft?: {
        name: string;
        categoryHint: string;
        suggestedSellingPrice: number;
        suggestedMrp: number;
        suggestedCostPrice: number;
        notes: string;
    };
    directiveId?: string;
    alreadyApplied?: boolean;
    error?: string;
}
