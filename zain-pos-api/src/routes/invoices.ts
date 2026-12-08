import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { Parser } from 'json2csv';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import { computeSaleExchangeCredit, isReplacementSale } from '../lib/cashDrawerMath';

const router = Router();

function extractOriginalBillNo(remarks?: string | null): string | null {
    if (!remarks) return null;
    const match = String(remarks).match(/Replacement sale for Invoice #(\d+)/i);
    return match?.[1] || null;
}

function extractReplacementBillNo(remarks?: string | null): string | null {
    if (!remarks) return null;
    const match = String(remarks).match(/Replacement Bill #(\d+)/i);
    return match?.[1] || null;
}

router.use(authMiddleware);
router.use(async (req: AuthRequest, res, next) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewSales || u.permViewReports || u.permViewGstReports || u.permEditSales),
        'Missing permission to view invoices'
    );
    if (!actor) return;
    return next();
});

const parseDate = (value?: string) => {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
};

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

// Get recent sales (invoices)
router.get('/', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit as string) || 20; // Default lower limit for better performance
        const page = parseInt(req.query.page as string) || 1;
        const search = req.query.search as string;
        const statusParam = ((req.query.status as string) || 'COMPLETED').toUpperCase();
        const paymentMethodParam = ((req.query.paymentMethod as string) || 'ALL').toUpperCase();
        const startDate = parseDate(req.query.startDate as string);
        const endDate = parseDate(req.query.endDate as string);
        const skip = (page - 1) * limit;

        const where: any = {};

        if (statusParam !== 'ALL') {
            where.status = statusParam;
        } else {
            where.status = { not: 'REPLACED' };
        }

        if (paymentMethodParam !== 'ALL') {
            if (paymentMethodParam === 'EXCHANGE') {
                where.AND = [
                    ...(where.AND || []),
                    {
                        OR: [
                            { paymentMethod: 'EXCHANGE' },
                            { payments: { some: { paymentMode: 'EXCHANGE_CREDIT' } } }
                        ]
                    }
                ];
            } else {
                where.paymentMethod = paymentMethodParam;
            }
        }

        // Search filter
        if (search) {
            where.OR = [
                { customerName: { contains: search } },
                { customerPhone: { contains: search } },
                { billNo: { contains: search } }
            ];
        }

        // Date range filter
        const dateFilter = buildEffectiveSaleDateWhere(startDate, endDate);
        if (dateFilter) {
            where.AND = [...(where.AND || []), dateFilter];
        }

        const [sales, total] = await Promise.all([
            prisma.sale.findMany({
                where,
                select: {
                    id: true,
                    billNo: true,
                    grandTotal: true,
                    paidAmount: true,
                    paymentMethod: true,
                    remarks: true,
                    status: true,
                    createdAt: true,
                    actualSaleDate: true,
                    customerName: true,
                    customerPhone: true,
                    _count: { select: { items: true } },
                    payments: { select: { paymentMode: true, amount: true } },
                    refunds: { select: { totalRefundAmount: true } },
                    exchanges: { select: { id: true } },
                },
                orderBy: { createdAt: 'desc' },
                take: limit,
                skip
            }),
            prisma.sale.count({ where })
        ]);

        // Map to a format expected by the frontend
        const invoices = sales.map(s => {
            const isRepl = isReplacementSale(s);
            const exchCredit = isRepl ? computeSaleExchangeCredit(s) : 0;
            const netPaid = isRepl ? Math.max(0, Number(s.grandTotal || 0) - exchCredit) : Number(s.grandTotal || 0);
            const originalBillNo = isRepl ? extractOriginalBillNo(s.remarks) : null;
            const replacementBillNo = !isRepl && (s.exchanges || []).length > 0 ? extractReplacementBillNo(s.remarks) : null;

            return {
                id: s.id,
                billNo: s.billNo,
                total: netPaid,
                grossTotal: s.grandTotal,
                exchangeCreditAmount: exchCredit,
                isReplacementBill: isRepl,
                originalBillNo,
                replacementBillNo,
                paymentMethod: s.paymentMethod,
                status: s.status,
                refundedAmount: (s.refunds || []).reduce((sum, r) => sum + Number(r.totalRefundAmount || 0), 0),
                hasExchange: (s.exchanges || []).length > 0,
                createdAt: s.actualSaleDate || s.createdAt,
                customer: {
                    name: s.customerName || 'Walk-in Customer',
                    phone: s.customerPhone || 'N/A'
                },
                itemCount: s._count.items,
                items: [] // full items loaded on demand via GET /invoices/:id
            };
        });

        res.json({
            invoices,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('Invoices error:', error);
        res.status(500).json({ error: 'Failed to fetch invoices' });
    }
});

// Export Invoices (CSV)
router.get('/export', async (req, res) => {
    try {
        const search = req.query.search as string;
        const startDate = parseDate(req.query.startDate as string);
        const endDate = parseDate(req.query.endDate as string);
        const paymentMethod = req.query.paymentMethod as string;
        const statusParam = ((req.query.status as string) || 'COMPLETED').toUpperCase();

        const where: any = {};
        if (statusParam !== 'ALL') {
            where.status = statusParam;
        } else {
            where.status = { not: 'REPLACED' };
        }

        if (search) {
            where.OR = [
                { customerName: { contains: search } },
                { customerPhone: { contains: search } },
                { billNo: { contains: search } }
            ];
        }

        const dateFilter = buildEffectiveSaleDateWhere(startDate, endDate);
        if (dateFilter) {
            where.AND = [...(where.AND || []), dateFilter];
        }

        if (paymentMethod && paymentMethod !== 'ALL') {
            where.paymentMethod = paymentMethod;
        }

        const sales = await prisma.sale.findMany({
            where,
            include: {
                items: true,
                payments: true,
                user: { select: { name: true } }
            },
            orderBy: { createdAt: 'desc' }
        });

        const invoices = sales.map((s: any) => {
            const isRepl = isReplacementSale(s);
            const exchCredit = isRepl ? computeSaleExchangeCredit(s) : 0;
            const netPaid = isRepl ? Math.max(0, Number(s.grandTotal || 0) - exchCredit) : Number(s.grandTotal || 0);
            return {
                'Bill No': s.billNo,
                'Type': isRepl ? 'Replacement' : 'Sale',
                'Customer Name': s.customerName || 'Walk-in',
                'Phone': s.customerPhone || 'N/A',
                'Date': (s.actualSaleDate || s.createdAt).toISOString().split('T')[0],
                'Time': (s.actualSaleDate || s.createdAt).toLocaleTimeString(),
                'Subtotal': s.subtotal,
                'Discount': s.discount,
                'Tax': s.taxAmount,
                'Grand Total': s.grandTotal,
                'Exchange Credit': exchCredit,
                'Net Paid': netPaid,
                'Payment Method': s.paymentMethod,
                'Status': s.status,
                'Cashier': s.user?.name || 'Unknown',
                'Items': s.items.map((i: any) => `${i.quantity}x ${i.productName}`).join(', ')
            };
        });

        const json2csvParser = new Parser();
        const csv = json2csvParser.parse(invoices);

        res.header('Content-Type', 'text/csv');
        res.attachment(`invoices-${new Date().toISOString().split('T')[0]}.csv`);
        res.send(csv);

    } catch (error) {
        console.error('Export error:', error);
        res.status(500).json({ error: 'Failed to export invoices' });
    }
});

// Get sales by ID
router.get('/:id', async (req, res) => {
    try {
        const id = req.params.id;

        const sale = await prisma.sale.findUnique({
            where: { id },
            include: {
                items: true,
                user: { select: { name: true } },
                payments: true
            }
        });

        if (!sale) {
            return res.status(404).json({ error: 'Sale record not found' });
        }

        const isRepl = isReplacementSale(sale);
        const exchCredit = isRepl ? computeSaleExchangeCredit(sale) : 0;
        const originalBillNo = isRepl ? extractOriginalBillNo(sale.remarks) : null;

        const invoice = {
            id: sale.id,
            billNo: sale.billNo,
            total: sale.grandTotal,
            subtotal: sale.subtotal,
            discount: sale.discount,
            taxAmount: sale.taxAmount,
            cgst: sale.cgst,
            sgst: sale.sgst,
            paymentMethod: sale.paymentMethod,
            paidAmount: sale.paidAmount,
            changeAmount: sale.changeAmount,
            status: sale.status,
            isReplacementBill: isRepl,
            originalBillNo,
            exchangeCreditAmount: exchCredit,
            cashierName: sale.user?.name || 'Staff',
            payments: sale.payments?.map(p => ({ paymentMode: p.paymentMode, amount: p.amount })),
            createdAt: sale.actualSaleDate || sale.createdAt,
            customer: {
                name: sale.customerName || 'Walk-in Customer',
                phone: sale.customerPhone || 'N/A'
            },
            items: sale.items.map(i => ({
                id: i.id,
                quantity: i.quantity,
                mrp: i.mrp,
                sellingPrice: i.sellingPrice,
                discount: i.discount,
                taxRate: i.taxRate,
                total: i.total,
                product: {
                    name: i.productName + (i.variantInfo ? ` (${i.variantInfo})` : '')
                }
            }))
        };

        res.json(invoice);
    } catch (error) {
        console.error('Invoice detail error:', error);
        res.status(500).json({ error: 'Failed to fetch invoice' });
    }
});

// Search sales
router.get('/search/:query', async (req, res) => {
    try {
        const query = req.params.query;

        const sales = await prisma.sale.findMany({
            where: {
                status: { not: 'REPLACED' },
                OR: [
                    { customerName: { contains: query } },
                    { customerPhone: { contains: query } },
                    { billNo: { contains: query } }
                ]
            },
            include: {
                items: true
            },
            orderBy: { createdAt: 'desc' },
            take: 50
        });

        const invoices = sales.map(s => ({
            id: s.id,
            billNo: s.billNo,
            total: s.grandTotal,
            createdAt: s.actualSaleDate || s.createdAt,
            customer: {
                name: s.customerName || 'Walk-in Customer',
                phone: s.customerPhone || 'N/A'
            },
            items: s.items.map(i => ({
                quantity: i.quantity,
                product: {
                    name: i.productName + (i.variantInfo ? ` (${i.variantInfo})` : '')
                }
            }))
        }));

        res.json(invoices);
    } catch (error) {
        console.error('Invoice search error:', error);
        res.status(500).json({ error: 'Failed to search invoices' });
    }
});

export default router;
