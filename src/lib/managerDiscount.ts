import type {
    CostSource,
    DiscountSimulation,
    ManagerConfig,
    SafeDiscountPlan,
} from '../types/manager';

export interface CostResolutionInput {
    fifoAvgCostPaise?: number | null;
    lastPurchaseUnitCostPaise?: number | null;
    catalogueCostRupees?: number | null;
}

export function resolveEffectiveCostPaise(input: CostResolutionInput): {
    costPaise: number | null;
    source: CostSource;
} {
    if (
        typeof input.fifoAvgCostPaise === 'number' &&
        Number.isFinite(input.fifoAvgCostPaise) &&
        input.fifoAvgCostPaise > 0
    ) {
        return { costPaise: Math.round(input.fifoAvgCostPaise), source: 'FIFO_LOT' };
    }
    if (
        typeof input.lastPurchaseUnitCostPaise === 'number' &&
        Number.isFinite(input.lastPurchaseUnitCostPaise) &&
        input.lastPurchaseUnitCostPaise > 0
    ) {
        return { costPaise: Math.round(input.lastPurchaseUnitCostPaise), source: 'LAST_PURCHASE' };
    }
    if (
        typeof input.catalogueCostRupees === 'number' &&
        Number.isFinite(input.catalogueCostRupees) &&
        input.catalogueCostRupees > 0
    ) {
        return { costPaise: Math.round(input.catalogueCostRupees * 100), source: 'CATALOGUE' };
    }
    return { costPaise: null, source: 'UNKNOWN' };
}

function roundToFriendlyRupeePaise(paise: number): number {
    const rupees = Math.max(1, Math.round(paise / 100));
    return rupees * 100;
}

export function computeNetRealizationPaise(
    sellingPaise: number,
    taxRate: number,
    includeTaxInFloorCheck: boolean
): number {
    if (!includeTaxInFloorCheck || !Number.isFinite(taxRate) || taxRate <= 0) {
        return sellingPaise;
    }
    return Math.round(sellingPaise / (1 + taxRate / 100));
}

export function calculateSafeDiscount(params: {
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
    config: Pick<ManagerConfig, 'minGrossMarginPercent' | 'includeTaxInFloorCheck'>;
    costAccessGranted: boolean;
    /** Higher priority suggestion when stock is stagnant or broken-size */
    stagnancyScore?: number;
}): SafeDiscountPlan {
    const minMargin = Math.max(0, Math.min(60, Number(params.config.minGrossMarginPercent || 15)));
    const taxRate = Math.max(0, Number(params.taxRate || 0));
    const currentSelling = Math.max(0, Math.round(params.currentSellingPaise));
    const mrp = Math.max(currentSelling, Math.round(params.mrpPaise));
    const stock = Math.max(0, Math.trunc(params.stock));
    const basisNote = params.config.includeTaxInFloorCheck
        ? `Protects landed cost + ${taxRate}% GST buffer + ${minMargin}% min gross margin`
        : `Protects landed cost + ${minMargin}% min gross margin (pre-GST basis)`;

    if (!params.costAccessGranted) {
        return {
            variantId: params.variantId,
            productId: params.productId,
            name: params.name,
            category: params.category,
            size: params.size,
            color: params.color,
            barcode: params.barcode,
            stock,
            mrpPaise: mrp,
            currentSellingPaise: currentSelling,
            landedCostPaise: null,
            costSource: 'UNKNOWN',
            taxRate,
            minMarginPercent: minMargin,
            floorPricePaise: null,
            maxSafeDiscountPercent: null,
            recommendedDiscountPercent: null,
            recommendedPricePaise: null,
            currentUnitMarginPaise: null,
            discountedUnitMarginPaise: null,
            estimatedCashUnlockPaise: Math.round(currentSelling * stock),
            canDiscountSafely: false,
            basisNote,
            warning: 'Cost-price permission is required to calculate safe floor prices and margins.',
        };
    }

    const landedCost = params.landedCostPaise;
    if (landedCost === null || landedCost <= 0 || currentSelling <= 0) {
        return {
            variantId: params.variantId,
            productId: params.productId,
            name: params.name,
            category: params.category,
            size: params.size,
            color: params.color,
            barcode: params.barcode,
            stock,
            mrpPaise: mrp,
            currentSellingPaise: currentSelling,
            landedCostPaise: landedCost,
            costSource: params.costSource,
            taxRate,
            minMarginPercent: minMargin,
            floorPricePaise: null,
            maxSafeDiscountPercent: null,
            recommendedDiscountPercent: null,
            recommendedPricePaise: null,
            currentUnitMarginPaise: null,
            discountedUnitMarginPaise: null,
            estimatedCashUnlockPaise: Math.round(currentSelling * stock),
            canDiscountSafely: false,
            basisNote,
            warning: 'Purchase cost is missing. Record a purchase or cost price before offering a discount.',
        };
    }

    const marginDenominator = Math.max(0.1, 1 - minMargin / 100);
    const floorNetPaise = Math.ceil(landedCost / marginDenominator);
    const floorPriceRaw = params.config.includeTaxInFloorCheck
        ? Math.ceil(floorNetPaise * (1 + taxRate / 100))
        : floorNetPaise;
    const floorPricePaise = Math.max(roundToFriendlyRupeePaise(floorPriceRaw), 100);

    const currentNet = computeNetRealizationPaise(currentSelling, taxRate, params.config.includeTaxInFloorCheck);
    const currentUnitMarginPaise = currentNet - landedCost;

    if (currentSelling <= floorPricePaise) {
        const currentMarginPct = currentNet > 0 ? ((currentNet - landedCost) / currentNet) * 100 : 0;
        return {
            variantId: params.variantId,
            productId: params.productId,
            name: params.name,
            category: params.category,
            size: params.size,
            color: params.color,
            barcode: params.barcode,
            stock,
            mrpPaise: mrp,
            currentSellingPaise: currentSelling,
            landedCostPaise: landedCost,
            costSource: params.costSource,
            taxRate,
            minMarginPercent: minMargin,
            floorPricePaise,
            maxSafeDiscountPercent: 0,
            recommendedDiscountPercent: 0,
            recommendedPricePaise: currentSelling,
            currentUnitMarginPaise,
            discountedUnitMarginPaise: currentUnitMarginPaise,
            estimatedCashUnlockPaise: currentSelling * stock,
            canDiscountSafely: false,
            basisNote,
            warning:
                currentUnitMarginPaise < 0
                    ? `Already selling below cost/tax floor (loss of ₹${Math.abs(Math.round(currentUnitMarginPaise / 100))} per piece). Raise price instead of discounting.`
                    : `Current margin (${currentMarginPct.toFixed(1)}%) is already at or below your ${minMargin}% target floor. Bundle instead of cutting price.`,
        };
    }

    const rawMaxDiscountPct = ((currentSelling - floorPricePaise) / currentSelling) * 100;
    const maxSafeDiscountPercent = Math.max(0, Math.floor(rawMaxDiscountPct * 10) / 10);

    // Pick a crisp, customer-friendly recommended discount (5%, 10%, 15%, 20%, etc.) inside safe ceiling
    const stagnancy = params.stagnancyScore ?? 0.6;
    const desiredSteps = [25, 20, 15, 10, 5];
    const targetPct = maxSafeDiscountPercent * Math.min(0.85, Math.max(0.45, stagnancy));
    let recommendedDiscountPercent =
        desiredSteps.find((step) => step <= maxSafeDiscountPercent && step <= Math.max(5, Math.ceil(targetPct))) ??
        Math.floor(maxSafeDiscountPercent);
    if (recommendedDiscountPercent <= 0 && maxSafeDiscountPercent >= 3) {
        recommendedDiscountPercent = Math.floor(maxSafeDiscountPercent);
    }

    const rawRecPrice = Math.max(
        floorPricePaise,
        roundToFriendlyRupeePaise(currentSelling * (1 - recommendedDiscountPercent / 100))
    );
    const recommendedPricePaise = Math.min(currentSelling, Math.max(floorPricePaise, rawRecPrice));
    const recNet = computeNetRealizationPaise(recommendedPricePaise, taxRate, params.config.includeTaxInFloorCheck);
    const discountedUnitMarginPaise = recNet - landedCost;

    return {
        variantId: params.variantId,
        productId: params.productId,
        name: params.name,
        category: params.category,
        size: params.size,
        color: params.color,
        barcode: params.barcode,
        stock,
        mrpPaise: mrp,
        currentSellingPaise: currentSelling,
        landedCostPaise: landedCost,
        costSource: params.costSource,
        taxRate,
        minMarginPercent: minMargin,
        floorPricePaise,
        maxSafeDiscountPercent,
        recommendedDiscountPercent,
        recommendedPricePaise,
        currentUnitMarginPaise,
        discountedUnitMarginPaise,
        estimatedCashUnlockPaise: recommendedPricePaise * stock,
        canDiscountSafely: maxSafeDiscountPercent >= 3,
        basisNote,
        warning:
            maxSafeDiscountPercent < 3
                ? 'Room for less than 3% discount before hitting your safety margin.'
                : null,
    };
}

export function simulateDiscount(params: {
    currentSellingPaise: number;
    landedCostPaise: number | null;
    taxRate: number;
    minMarginPercent: number;
    includeTaxInFloorCheck: boolean;
    discountPercent: number;
}): DiscountSimulation {
    const pct = Math.max(0, Math.min(85, Number(params.discountPercent || 0)));
    const newSellingPaise = Math.max(100, roundToFriendlyRupeePaise(params.currentSellingPaise * (1 - pct / 100)));
    const netRealizationPaise = computeNetRealizationPaise(
        newSellingPaise,
        params.taxRate,
        params.includeTaxInFloorCheck
    );

    if (params.landedCostPaise === null || params.landedCostPaise <= 0) {
        return {
            discountPercent: pct,
            newSellingPaise,
            netRealizationPaise,
            unitProfitPaise: null,
            marginPercent: null,
            belowCost: false,
            belowTargetMargin: false,
            safe: false,
            message: 'Cost data unavailable — cannot confirm profit safety.',
        };
    }

    const unitProfitPaise = netRealizationPaise - params.landedCostPaise;
    const marginPercent =
        netRealizationPaise > 0 ? Math.round((unitProfitPaise / netRealizationPaise) * 1000) / 10 : 0;
    const belowCost = unitProfitPaise < 0;
    const belowTargetMargin = marginPercent < params.minMarginPercent;
    const safe = !belowCost && !belowTargetMargin;

    const rupeeProfit = Math.round(Math.abs(unitProfitPaise) / 100);
    const message = belowCost
        ? `Loss of ₹${rupeeProfit} per piece! Too high — reduce discount.`
        : belowTargetMargin
        ? `Leaves only ₹${rupeeProfit} profit (${marginPercent.toFixed(1)}%), below your ${params.minMarginPercent}% target.`
        : `Safe! Keeps ₹${rupeeProfit} profit per piece (${marginPercent.toFixed(1)}% margin).`;

    return {
        discountPercent: pct,
        newSellingPaise,
        netRealizationPaise,
        unitProfitPaise,
        marginPercent,
        belowCost,
        belowTargetMargin,
        safe,
        message,
    };
}
