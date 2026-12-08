export function getSaleEditLockReason(sale: {
    status?: string;
    refunds?: unknown[];
    exchanges?: unknown[];
    paymentMethod?: string;
    payments?: Array<{ paymentMode: string }>;
    remarks?: string | null;
}): string | null {
    if (sale.status === 'VOIDED') return 'This bill has been voided and cannot be edited in POS.';
    if (sale.exchanges?.length) return 'This bill has an exchange and cannot be edited in POS.';
    if (sale.refunds?.length) return 'This bill has a refund and cannot be edited in POS.';
    if (sale.paymentMethod === 'EXCHANGE' || sale.payments?.some(p => p.paymentMode === 'EXCHANGE_CREDIT') ||
        sale.remarks?.includes('Replacement sale for Invoice')) {
        return 'This replacement bill uses exchange credit. Use Sales History for further returns or payment-mode corrections.';
    }
    return null;
}

/**
 * Checks whether a saved invoice belongs to the device's current local business day.
 * Use the invoice date (actualSaleDate/createdAt), not updatedAt, so a next-day edit
 * cannot make an old invoice look current on the next POS launch.
 */
export function isSameLocalBusinessDay(
    value: Date | string | number | null | undefined,
    now: Date = new Date(),
): boolean {
    if (value === null || value === undefined || value === '') return false;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return false;

    return date.getFullYear() === now.getFullYear() &&
        date.getMonth() === now.getMonth() &&
        date.getDate() === now.getDate();
}

/**
 * A persisted POS edit session is resumable only while its invoice is still the
 * newest saved invoice for that business day. This prevents an old cart from
 * becoming the active bill after a newer sale has already been completed.
 */
export function hasLaterSaleOnBusinessDay(
    sale: { id: string; createdAt: Date | string | number; actualSaleDate?: Date | string | number | null },
    candidates: Array<{ id: string; createdAt: Date | string | number; actualSaleDate?: Date | string | number | null }>,
): boolean {
    const saleCreated = sale.createdAt instanceof Date ? sale.createdAt : new Date(sale.createdAt);
    const saleBusinessDate = sale.actualSaleDate || sale.createdAt;
    const saleDay = saleBusinessDate instanceof Date ? saleBusinessDate : new Date(saleBusinessDate);
    if (!Number.isFinite(saleCreated.getTime()) || !Number.isFinite(saleDay.getTime())) return true;

    return candidates.some(candidate => {
        if (candidate.id === sale.id) return false;
        const created = candidate.createdAt instanceof Date ? candidate.createdAt : new Date(candidate.createdAt);
        const businessDate = candidate.actualSaleDate || candidate.createdAt;
        const day = businessDate instanceof Date ? businessDate : new Date(businessDate);
        if (!Number.isFinite(created.getTime()) || !Number.isFinite(day.getTime())) return false;
        return created.getTime() > saleCreated.getTime() &&
            day.getFullYear() === saleDay.getFullYear() &&
            day.getMonth() === saleDay.getMonth() &&
            day.getDate() === saleDay.getDate();
    });
}

/**
 * Returns true when an error message from looking up a cached POS bill indicates
 * the sale ID no longer exists in the active database (e.g. demo/live DB switch or restore).
 */
export function isMissingSavedSaleError(errorMessage?: string | null): boolean {
    if (!errorMessage) return false;
    return /sale not found|not found/i.test(errorMessage);
}

/**
 * Determines whether the POS discount confirmation modals should prompt during checkout/update.
 * When editing an existing bill, unchanged (already confirmed) discounts do not re-trigger
 * the warning so cashiers can update payment modes (e.g., Cash to UPI) smoothly.
 */
export function shouldRequireDiscountWarning(params: {
    isEditMode: boolean;
    originalSale?: { discount?: number | null; subtotal?: number | null } | null;
    subtotal: number;
    discount: number;
    sanityThresholdPercent?: number;
}): { needsHighDiscountConfirm: boolean; needsNoDiscountConfirm: boolean } {
    const threshold = params.sanityThresholdPercent ?? 10;
    const subtotal = Math.max(0, Number(params.subtotal || 0));
    const discount = Math.max(0, Number(params.discount || 0));
    const discountPercent = subtotal > 0
        ? Math.round(((discount / subtotal) * 100 + Number.EPSILON) * 100) / 100
        : 0;

    if (!params.isEditMode || !params.originalSale) {
        return {
            needsHighDiscountConfirm: discountPercent > threshold,
            needsNoDiscountConfirm: discount <= 0,
        };
    }

    const originalDiscount = Math.max(0, Number(params.originalSale.discount || 0));
    const originalSubtotal = Math.max(0, Number(params.originalSale.subtotal || 0));
    const originalDiscountPercent = originalSubtotal > 0
        ? Math.round(((originalDiscount / originalSubtotal) * 100 + Number.EPSILON) * 100) / 100
        : 0;

    const discountIncreased =
        discount > originalDiscount + 0.01 ||
        discountPercent > originalDiscountPercent + 0.01;

    return {
        needsHighDiscountConfirm: discountPercent > threshold && discountIncreased,
        needsNoDiscountConfirm: discount <= 0 && originalDiscount > 0.01,
    };
}

/**
 * Computes the label, absolute rupee amount, and visual tone for the POS payment
 * summary badge (New Sale vs Post-Save Edit Mode).
 * Prevents negative refund balances from clamping to Rs. 0.
 */
export function getBalanceDisplayState(params: {
    isSavedBill: boolean;
    balanceDue: number;
    remainingDue: number;
    hasAppliedCredit?: boolean;
}): {
    label: string;
    amount: number;
    tone: 'primary' | 'collect' | 'refund';
} {
    const balanceDue = Math.round((Number(params.balanceDue || 0) + Number.EPSILON) * 100) / 100;
    const remainingDue = Math.max(0, Math.round((Number(params.remainingDue || 0) + Number.EPSILON) * 100) / 100);

    if (!params.isSavedBill) {
        return {
            label: params.hasAppliedCredit ? 'Remaining Due' : 'Net Payable',
            amount: remainingDue,
            tone: 'primary',
        };
    }

    if (balanceDue < -0.01) {
        return {
            label: 'Refund Due',
            amount: Math.abs(balanceDue),
            tone: 'refund',
        };
    }

    if (balanceDue > 0.01) {
        return {
            label: 'Balance Due',
            amount: balanceDue,
            tone: 'collect',
        };
    }

    return {
        label: 'Balance Due',
        amount: 0,
        tone: 'primary',
    };
}
