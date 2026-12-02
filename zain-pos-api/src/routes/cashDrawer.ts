import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import {
    SHOP_TZ_OFFSET_MINUTES,
    round2,
    getLocalDateStr,
    getLocalDayUtcBounds,
    computeDayCashFromRecords,
    computeRegisterTotals,
    dedupeLatestClosedPerDate
} from '../lib/cashDrawerMath';

const router = Router();

router.use(authMiddleware);
router.use(async (req: AuthRequest, res, next) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permManageCashDrawer || u.permViewReports),
        'Missing permission to view Cash Drawer monitor'
    );
    if (!actor) return;
    return next();
});

function buildEffectiveSaleDateWhere(startDate: Date, endDate: Date) {
    return {
        OR: [
            { actualSaleDate: { gte: startDate, lte: endDate } },
            {
                AND: [
                    { actualSaleDate: null },
                    { createdAt: { gte: startDate, lte: endDate } }
                ]
            }
        ]
    };
}

async function computeDayCashSales(dateStr: string, offsetMinutes = SHOP_TZ_OFFSET_MINUTES) {
    const { dayStart, dayEnd } = getLocalDayUtcBounds(dateStr, offsetMinutes);

    const [sales, refunds] = await Promise.all([
        prisma.sale.findMany({
            where: {
                status: 'COMPLETED',
                ...buildEffectiveSaleDateWhere(dayStart, dayEnd)
            },
            include: { payments: true },
            orderBy: { createdAt: 'desc' }
        }),
        prisma.refund.findMany({
            where: {
                refundDate: { gte: dayStart, lte: dayEnd }
            },
            include: {
                payments: true,
                invoice: { select: { billNo: true, customerName: true } }
            },
            orderBy: { refundDate: 'desc' }
        })
    ]);

    return computeDayCashFromRecords(sales, refunds);
}

// Live Cash Drawer summary for current open register (or latest closed today)
router.get('/summary', async (_req, res) => {
    try {
        const todayStr = getLocalDateStr(new Date(), SHOP_TZ_OFFSET_MINUTES);

        // 1. Prefer any currently OPEN register (including previous unclosed shift)
        let register = await prisma.cashRegister.findFirst({
            where: { status: 'OPEN' },
            include: { transactions: { orderBy: { createdAt: 'desc' } } },
            orderBy: [{ date: 'desc' }, { openedAt: 'desc' }]
        });

        let isPreviousDayUnclosed = false;
        let unclosedRegisterDate: string | null = null;

        if (register) {
            if (register.date < todayStr) {
                isPreviousDayUnclosed = true;
                unclosedRegisterDate = register.date;
            }
        } else {
            // 2. Otherwise check if today's register is already CLOSED (PostgreSQL NULLS LAST)
            register = await prisma.cashRegister.findFirst({
                where: { date: todayStr, status: 'CLOSED' },
                include: { transactions: { orderBy: { createdAt: 'desc' } } },
                orderBy: [
                    { closedAt: { sort: 'desc', nulls: 'last' } },
                    { openedAt: 'desc' },
                    { id: 'desc' }
                ]
            });
        }

        const effectiveDateStr = register?.date || todayStr;

        const thirtyDaysAgoStr = getLocalDateStr(
            new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
            SHOP_TZ_OFFSET_MINUTES
        );

        // Fetch most recent prior closed register (for Yesterday's Float) + deduplicated 30d variance
        const [lastClosedBefore, totalClosedCount, recentClosedRaw, openDatesRaw] = await Promise.all([
            prisma.cashRegister.findFirst({
                where: {
                    status: 'CLOSED',
                    date: { lt: effectiveDateStr },
                    closingActual: { not: null }
                },
                orderBy: [
                    { date: 'desc' },
                    { closedAt: { sort: 'desc', nulls: 'last' } },
                    { openedAt: 'desc' }
                ],
                select: { id: true, date: true, closingActual: true, closingExpected: true, difference: true }
            }),
            prisma.cashRegister.count({ where: { status: 'CLOSED' } }),
            prisma.cashRegister.findMany({
                where: {
                    status: 'CLOSED',
                    date: { gte: thirtyDaysAgoStr }
                },
                orderBy: [
                    { date: 'desc' },
                    { closedAt: { sort: 'desc', nulls: 'last' } },
                    { openedAt: 'desc' },
                    { id: 'desc' }
                ],
                select: { id: true, date: true, difference: true, closedAt: true, openedAt: true }
            }),
            prisma.cashRegister.findMany({
                where: { status: 'OPEN' },
                select: { date: true }
            })
        ]);

        const openDates = new Set(openDatesRaw.map((r) => r.date));
        const recentClosed = dedupeLatestClosedPerDate(recentClosedRaw, openDates);
        const netVariance30d = round2(recentClosed.reduce((s, r) => s + Number(r.difference || 0), 0));
        const shortageCount30d = recentClosed.filter((r) => Number(r.difference || 0) <= -1).length;

        const carriedClosingActual = lastClosedBefore?.closingActual != null
            ? round2(Number(lastClosedBefore.closingActual))
            : 0;

        if (!register) {
            // Today's register hasn't been created/synced from Desktop POS yet:
            // carry forward yesterday's closing actual just like Desktop register:get-current does.
            const todaySales = await computeDayCashSales(todayStr, SHOP_TZ_OFFSET_MINUTES);
            return res.json({
                todayStr,
                register: null,
                openingFloat: carriedClosingActual,
                isEstimatedFloat: true,
                floatSourceDate: lastClosedBefore?.date ?? null,
                yesterdayClosingActual: lastClosedBefore?.closingActual != null ? round2(Number(lastClosedBefore.closingActual)) : null,
                grossCashSales: todaySales.grossCashSales,
                cashRefunds: todaySales.cashRefunds,
                netCashSales: todaySales.netCashSales,
                cashIn: 0,
                cashOut: 0,
                expectedCash: round2(carriedClosingActual + todaySales.netCashSales),
                isPreviousDayUnclosed: false,
                unclosedRegisterDate: null,
                totalClosedCount,
                ledger: todaySales.entries,
                metrics30d: {
                    closedShifts: recentClosed.length,
                    netVariance: netVariance30d,
                    shortageShifts: shortageCount30d
                }
            });
        }

        const salesData = await computeDayCashSales(register.date, SHOP_TZ_OFFSET_MINUTES);
        const { openingFloat, cashIn, cashOut, expectedCash } = computeRegisterTotals({
            openingFloat: register.openingFloat,
            netCashSales: salesData.netCashSales,
            transactions: register.transactions
        });

        const manualEntries = register.transactions.map((t) => ({
            id: t.id,
            type: t.type,
            category: t.category,
            amount: round2(Number(t.amount || 0)),
            note: t.note,
            createdAt: t.createdAt
        }));

        const ledger = [...salesData.entries, ...manualEntries].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

        res.json({
            todayStr,
            register,
            openingFloat,
            isEstimatedFloat: false,
            floatSourceDate: lastClosedBefore?.date ?? null,
            yesterdayClosingActual: lastClosedBefore?.closingActual != null ? round2(Number(lastClosedBefore.closingActual)) : null,
            grossCashSales: salesData.grossCashSales,
            cashRefunds: salesData.cashRefunds,
            netCashSales: salesData.netCashSales,
            cashIn,
            cashOut,
            expectedCash,
            isPreviousDayUnclosed,
            unclosedRegisterDate,
            totalClosedCount,
            ledger,
            metrics30d: {
                closedShifts: recentClosed.length,
                netVariance: netVariance30d,
                shortageShifts: shortageCount30d
            }
        });
    } catch (error: any) {
        console.error('Cash drawer summary error:', error);
        res.status(500).json({ error: error.message || 'Failed to load cash drawer summary' });
    }
});

// Shift closing history list — mirrors Desktop register:get-history (1 latest closing per day + computed cashSales)
router.get('/registers', async (req, res) => {
    try {
        const limit = Math.min(5000, Math.max(1, parseInt(req.query.limit as string, 10) || 365));
        const mode = String(req.query.mode || 'history');
        const statusParam = req.query.status ? String(req.query.status) : undefined;
        const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
        const endDate = req.query.endDate ? String(req.query.endDate) : undefined;

        const where: any = {};
        if (mode === 'history') {
            where.status = 'CLOSED';
        } else if (statusParam && statusParam !== 'ALL') {
            where.status = statusParam;
        }
        if (startDate || endDate) {
            where.date = {};
            if (startDate) where.date.gte = startDate;
            if (endDate) where.date.lte = endDate;
        }

        const registers = await prisma.cashRegister.findMany({
            where,
            include: {
                transactions: { orderBy: { createdAt: 'asc' } }
            },
            orderBy: [
                { date: 'desc' },
                { closedAt: { sort: 'desc', nulls: 'last' } },
                { openedAt: 'desc' },
                { id: 'desc' }
            ],
            take: mode === 'history' ? Math.min(5000, limit * 3) : limit
        });

        // Deduplicate per day in history mode (latest saved closing per date, excluding days with still-open register like Desktop does)
        let deduped = registers;
        if (mode === 'history') {
            const openDates = new Set(
                (await prisma.cashRegister.findMany({ where: { status: 'OPEN' }, select: { date: true } })).map((r) => r.date)
            );
            deduped = dedupeLatestClosedPerDate(registers, openDates, limit);
        }

        const enriched = await Promise.all(deduped.map(async (reg) => {
            const cashIn = round2(
                reg.transactions
                    .filter((t) => t.type === 'CASH_IN')
                    .reduce((s, t) => s + Number(t.amount || 0), 0)
            );
            const cashOut = round2(
                reg.transactions
                    .filter((t) => t.type === 'CASH_OUT')
                    .reduce((s, t) => s + Number(t.amount || 0), 0)
            );

            const cashSales = reg.closingExpected != null
                ? round2(Number(reg.closingExpected) - Number(reg.openingFloat || 0) + cashOut - cashIn)
                : (await computeDayCashSales(reg.date, SHOP_TZ_OFFSET_MINUTES)).netCashSales;

            return {
                ...reg,
                cashIn,
                cashOut,
                cashSales
            };
        }));

        res.json(enriched);
    } catch (error: any) {
        console.error('Cash drawer registers error:', error);
        res.status(500).json({ error: error.message || 'Failed to fetch cash registers' });
    }
});

// Filterable manual drawer transactions (withdrawals, expenses, top-ups)
router.get('/transactions', async (req, res) => {
    try {
        const limit = Math.min(500, Math.max(1, parseInt(req.query.limit as string, 10) || 200));
        const type = req.query.type && req.query.type !== 'ALL' ? String(req.query.type) : undefined;
        const category = req.query.category && req.query.category !== 'ALL' ? String(req.query.category) : undefined;

        const where: any = {};
        if (type) where.type = type;
        if (category) where.category = category;

        const transactions = await prisma.cashDrawerTx.findMany({
            where,
            include: {
                register: {
                    select: { date: true, status: true }
                }
            },
            orderBy: { createdAt: 'desc' },
            take: limit
        });

        res.json(transactions);
    } catch (error: any) {
        console.error('Cash drawer transactions error:', error);
        res.status(500).json({ error: error.message || 'Failed to fetch cash drawer transactions' });
    }
});

export default router;
