import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import { computeSaleExchangeCredit, computeSaleNetRevenue, isReplacementSale, round2 } from '../lib/cashDrawerMath';

const router = Router();

router.use(authMiddleware);
router.use(async (req: AuthRequest, res, next) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewSales || u.permViewReports || u.permViewGstReports || u.permViewInsights),
        'Missing permission to view sales'
    );
    if (!actor) return;
    return next();
});

const buildEffectiveSaleDateWhere = (startDate: Date | null, endDate: Date | null) => {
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
            { actualSaleDate: actualSaleDate },
            {
                AND: [
                    { actualSaleDate: null },
                    { createdAt }
                ]
            }
        ]
    };
};

// Get paginated sales list
router.get('/', async (req, res) => {
    try {
        const page = parseInt(req.query.page as string) || 1;
        const limit = parseInt(req.query.limit as string) || 50;
        const skip = (page - 1) * limit;

        const startDate = req.query.startDate ? new Date(req.query.startDate as string) : null;
        const endDate = req.query.endDate ? new Date(req.query.endDate as string) : null;

        // Build filter
        const where: any = {
            status: 'COMPLETED'
        };

        const dateFilter = buildEffectiveSaleDateWhere(startDate, endDate);
        if (dateFilter) {
            where.AND = [...(where.AND || []), dateFilter];
        }

        const [sales, total] = await Promise.all([
            prisma.sale.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    user: {
                        select: { name: true }
                    },
                    items: true
                }
            }),
            prisma.sale.count({ where })
        ]);

        res.json({
            data: sales,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('Failed to fetch sales list:', error);
        res.status(500).json({ error: 'Failed to fetch sales list' });
    }
});

// Get sales summary (flexible date range)
router.get('/summary', async (req, res) => {
    try {
        const isAllTime = req.query.allTime === 'true';
        const startDate = isAllTime
            ? null
            : (req.query.startDate ? new Date(req.query.startDate as string) : new Date());
        const endDate = isAllTime
            ? null
            : (req.query.endDate ? new Date(req.query.endDate as string) : new Date());

        // If no time specified on non-AllTime default, set to start/end of today
        if (startDate && !req.query.startDate) startDate.setHours(0, 0, 0, 0);
        if (endDate && !req.query.endDate) endDate.setHours(23, 59, 59, 999);

        const dateWhere = buildEffectiveSaleDateWhere(startDate, endDate) || {};
        const completedWhere = {
            status: 'COMPLETED',
            ...dateWhere
        };

        const [agg, replacementSales, refundAgg] = await Promise.all([
            prisma.sale.aggregate({
                where: completedWhere,
                _sum: { grandTotal: true, taxAmount: true },
                _count: { id: true }
            }),
            prisma.sale.findMany({
                where: {
                    AND: [
                        completedWhere,
                        {
                            OR: [
                                { paymentMethod: 'EXCHANGE' },
                                { remarks: { contains: 'Replacement sale for Invoice' } },
                                { payments: { some: { paymentMode: 'EXCHANGE_CREDIT' } } }
                            ]
                        }
                    ]
                },
                select: {
                    grandTotal: true,
                    paymentMethod: true,
                    remarks: true,
                    payments: { select: { paymentMode: true, amount: true } }
                }
            }),
            prisma.refund.aggregate({
                where: { invoice: completedWhere },
                _sum: { totalRefundAmount: true }
            })
        ]);

        const grossSales = agg._sum.grandTotal ?? 0;
        const exchangeCreditTotal = replacementSales.reduce((sum, s) => sum + computeSaleExchangeCredit(s), 0);
        const refundTotal = refundAgg._sum.totalRefundAmount ?? 0;
        const totalSales = round2(Math.max(0, grossSales - exchangeCreditTotal - refundTotal));
        const totalTax = agg._sum.taxAmount ?? 0;
        const totalOrders = agg._count.id ?? 0;

        res.json({
            totalSales,
            totalTax,
            totalOrders,
            averageOrderValue: totalOrders > 0 ? totalSales / totalOrders : 0,
            range: { start: startDate, end: endDate }
        });
    } catch (error) {
        console.error('Sales summary error:', error);
        res.status(500).json({ error: 'Failed to fetch sales summary' });
    }
});

// Get daily sales trend
router.get('/daily', async (req, res) => {
    try {
        const isAllTime = req.query.allTime === 'true';
        const endDate = isAllTime
            ? null
            : (req.query.endDate ? new Date(req.query.endDate as string) : new Date());
        const startDate = isAllTime
            ? null
            : (req.query.startDate
                ? new Date(req.query.startDate as string)
                : new Date(new Date().setDate((endDate as Date).getDate() - 30)));
        const parsedOffset = req.query.timezoneOffset !== undefined ? parseInt(req.query.timezoneOffset as string, 10) : NaN;
        const timezoneOffset = Number.isFinite(parsedOffset) ? parsedOffset : -330;

        const sales = await prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                ...(buildEffectiveSaleDateWhere(startDate, endDate) || {})
            },
            select: {
                grandTotal: true,
                paymentMethod: true,
                remarks: true,
                createdAt: true,
                actualSaleDate: true,
                payments: { select: { paymentMode: true, amount: true } },
                refunds: { select: { totalRefundAmount: true } }
            },
            orderBy: { createdAt: 'asc' }
        });

        const dailySales: Record<string, { date: string; sales: number; orders: number }> = {};

        sales.forEach(sale => {
            const effectiveDate = sale.actualSaleDate ?? sale.createdAt;
            const date = new Date(effectiveDate.getTime() - (timezoneOffset * 60 * 1000)).toISOString().split('T')[0];
            if (!dailySales[date]) {
                dailySales[date] = { date, sales: 0, orders: 0 };
            }
            dailySales[date].sales = round2(dailySales[date].sales + computeSaleNetRevenue(sale));
            dailySales[date].orders += 1;
        });

        // Fill gaps if needed (optional, keeping simple for now)
        res.json(Object.values(dailySales).sort((a, b) => a.date.localeCompare(b.date)));
    } catch (error) {
        console.error('Daily sales error:', error);
        res.status(500).json({ error: 'Failed to fetch daily sales' });
    }
});

// Get hourly sales (single day or date range)
router.get('/hourly', async (req, res) => {
    try {
        let startDate: Date;
        let endDate: Date;

        if (req.query.startDate && req.query.endDate) {
            startDate = new Date(req.query.startDate as string);
            endDate = new Date(req.query.endDate as string);
        } else {
            const date = req.query.date ? new Date(req.query.date as string) : new Date();
            startDate = new Date(date); startDate.setHours(0, 0, 0, 0);
            endDate = new Date(date); endDate.setHours(23, 59, 59, 999);
        }

        const timezoneOffset = req.query.timezoneOffset ? parseInt(req.query.timezoneOffset as string) : -330; // Default to IST (-330 minutes)

        const sales = await prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                ...(buildEffectiveSaleDateWhere(startDate, endDate) || {})
            },
            select: {
                grandTotal: true,
                paymentMethod: true,
                remarks: true,
                createdAt: true,
                actualSaleDate: true,
                payments: { select: { paymentMode: true, amount: true } },
                refunds: { select: { totalRefundAmount: true } }
            }
        });

        const hourlySales: Record<number, { hour: number; sales: number; orders: number }> = {};

        for (let i = 0; i < 24; i++) {
            hourlySales[i] = { hour: i, sales: 0, orders: 0 };
        }

        sales.forEach(sale => {
            const effectiveDate = sale.actualSaleDate ?? sale.createdAt;
            // Shift UTC date by client timezone offset to get local time represented as UTC
            const localTime = new Date(effectiveDate.getTime() - (timezoneOffset * 60 * 1000));
            const hour = localTime.getUTCHours();
            if (hour >= 0 && hour < 24) {
                hourlySales[hour].sales = round2(hourlySales[hour].sales + computeSaleNetRevenue(sale));
                hourlySales[hour].orders += 1;
            }
        });

        res.json(Object.values(hourlySales));
    } catch (error) {
        console.error('Hourly sales error:', error);
        res.status(500).json({ error: 'Failed to fetch hourly sales' });
    }
});

// Get payment mode audit for selected period
router.get('/audit-payment-modes', async (req, res) => {
    try {
        const isAllTime = req.query.allTime === 'true';
        const startDate = isAllTime
            ? null
            : (req.query.startDate ? new Date(req.query.startDate as string) : new Date());
        const endDate = isAllTime
            ? null
            : (req.query.endDate ? new Date(req.query.endDate as string) : new Date());

        if (startDate && !req.query.startDate) startDate.setHours(0, 0, 0, 0);
        if (endDate && !req.query.endDate) endDate.setHours(23, 59, 59, 999);

        const sales = await prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                ...(buildEffectiveSaleDateWhere(startDate, endDate) || {})
            },
            select: {
                id: true,
                billNo: true,
                grandTotal: true,
                paymentMethod: true,
                remarks: true,
                createdAt: true,
                payments: true
            },
            orderBy: { createdAt: 'desc' },
            take: isAllTime ? 200 : undefined
        });

        // Group by payment mode
        const audit: Record<string, any[]> = {
            'CASH': [],
            'UPI': [],
            'CARD': []
        };

        sales.forEach(sale => {
            const mode = sale.paymentMethod || 'CASH';
            const isRepl = isReplacementSale(sale);
            const exchCredit = isRepl ? computeSaleExchangeCredit(sale) : 0;

            if ((mode === 'SPLIT' || isRepl) && sale.payments && sale.payments.length > 0) {
                // Attribute each fresh payment portion to its bucket; exclude EXCHANGE_CREDIT from cash/UPI/card totals
                const freshPayments = sale.payments.filter(
                    (p: any) => String(p.paymentMode || '').toUpperCase() !== 'EXCHANGE_CREDIT'
                );
                if (freshPayments.length > 0) {
                    freshPayments.forEach((payment: any) => {
                        const pMode = (payment.paymentMode || 'CASH').toUpperCase();
                        if (!audit[pMode]) audit[pMode] = [];
                        audit[pMode].push({
                            id: sale.id,
                            billNo: sale.billNo,
                            grandTotal: payment.amount,
                            paymentMethod: pMode,
                            createdAt: sale.createdAt,
                            isSplit: mode === 'SPLIT',
                            isReplacementBill: isRepl,
                            exchangeCreditAmount: exchCredit,
                            originalTotal: sale.grandTotal
                        });
                    });
                } else {
                    if (!audit['EXCHANGE']) audit['EXCHANGE'] = [];
                    audit['EXCHANGE'].push({
                        id: sale.id,
                        billNo: sale.billNo,
                        grandTotal: 0,
                        paymentMethod: 'EXCHANGE',
                        createdAt: sale.createdAt,
                        isReplacementBill: true,
                        exchangeCreditAmount: exchCredit,
                        originalTotal: sale.grandTotal
                    });
                }
            } else {
                const netPaid = isRepl ? Math.max(0, Number(sale.grandTotal || 0) - exchCredit) : Number(sale.grandTotal || 0);
                if (!audit[mode]) audit[mode] = [];
                audit[mode].push({
                    ...sale,
                    grandTotal: netPaid,
                    isReplacementBill: isRepl,
                    exchangeCreditAmount: exchCredit,
                    originalTotal: sale.grandTotal
                });
            }
        });

        res.json(audit);
    } catch (error) {
        console.error('Audit error:', error);
        res.status(500).json({ error: 'Failed to fetch payment audit' });
    }
});

export default router;
