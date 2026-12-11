import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import {
    SHOP_TZ_OFFSET_MINUTES,
    computeSaleExchangeCredit,
    computeSaleNetRevenue,
    getLocalDateStr,
    isReplacementSale,
} from '../lib/cashDrawerMath';

const router = Router();

router.use(authMiddleware);
router.use(async (req: AuthRequest, res, next) => {
    if (req.path === '/shop-settings') return next();
    if (req.path === '/gst') {
        const actor = await requireAnyPermission(
            req,
            res,
            (u) => Boolean(u.permViewGstReports || u.permViewReports),
            'Missing permission to view GST reports'
        );
        if (!actor) return;
        return next();
    }
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewReports || u.permViewGstReports || u.permViewInsights),
        'Missing permission to view reports'
    );
    if (!actor) return;
    return next();
});

const buildEffectiveSaleDateWhere = (startDate: Date | null, endDate?: Date | null) => {
    if (!startDate && !endDate) return undefined;

    const actualSaleDate: Record<string, Date> = {};
    const createdAt: Record<string, Date> = {};

    if (startDate) {
        actualSaleDate.gte = startDate;
        createdAt.gte = startDate;
    }
    if (endDate) {
        actualSaleDate.lte = endDate;
        createdAt.lte = endDate;
    }

    return {
        OR: [
            { actualSaleDate },
            {
                AND: [
                    { actualSaleDate: null },
                    { createdAt }
                ]
            }
        ]
    };
};

// Get revenue trends
router.get('/revenue', async (req, res) => {
    try {
        const days = parseInt(req.query.days as string) || 30;
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);

        const sales = await prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                ...buildEffectiveSaleDateWhere(startDate)
            },
            include: {
                payments: { select: { paymentMode: true, amount: true } },
                refunds: { select: { totalRefundAmount: true } }
            }
        });

        const totalRevenue = sales.reduce((sum, s) => sum + computeSaleNetRevenue(s), 0);
        const averageRevenue = sales.length > 0 ? totalRevenue / sales.length : 0;

        res.json({
            totalRevenue,
            averageRevenue,
            totalOrders: sales.length,
            period: `Last ${days} days`
        });
    } catch (error) {
        console.error('Revenue error:', error);
        res.status(500).json({ error: 'Failed to fetch revenue data' });
    }
});

// Get top selling products
router.get('/top-products', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit as string) || 10;

        const items = await prisma.saleItem.groupBy({
            where: { sale: { status: 'COMPLETED', ...buildEffectiveSaleDateWhere(
                req.query.startDate ? new Date(String(req.query.startDate)) : null,
                req.query.endDate ? new Date(String(req.query.endDate)) : null
            ) } },
            by: ['variantId', 'productName'],
            _sum: {
                quantity: true,
                total: true
            },
            orderBy: {
                _sum: {
                    quantity: 'desc'
                }
            },
            take: limit
        });

        const topProducts = items.map(item => ({
            product: {
                id: item.variantId,
                name: item.productName,
                category: { name: 'N/A' } // Schema doesn't easily allow category name from saleItem group by
            },
            totalQuantity: item._sum.quantity || 0,
            totalRevenue: item._sum.total || 0
        }));

        res.json(topProducts);
    } catch (error) {
        console.error('Top products error:', error);
        res.status(500).json({ error: 'Failed to fetch top products' });
    }
});

// Get overall performance analytics
router.get('/performance', async (req, res) => {
    try {
        const totalSales = await prisma.sale.count({ where: { status: 'COMPLETED' } });
        const totalProducts = await prisma.product.count({ where: { isActive: true } });
        const totalInStock = await prisma.productVariant.aggregate({
            where: { isActive: true },
            _sum: { stock: true }
        });

        res.json({
            totalSales,
            totalProducts,
            totalInventoryStock: totalInStock._sum.stock || 0
        });
    } catch (error) {
        console.error('Performance error:', error);
        res.status(500).json({ error: 'Failed to fetch performance analytics' });
    }
});

router.get('/shop-settings', async (_req, res) => {
    try {
        const setting = await prisma.setting.findUnique({ where: { key: 'SHOP_SETTINGS' } });
        let parsed: any = {};
        if (setting?.value) {
            try { parsed = JSON.parse(setting.value); } catch { parsed = {}; }
        }
        res.json({
            shopName: parsed.shopName || parsed.name || 'ZAIN GENTS PALACE',
            address: parsed.address || '',
            phone: parsed.phone || '',
            gstin: parsed.gstin || '',
            email: parsed.email || '',
        });
    } catch (error) {
        console.error('Shop settings fetch error:', error);
        res.status(500).json({ error: 'Failed to load shop settings' });
    }
});

router.get('/gst', async (req, res) => {
    try {
        const startDate = req.query.startDate ? new Date(req.query.startDate as string) : new Date();
        const endDate = req.query.endDate ? new Date(req.query.endDate as string) : new Date();

        if (!req.query.startDate) startDate.setHours(0, 0, 0, 0);
        if (!req.query.endDate) endDate.setHours(23, 59, 59, 999);

        const isAllTime = req.query.allTime === 'true';
        const round2 = (n: number) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

        const [sales, refunds] = await Promise.all([
            prisma.sale.findMany({
                where: {
                    status: { in: ['COMPLETED', 'VOIDED'] },
                    ...(isAllTime ? {} : buildEffectiveSaleDateWhere(startDate, endDate) || {})
                },
                include: {
                    items: {
                        include: {
                            variant: {
                                select: {
                                    product: { select: { hsn: true } }
                                }
                            }
                        }
                    },
                    payments: true
                },
                orderBy: { createdAt: 'asc' }
            }),
            prisma.refund.findMany({
                where: isAllTime ? {} : { refundDate: { gte: startDate, lte: endDate } },
                include: {
                    invoice: {
                        select: {
                            billNo: true,
                            subtotal: true,
                            discount: true,
                            grandTotal: true,
                            taxAmount: true,
                            items: { select: { variantId: true, taxRate: true } }
                        }
                    },
                    items: true,
                    payments: true
                },
                orderBy: { refundDate: 'asc' }
            })
        ]);

        const summary = {
            count: 0,
            subtotal: 0,
            discount: 0,
            netAmount: 0,
            taxableValue: 0,
            cgst: 0,
            sgst: 0,
            totalTax: 0,
            grandTotal: 0
        };

        const dailyMap = new Map<string, {
            date: string;
            bills: number;
            billFrom: string;
            billTo: string;
            subtotal: number;
            discount: number;
            netAmount: number;
            taxableValue: number;
            cgst: number;
            sgst: number;
            totalTax: number;
            grandTotal: number;
            cash: number;
            upi: number;
            card: number;
        }>();

        const slabMap = new Map<number, {
            rate: number;
            taxableValue: number;
            cgst: number;
            sgst: number;
            totalTax: number;
        }>();

        const hsnMap = new Map<string, {
            hsn: string;
            taxRate: number;
            quantity: number;
            taxableValue: number;
            cgst: number;
            sgst: number;
            totalTax: number;
            totalAmount: number;
        }>();

        const ensureDaily = (dateKey: string) => {
            if (!dailyMap.has(dateKey)) {
                dailyMap.set(dateKey, {
                    date: dateKey,
                    bills: 0,
                    billFrom: '',
                    billTo: '',
                    subtotal: 0,
                    discount: 0,
                    netAmount: 0,
                    taxableValue: 0,
                    cgst: 0,
                    sgst: 0,
                    totalTax: 0,
                    grandTotal: 0,
                    cash: 0,
                    upi: 0,
                    card: 0
                });
            }
            return dailyMap.get(dateKey)!;
        };

        const completedSaleRows: any[] = [];

        for (const sale of sales) {
            if (sale.status === 'VOIDED') continue;

            const isReplacement = isReplacementSale(sale);
            let freshCash = 0, freshUpi = 0, freshCard = 0;
            if (sale.payments && sale.payments.length > 0) {
                for (const p of sale.payments) {
                    const mode = (p.paymentMode || '').toUpperCase();
                    if (mode === 'CASH') freshCash += p.amount;
                    else if (mode === 'UPI') freshUpi += p.amount;
                    else if (mode === 'CARD') freshCard += p.amount;
                }
            } else {
                const mode = (sale.paymentMethod || '').toUpperCase();
                if (mode === 'CASH') freshCash = sale.grandTotal;
                else if (mode === 'UPI') freshUpi = sale.grandTotal;
                else if (mode === 'CARD') freshCard = sale.grandTotal;
            }

            const netFreshPaid = freshCash + freshUpi + freshCard;

            // If replacement bill with 0 fresh money collected, skip to prevent double counting
            if (isReplacement && netFreshPaid <= 0.009) {
                continue;
            }

            const effectiveRatio = isReplacement ? (netFreshPaid / Math.max(sale.grandTotal, 0.01)) : 1;
            const subtotal = round2(sale.subtotal * effectiveRatio);
            const discount = round2(sale.discount * effectiveRatio);
            const grandTotal = isReplacement ? round2(netFreshPaid) : round2(sale.grandTotal);
            const netAmount = round2(subtotal - discount);
            const totalTax = round2(sale.taxAmount * effectiveRatio);
            const taxableValue = round2(netAmount - totalTax);
            const cgst = round2(totalTax / 2);
            const sgst = round2(totalTax - cgst);

            const effectiveDate = sale.actualSaleDate ?? sale.createdAt;
            const dateKey = getLocalDateStr(effectiveDate, SHOP_TZ_OFFSET_MINUTES);

            summary.count += 1;
            summary.subtotal = round2(summary.subtotal + subtotal);
            summary.discount = round2(summary.discount + discount);
            summary.netAmount = round2(summary.netAmount + netAmount);
            summary.taxableValue = round2(summary.taxableValue + taxableValue);
            summary.cgst = round2(summary.cgst + cgst);
            summary.sgst = round2(summary.sgst + sgst);
            summary.totalTax = round2(summary.totalTax + totalTax);
            summary.grandTotal = round2(summary.grandTotal + grandTotal);

            const daily = ensureDaily(dateKey);
            daily.bills += 1;
            daily.subtotal = round2(daily.subtotal + subtotal);
            daily.discount = round2(daily.discount + discount);
            daily.netAmount = round2(daily.netAmount + netAmount);
            daily.taxableValue = round2(daily.taxableValue + taxableValue);
            daily.cgst = round2(daily.cgst + cgst);
            daily.sgst = round2(daily.sgst + sgst);
            daily.totalTax = round2(daily.totalTax + totalTax);
            daily.grandTotal = round2(daily.grandTotal + grandTotal);

            if (sale.billNo) {
                if (!daily.billFrom || sale.billNo < daily.billFrom) daily.billFrom = sale.billNo;
                if (!daily.billTo || sale.billNo > daily.billTo) daily.billTo = sale.billNo;
            }

            if (isReplacement) {
                daily.cash = round2(daily.cash + freshCash);
                daily.upi = round2(daily.upi + freshUpi);
                daily.card = round2(daily.card + freshCard);
            } else if (sale.paymentMethod === 'SPLIT' && sale.payments && sale.payments.length > 0) {
                for (const payment of sale.payments) {
                    const pMode = (payment.paymentMode || 'CASH').toUpperCase();
                    if (pMode === 'CASH') daily.cash = round2(daily.cash + payment.amount);
                    else if (pMode === 'UPI') daily.upi = round2(daily.upi + payment.amount);
                    else if (pMode === 'CARD') daily.card = round2(daily.card + payment.amount);
                }
            } else if (sale.paymentMethod === 'CASH') {
                daily.cash = round2(daily.cash + sale.grandTotal);
            } else if (sale.paymentMethod === 'UPI') {
                daily.upi = round2(daily.upi + sale.grandTotal);
            } else if (sale.paymentMethod === 'CARD') {
                daily.card = round2(daily.card + sale.grandTotal);
            }

            const billDiscountRatio = sale.subtotal > 0 ? Math.max(0, 1 - (sale.discount / sale.subtotal)) : 1;
            for (const item of sale.items) {
                const rate = Number(item.taxRate || 0);
                const itemNet = round2(item.total * billDiscountRatio * effectiveRatio);
                const itemTax = rate > 0 ? round2((itemNet * rate) / (100 + rate)) : 0;
                const itemTaxable = round2(itemNet - itemTax);
                const halfTax = round2(itemTax / 2);

                if (!slabMap.has(rate)) {
                    slabMap.set(rate, { rate, taxableValue: 0, cgst: 0, sgst: 0, totalTax: 0 });
                }
                const slab = slabMap.get(rate)!;
                slab.taxableValue = round2(slab.taxableValue + itemTaxable);
                slab.cgst = round2(slab.cgst + halfTax);
                slab.sgst = round2(slab.sgst + (itemTax - halfTax));
                slab.totalTax = round2(slab.totalTax + itemTax);

                const hsnCode = (item.variant?.product?.hsn || 'N/A').trim() || 'N/A';
                const hsnKey = `${hsnCode}__${rate}`;
                if (!hsnMap.has(hsnKey)) {
                    hsnMap.set(hsnKey, {
                        hsn: hsnCode,
                        taxRate: rate,
                        quantity: 0,
                        taxableValue: 0,
                        cgst: 0,
                        sgst: 0,
                        totalTax: 0,
                        totalAmount: 0
                    });
                }
                const hsnEntry = hsnMap.get(hsnKey)!;
                hsnEntry.quantity += Number(item.quantity || 0);
                hsnEntry.taxableValue = round2(hsnEntry.taxableValue + itemTaxable);
                hsnEntry.cgst = round2(hsnEntry.cgst + halfTax);
                hsnEntry.sgst = round2(hsnEntry.sgst + (itemTax - halfTax));
                hsnEntry.totalTax = round2(hsnEntry.totalTax + itemTax);
                hsnEntry.totalAmount = round2(hsnEntry.totalAmount + itemNet);
            }

            const freshPayments = sale.payments?.filter((p: any) => String(p.paymentMode || '').toUpperCase() !== 'EXCHANGE_CREDIT') || [];
            completedSaleRows.push({
                id: sale.id,
                billNo: sale.billNo,
                createdAt: effectiveDate,
                customerName: sale.customerName,
                subtotal,
                discount,
                netAmount,
                taxableValue,
                cgst,
                sgst,
                totalTax,
                grandTotal,
                isReplacementBill: isReplacementSale(sale),
                exchangeCreditAmount: isReplacementSale(sale) ? computeSaleExchangeCredit(sale) : 0,
                paymentMethod: sale.paymentMethod,
                payments: sale.paymentMethod === 'SPLIT' && freshPayments.length
                    ? freshPayments.map(p => ({ paymentMode: p.paymentMode, amount: p.amount }))
                    : undefined
            });
        }

        // Deduct refunds from net totals, daily collections, and tax slabs
        let totalRefunded = 0;
        const refundRows: any[] = [];
        for (const refund of refunds) {
            const amt = round2(Number(refund.totalRefundAmount || 0));
            if (amt <= 0) continue;
            totalRefunded = round2(totalRefunded + amt);

            const origTotal = Number(refund.invoice?.grandTotal || 0);
            const origTax = Number(refund.invoice?.taxAmount || 0);
            const taxReversed = origTotal > 0
                ? round2((amt / origTotal) * origTax)
                : round2((amt * 5) / 105);
            const taxableReversed = round2(amt - taxReversed);
            const halfReversed = round2(taxReversed / 2);

            summary.netAmount = round2(summary.netAmount - amt);
            summary.grandTotal = round2(summary.grandTotal - amt);
            summary.totalTax = round2(summary.totalTax - taxReversed);
            summary.cgst = round2(summary.cgst - halfReversed);
            summary.sgst = round2(summary.sgst - (taxReversed - halfReversed));
            summary.taxableValue = round2(summary.taxableValue - taxableReversed);

            const dateKey = getLocalDateStr(refund.refundDate, SHOP_TZ_OFFSET_MINUTES);
            const daily = ensureDaily(dateKey);
            daily.netAmount = round2(daily.netAmount - amt);
            daily.grandTotal = round2(daily.grandTotal - amt);
            daily.totalTax = round2(daily.totalTax - taxReversed);
            daily.cgst = round2(daily.cgst - halfReversed);
            daily.sgst = round2(daily.sgst - (taxReversed - halfReversed));
            daily.taxableValue = round2(daily.taxableValue - taxableReversed);

            for (const p of refund.payments || []) {
                const mode = (p.paymentMode || '').toUpperCase();
                if (mode === 'CASH') daily.cash = round2(daily.cash - p.amount);
                else if (mode === 'UPI') daily.upi = round2(daily.upi - p.amount);
                else if (mode === 'CARD') daily.card = round2(daily.card - p.amount);
            }

            const defaultRate = refund.invoice?.items?.[0]?.taxRate ?? 5;
            if (slabMap.has(defaultRate)) {
                const slab = slabMap.get(defaultRate)!;
                slab.taxableValue = round2(slab.taxableValue - taxableReversed);
                slab.cgst = round2(slab.cgst - halfReversed);
                slab.sgst = round2(slab.sgst - (taxReversed - halfReversed));
                slab.totalTax = round2(slab.totalTax - taxReversed);
            }

            refundRows.push({
                id: refund.id,
                billNo: refund.invoice?.billNo || '',
                refundDate: refund.refundDate,
                amount: amt,
                reason: refund.reason,
            });
        }

        const voidedSales = sales.filter(s => s.status === 'VOIDED');

        res.json({
            summary,
            refundSummary: { count: refundRows.length, totalRefunded },
            refunds: refundRows,
            daily: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
            slabs: Array.from(slabMap.values()).sort((a, b) => a.rate - b.rate),
            hsnSummary: Array.from(hsnMap.values()).sort((a, b) => a.hsn.localeCompare(b.hsn)),
            sales: completedSaleRows,
            cancelledInvoices: voidedSales.map((sale) => ({
                id: sale.id,
                billNo: sale.billNo,
                createdAt: sale.createdAt,
                grossAmount: sale.subtotal,
                discount: sale.discount,
                amount: sale.grandTotal,
                status: sale.status,
                paymentMethod: sale.paymentMethod
            }))
        });
    } catch (error) {
        console.error('GST report error:', error);
        res.status(500).json({ error: 'Failed to fetch GST report' });
    }
});

export default router;
