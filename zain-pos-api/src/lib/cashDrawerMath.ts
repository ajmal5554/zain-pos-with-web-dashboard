// Shared Cash Drawer calculation & date helpers (IST counter parity with Desktop POS)

export const SHOP_TZ_OFFSET_MINUTES = -330;

export function round2(value: number | null | undefined): number {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function getLocalDateStr(date: Date, offsetMinutes = SHOP_TZ_OFFSET_MINUTES): string {
    const shifted = new Date(date.getTime() - offsetMinutes * 60_000);
    return shifted.toISOString().slice(0, 10);
}

export function getLocalDayUtcBounds(
    dateStr: string,
    offsetMinutes = SHOP_TZ_OFFSET_MINUTES
): { dayStart: Date; dayEnd: Date } {
    const [y, m, d] = dateStr.split('-').map(Number);
    const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) + offsetMinutes * 60_000;
    const endMs = Date.UTC(y, m - 1, d, 23, 59, 59, 999) + offsetMinutes * 60_000;
    return { dayStart: new Date(startMs), dayEnd: new Date(endMs) };
}

export interface SaleLikeForCash {
    id: string;
    billNo?: string | null;
    customerName?: string | null;
    paymentMethod?: string | null;
    grandTotal?: number | null;
    paidAmount?: number | null;
    remarks?: string | null;
    actualSaleDate?: Date | string | null;
    createdAt: Date | string;
    payments?: Array<{ paymentMode?: string | null; amount?: number | null }> | null;
}

export interface RefundLikeForCash {
    id: string;
    totalRefundAmount?: number | null;
    reason?: string | null;
    refundDate: Date | string;
    payments?: Array<{ paymentMode?: string | null; amount?: number | null }> | null;
    invoice?: { billNo?: string | null; customerName?: string | null } | null;
}

export interface DrawerTxLike {
    type?: string | null;
    amount?: number | null;
}

/**
 * Mirrors Desktop getTodaySalesData cash collection per sale:
 * - Sums CASH rows from InvoicePayment when payment records exist.
 * - Only falls back to header paymentMethod === 'CASH' when no payment breakdown rows exist
 *   (and for exchange replacement bills without breakdown rows, uses fresh paidAmount rather than credit-inflated grandTotal).
 */
export function computeSaleCashPaid(sale: Pick<SaleLikeForCash, 'paymentMethod' | 'grandTotal' | 'paidAmount' | 'remarks' | 'payments'>): number {
    const payments = Array.isArray(sale.payments) ? sale.payments : [];
    if (payments.length > 0) {
        return round2(
            payments
                .filter((p) => String(p.paymentMode || '').toUpperCase() === 'CASH')
                .reduce((sum, p) => sum + Number(p.amount || 0), 0)
        );
    }

    const mode = String(sale.paymentMethod || '').toUpperCase();
    if (mode !== 'CASH') return 0;

    const isReplacement = String(sale.remarks || '').includes('Replacement sale for Invoice');
    if (isReplacement) {
        return round2(Math.max(0, Number(sale.paidAmount || 0)));
    }
    return round2(Number(sale.grandTotal || 0));
}

/**
 * Mirrors Desktop getTodaySalesData refund cash deduction strictly:
 * - Only refunds explicitly paid out in CASH affect drawer cash.
 * - Store credit, UPI, card, or legacy refunds with empty payment rows contribute 0 cash outflow.
 */
export function computeRefundCashPaid(refund: Pick<RefundLikeForCash, 'payments'>): number {
    const payments = Array.isArray(refund.payments) ? refund.payments : [];
    if (payments.length === 0) return 0;
    return round2(
        payments
            .filter((p) => String(p.paymentMode || '').toUpperCase() === 'CASH')
            .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    );
}

export function computeDayCashFromRecords(sales: SaleLikeForCash[], refunds: RefundLikeForCash[]) {
    let grossCashSales = 0;
    const saleEntries: Array<{
        id: string;
        type: 'CASH_SALE';
        category: 'POS_SALE';
        amount: number;
        note: string;
        createdAt: Date;
        billNo: string;
    }> = [];

    for (const sale of sales) {
        const cashPaid = computeSaleCashPaid(sale);
        if (cashPaid > 0) {
            grossCashSales = round2(grossCashSales + cashPaid);
            const rawDate = sale.actualSaleDate || sale.createdAt;
            saleEntries.push({
                id: `sale-${sale.id}`,
                type: 'CASH_SALE',
                category: 'POS_SALE',
                amount: cashPaid,
                note: `Bill #${sale.billNo || '—'}${sale.customerName ? ` (${sale.customerName})` : ''}`,
                createdAt: rawDate instanceof Date ? rawDate : new Date(rawDate),
                billNo: String(sale.billNo || '')
            });
        }
    }

    let cashRefunds = 0;
    const refundEntries: Array<{
        id: string;
        type: 'CASH_REFUND';
        category: 'REFUND';
        amount: number;
        note: string;
        createdAt: Date;
        billNo?: string;
    }> = [];

    for (const refund of refunds) {
        const refundCash = computeRefundCashPaid(refund);
        if (refundCash > 0) {
            cashRefunds = round2(cashRefunds + refundCash);
            refundEntries.push({
                id: `refund-${refund.id}`,
                type: 'CASH_REFUND',
                category: 'REFUND',
                amount: refundCash,
                note: `Refund on Bill #${refund.invoice?.billNo || '—'}${refund.invoice?.customerName ? ` (${refund.invoice.customerName})` : ''}${refund.reason ? ` — ${refund.reason}` : ''}`,
                createdAt: refund.refundDate instanceof Date ? refund.refundDate : new Date(refund.refundDate),
                billNo: refund.invoice?.billNo ?? undefined
            });
        }
    }

    return {
        grossCashSales: round2(grossCashSales),
        cashRefunds: round2(cashRefunds),
        netCashSales: round2(grossCashSales - cashRefunds),
        entries: [...saleEntries, ...refundEntries].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
    };
}

export function computeRegisterTotals(params: {
    openingFloat: number | null | undefined;
    netCashSales: number;
    transactions: DrawerTxLike[];
}) {
    const openingFloat = round2(params.openingFloat);
    const cashIn = round2(
        params.transactions
            .filter((t) => String(t.type || '').toUpperCase() === 'CASH_IN')
            .reduce((sum, t) => sum + Number(t.amount || 0), 0)
    );
    const cashOut = round2(
        params.transactions
            .filter((t) => String(t.type || '').toUpperCase() === 'CASH_OUT')
            .reduce((sum, t) => sum + Number(t.amount || 0), 0)
    );
    const netCashSales = round2(params.netCashSales);
    const expectedCash = round2(openingFloat + netCashSales + cashIn - cashOut);
    return {
        openingFloat,
        cashIn,
        cashOut,
        expectedCash
    };
}

export function dedupeLatestClosedPerDate<T extends { date: string }>(
    sortedClosedRegisters: T[],
    openDates: Set<string>,
    limit?: number
): T[] {
    const seenDates = new Set<string>();
    const out: T[] = [];
    for (const reg of sortedClosedRegisters) {
        if (openDates.has(reg.date)) continue;
        if (seenDates.has(reg.date)) continue;
        seenDates.add(reg.date);
        out.push(reg);
        if (limit && out.length >= limit) break;
    }
    return out;
}

export function isReplacementSale(
    sale: Pick<SaleLikeForCash, 'paymentMethod' | 'remarks' | 'payments'>
): boolean {
    return (
        String(sale.paymentMethod || '').toUpperCase() === 'EXCHANGE' ||
        String(sale.remarks || '').includes('Replacement sale for Invoice') ||
        (Array.isArray(sale.payments) &&
            sale.payments.some((p) => String(p.paymentMode || '').toUpperCase() === 'EXCHANGE_CREDIT'))
    );
}

export function computeSaleExchangeCredit(
    sale: Pick<SaleLikeForCash, 'paymentMethod' | 'grandTotal' | 'remarks' | 'payments'>
): number {
    if (!isReplacementSale(sale)) return 0;

    const grandTotal = Number(sale.grandTotal || 0);
    const payments = Array.isArray(sale.payments) ? sale.payments : [];
    const exchCreditPmt = payments.find(
        (p) => String(p.paymentMode || '').toUpperCase() === 'EXCHANGE_CREDIT'
    );
    let credit = exchCreditPmt ? Number(exchCreditPmt.amount || 0) : 0;

    if (credit <= 0 && sale.remarks) {
        const creditMatch = String(sale.remarks).match(/Credit:\s*(?:Rs\.|₹)?\s*([\d.]+)/i);
        if (creditMatch) {
            credit = parseFloat(creditMatch[1]) || 0;
        }
    }

    if (credit <= 0) {
        const freshPaid = payments
            .filter((p) => {
                const mode = String(p.paymentMode || '').toUpperCase();
                return mode === 'CASH' || mode === 'UPI' || mode === 'CARD';
            })
            .reduce((sum, p) => sum + Number(p.amount || 0), 0);
        credit = Math.max(0, grandTotal - freshPaid);
    }

    return round2(Math.min(grandTotal, Math.max(0, credit)));
}

export function computeSaleNetRevenue(
    sale: Pick<SaleLikeForCash, 'paymentMethod' | 'grandTotal' | 'remarks' | 'payments'> & {
        refunds?: Array<{ totalRefundAmount?: number | null }> | null;
    }
): number {
    const grandTotal = Number(sale.grandTotal || 0);
    const exchangeCredit = computeSaleExchangeCredit(sale);
    const refunded = Array.isArray(sale.refunds)
        ? sale.refunds.reduce((sum, r) => sum + Number(r.totalRefundAmount || 0), 0)
        : 0;
    return round2(Math.max(0, grandTotal - exchangeCredit - refunded));
}
