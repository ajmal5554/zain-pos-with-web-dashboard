import { PrismaClient, User } from '@prisma/client';
import { getShopId } from '../lib/runtime';
import { computeSaleExchangeCredit, round2 } from '../lib/cashDrawerMath';
import { getCloudManagerOverview } from './managerCloud';
import {
    buildEffectiveSaleDateWhere,
    fmtIstDateTime,
    fmtRs,
    fmtRsFromPaise,
    isDemoRecord,
    istDay,
    maskPhone,
    maskPhonesInText,
    phoneMatchesSearch,
    resolveCanonicalProductName,
    resolveIstDateRange,
} from './mcpHelpers';

export interface McpToolResult {
    text: string;
    structured: any;
    isError?: boolean;
}

const pctDelta = (cur: number, prev: number) =>
    prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;

async function aggregateSalesPeriod(
    prisma: PrismaClient,
    start: Date,
    endExclusive: Date,
    options: { includeHistorical: boolean; categoryFilter: string; canCost: boolean }
) {
    const where: any = {
        status: 'COMPLETED',
        ...(options.includeHistorical ? {} : { isHistorical: false }),
        ...buildEffectiveSaleDateWhere(start, endExclusive),
    };

    const [sales, refunds, exchanges] = await Promise.all([
        prisma.sale.findMany({
            where,
            include: {
                user: { select: { name: true, username: true } },
                payments: true,
                items: {
                    include: {
                        variant: { include: { product: { include: { category: true } } } },
                    },
                },
            },
        }),
        prisma.refund
            .findMany({
                where: {
                    refundDate: { gte: start, lt: endExclusive },
                    invoice: { status: 'COMPLETED', ...(options.includeHistorical ? {} : { isHistorical: false }) },
                },
                include: { invoice: { select: { billNo: true } }, items: true },
            })
            .catch(() => [] as any[]),
        prisma.exchange
            .findMany({
                where: {
                    exchangeDate: { gte: start, lt: endExclusive },
                    invoice: { status: 'COMPLETED', ...(options.includeHistorical ? {} : { isHistorical: false }) },
                },
                include: { invoice: { select: { billNo: true } }, items: true },
            })
            .catch(() => [] as any[]),
    ]);

    const cleanSales = (sales as any[]).filter((s) => !isDemoRecord(s.billNo));
    const cleanRefunds = (refunds as any[]).filter((r) => !isDemoRecord(r.invoice?.billNo));
    const cleanExchanges = (exchanges as any[]).filter((e) => !isDemoRecord(e.invoice?.billNo));

    let totalRevenue = 0;
    let totalDiscount = 0;
    let totalTax = 0;
    let totalUnits = 0;
    let trackedCostRevNet = 0;
    let trackedCostTotal = 0;
    let trackedCostUnits = 0;
    let unknownCostUnits = 0;

    const topMap = new Map<string, { name: string; category: string; qty: number; rev: number; sizes: Set<string>; profitEstimate: number | null }>();
    const catMap = new Map<string, { category: string; qty: number; rev: number; items: Set<string> }>();
    const sizeMap = new Map<string, { size: string; qty: number; rev: number }>();
    const payMap = new Map<string, number>();
    const staffMap = new Map<string, { staff: string; bills: number; revenue: number; discount: number }>();

    for (const s of cleanSales) {
        let billMatchedCategory = !options.categoryFilter;
        const staffName = s.user?.name || s.user?.username || 'Staff';
        let billCatRev = 0;

        for (const item of s.items || []) {
            const linkedProd = item.variant?.product;
            const cat = linkedProd?.category?.name || 'Uncategorized';
            if (isDemoRecord(item.productName) || isDemoRecord(cat)) continue;
            if (options.categoryFilter && !cat.toLowerCase().includes(options.categoryFilter)) continue;

            billMatchedCategory = true;
            const qty = Number(item.quantity || 0);
            const rev = Number(item.total || 0);
            const itemTax = Number(item.taxAmount || 0);
            const canonicalName = resolveCanonicalProductName(item.productName, linkedProd?.name);
            const sizeLabel = String(item.variant?.size || 'Standard').trim() || 'Standard';

            totalUnits += qty;
            billCatRev += rev;

            let itemProfit: number | null = null;
            const unitCost = Number(item.variant?.costPrice || 0);
            if (options.canCost && unitCost > 0) {
                const netRev = rev - itemTax;
                const costSum = unitCost * qty;
                trackedCostRevNet += netRev;
                trackedCostTotal += costSum;
                trackedCostUnits += qty;
                itemProfit = netRev - costSum;
            } else if (options.canCost) {
                unknownCostUnits += qty;
            }

            const prodKey = canonicalName.toLowerCase();
            const prodEntry = topMap.get(prodKey) || {
                name: canonicalName,
                category: cat,
                qty: 0,
                rev: 0,
                sizes: new Set<string>(),
                profitEstimate: options.canCost ? 0 : null,
            };
            prodEntry.qty += qty;
            prodEntry.rev += rev;
            prodEntry.sizes.add(sizeLabel);
            if (prodEntry.profitEstimate !== null && itemProfit !== null) {
                prodEntry.profitEstimate += itemProfit;
            }
            topMap.set(prodKey, prodEntry);

            const catEntry = catMap.get(cat) || { category: cat, qty: 0, rev: 0, items: new Set<string>() };
            catEntry.qty += qty;
            catEntry.rev += rev;
            catEntry.items.add(canonicalName);
            catMap.set(cat, catEntry);

            const szEntry = sizeMap.get(sizeLabel) || { size: sizeLabel, qty: 0, rev: 0 };
            szEntry.qty += qty;
            szEntry.rev += rev;
            sizeMap.set(sizeLabel, szEntry);
        }

        if (!billMatchedCategory) continue;

        const rawBillTotal = Number(s.grandTotal || 0);
        const exchangeCredit = options.categoryFilter ? 0 : computeSaleExchangeCredit(s);
        const netFreshTotal = exchangeCredit > 0 ? Math.max(0, round2(rawBillTotal - exchangeCredit)) : rawBillTotal;
        const effectiveRatio = rawBillTotal > 0 ? netFreshTotal / rawBillTotal : 1;

        const billTotal = options.categoryFilter ? billCatRev : netFreshTotal;
        const billDiscount = round2(Number(s.discount || 0) * effectiveRatio);
        totalRevenue = round2(totalRevenue + billTotal);
        if (!options.categoryFilter) {
            totalDiscount = round2(totalDiscount + billDiscount);
            totalTax = round2(totalTax + Number(s.taxAmount || 0) * effectiveRatio);

            const payments = Array.isArray(s.payments) && s.payments.length > 0
                ? s.payments
                : [{ paymentMode: s.paymentMethod || 'CASH', amount: netFreshTotal }];
            for (const p of payments) {
                const mode = String(p.paymentMode || 'CASH').toUpperCase();
                if (mode === 'EXCHANGE_CREDIT') continue;
                payMap.set(mode, round2((payMap.get(mode) || 0) + Number(p.amount || 0)));
            }
        }

        const st = staffMap.get(staffName) || { staff: staffName, bills: 0, revenue: 0, discount: 0 };
        st.bills++;
        st.revenue += billTotal;
        st.discount += billDiscount;
        staffMap.set(staffName, st);
    }

    const totalRefundAmount = cleanRefunds.reduce((sum, r) => sum + Number(r.totalRefundAmount || 0), 0);
    const totalExchangeDiff = cleanExchanges.reduce((sum, e) => sum + Number(e.differenceAmount || 0), 0);
    const estGrossProfit = options.canCost && trackedCostUnits > 0 ? trackedCostRevNet - trackedCostTotal : null;
    const estMarginPercent =
        estGrossProfit !== null && trackedCostRevNet > 0
            ? Math.round((estGrossProfit / trackedCostRevNet) * 1000) / 10
            : null;
    const costCoveragePercent =
        options.canCost && trackedCostUnits + unknownCostUnits > 0
            ? Math.round((trackedCostUnits / (trackedCostUnits + unknownCostUnits)) * 100)
            : null;

    return {
        bills: [...staffMap.values()].reduce((s, st) => s + st.bills, 0),
        totalUnits,
        totalRevenue: round2(totalRevenue),
        netAfterRefundsAndExchanges: round2(totalRevenue - totalRefundAmount),
        totalDiscount: round2(totalDiscount),
        totalTax: round2(totalTax),
        refundCount: cleanRefunds.length,
        totalRefundAmount,
        exchangeCount: cleanExchanges.length,
        totalExchangeDiff,
        estGrossProfit,
        estMarginPercent,
        costCoveragePercent,
        paymentBreakdown: [...payMap.entries()]
            .map(([mode, amount]) => ({ mode, amount }))
            .sort((a, b) => b.amount - a.amount),
        categoryBreakdown: [...catMap.values()]
            .map((c) => ({ category: c.category, qty: c.qty, revenue: c.rev, uniqueProducts: c.items.size }))
            .sort((a, b) => b.revenue - a.revenue),
        sizeBreakdown: [...sizeMap.values()].sort((a, b) => b.qty - a.qty),
        staffBreakdown: [...staffMap.values()].sort((a, b) => b.revenue - a.revenue),
        topMap,
    };
}

export async function handleSalesAndSocialSummary(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const includeHistorical = Boolean(args.include_historical);
    const categoryFilter = String(args.category || '').trim().toLowerCase();
    const comparePrevious = args.compare_previous !== false;
    const topLimit = Math.max(1, Math.min(100, Number(args.top_limit || 20)));

    const range = resolveIstDateRange({
        days: args.days,
        start_date: args.start_date,
        end_date: args.end_date,
        compare_previous: comparePrevious,
        defaultDays: 30,
        maxDays: 366,
    });

    const [current, previous, socialAll] = await Promise.all([
        aggregateSalesPeriod(prisma, range.start, range.endExclusive, { includeHistorical, categoryFilter, canCost }),
        range.prevStart && range.prevEndExclusive
            ? aggregateSalesPeriod(prisma, range.prevStart, range.prevEndExclusive, {
                  includeHistorical,
                  categoryFilter,
                  canCost,
              })
            : Promise.resolve(null),
        prisma.socialQueueItem
            .findMany({
                orderBy: { createdAt: 'desc' },
                take: 40,
                select: {
                    category: true,
                    fabric: true,
                    postFormat: true,
                    status: true,
                    reachCount: true,
                    likesCount: true,
                    savesCount: true,
                    sharesCount: true,
                    engagementScore: true,
                },
            })
            .catch(() => [] as any[]),
    ]);

    const topSellers = [...current.topMap.values()]
        .sort((a, b) => b.qty - a.qty || b.rev - a.rev)
        .slice(0, topLimit)
        .map((t) => ({
            name: t.name,
            category: t.category,
            qty: t.qty,
            rev: t.rev,
            sizes: [...t.sizes],
            ...(canCost ? { estProfit: t.profitEstimate } : {}),
        }));

    const publishedPosts = (socialAll as any[]).filter((p) => p.status === 'PUBLISHED');
    const socialCounts = (socialAll as any[]).reduce<Record<string, number>>((acc, p) => {
        const st = String(p.status || 'UNKNOWN');
        acc[st] = (acc[st] || 0) + 1;
        return acc;
    }, {});

    const revChange = previous ? pctDelta(current.totalRevenue, previous.totalRevenue) : null;
    const billChange = previous ? pctDelta(current.bills, previous.bills) : null;

    const lines = [
        `Sales Summary — ${range.label}${categoryFilter ? ` (Category filter: "${args.category}")` : ''}${includeHistorical ? ' [Includes Historical Imports]' : ''}:`,
        `- Gross Sales: ${fmtRs(current.totalRevenue)} across ${current.bills} bills (${current.totalUnits} pcs sold, Avg bill ${fmtRs(
            current.bills ? current.totalRevenue / current.bills : 0
        )})`,
        `- Net After Refunds/Exchanges: ${fmtRs(current.netAfterRefundsAndExchanges)} (Refunds: ${current.refundCount} = -${fmtRs(
            current.totalRefundAmount
        )}; Exchanges: ${current.exchangeCount} = ${current.totalExchangeDiff >= 0 ? '+' : ''}${fmtRs(current.totalExchangeDiff)})`,
        `- Discounts Given: ${fmtRs(current.totalDiscount)} | GST Collected: ${fmtRs(current.totalTax)}`,
        canCost
            ? current.estGrossProfit !== null
                ? `- Est. Gross Profit (Cloud Variant Cost Estimate, GST-excl): ${fmtRs(current.estGrossProfit)} (${current.estMarginPercent}% margin across ${current.costCoveragePercent}% cost-tracked units)`
                : `- Est. Gross Profit: Unavailable (variants sold had costPrice = 0)`
            : '',
        previous
            ? `- vs Previous Period (${range.prevStartDay} to ${range.prevEndDay}): Revenue ${fmtRs(previous.totalRevenue)} (${
                  revChange !== null ? `${revChange >= 0 ? '+' : ''}${revChange}%` : 'N/A'
              }) across ${previous.bills} bills (${billChange !== null ? `${billChange >= 0 ? '+' : ''}${billChange}%` : 'N/A'})`
            : '',
        ``,
        `Payment Mode Mix:`,
        ...(current.paymentBreakdown.length
            ? current.paymentBreakdown.map((p) => `- ${p.mode}: ${fmtRs(p.amount)}`)
            : ['- No payment splits recorded (or filtered by category)']),
        ``,
        `Category Breakdown:`,
        ...(current.categoryBreakdown.length
            ? current.categoryBreakdown.slice(0, 15).map((c) => `- ${c.category}: ${c.qty} pcs · ${fmtRs(c.revenue)} (${c.uniqueProducts} distinct items)`)
            : ['- None']),
        ``,
        `Top Sizes Sold:`,
        ...(current.sizeBreakdown.length
            ? current.sizeBreakdown.slice(0, 12).map((s) => `- Size ${s.size}: ${s.qty} pcs (${fmtRs(s.rev)})`)
            : ['- None']),
        ``,
        `Staff Breakdown:`,
        ...(current.staffBreakdown.length
            ? current.staffBreakdown.map((st) => `- ${st.staff}: ${st.bills} bills · ${fmtRs(st.revenue)} (Discounts ${fmtRs(st.discount)})`)
            : ['- None']),
        ``,
        `Top ${topSellers.length} Sellers (deduplicated canonical product names):`,
        ...(topSellers.length
            ? topSellers.map(
                  (t) =>
                      `- ${t.name} [${t.category}]: ${t.qty} pcs (${fmtRs(t.rev)}) · sizes [${t.sizes.join(', ')}]${
                          canCost && t.estProfit != null ? ` · est. profit ${fmtRs(t.estProfit)}` : ''
                      }`
              )
            : ['- No matching item sales in this window.']),
        ``,
        `Social Queue Summary (${Object.entries(socialCounts).map(([k, v]) => `${k}: ${v}`).join(', ') || 'empty'}):`,
        ...(publishedPosts.length
            ? publishedPosts.slice(0, 10).map(
                  (p) => `- ${p.fabric} ${p.category} (${p.postFormat}): Reach ${p.reachCount}, Likes ${p.likesCount}, Saves ${p.savesCount}, Shares ${p.sharesCount}`
              )
            : ['- No published Instagram/Facebook posts synced in Social Auto-Post yet.']),
    ].filter((l) => l !== '');

    return {
        text: lines.join('\n'),
        structured: {
            range: { label: range.label, startDay: range.startDay, endDay: range.endDay, prevStartDay: range.prevStartDay, prevEndDay: range.prevEndDay },
            bills: current.bills,
            totalUnits: current.totalUnits,
            totalRevenue: current.totalRevenue,
            netAfterRefundsAndExchanges: current.netAfterRefundsAndExchanges,
            totalDiscount: current.totalDiscount,
            totalTax: current.totalTax,
            refundCount: current.refundCount,
            totalRefundAmount: current.totalRefundAmount,
            exchangeCount: current.exchangeCount,
            totalExchangeDiff: current.totalExchangeDiff,
            ...(canCost
                ? {
                      estGrossProfit: current.estGrossProfit,
                      estMarginPercent: current.estMarginPercent,
                      costCoveragePercent: current.costCoveragePercent,
                  }
                : {}),
            revenueChangePercent: revChange,
            paymentBreakdown: current.paymentBreakdown,
            categoryBreakdown: current.categoryBreakdown,
            sizeBreakdown: current.sizeBreakdown,
            staffBreakdown: current.staffBreakdown,
            topSellers,
            socialCounts,
            socialPosts: publishedPosts.slice(0, 10),
        },
    };
}

export async function handleSearchProductsAndStock(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const search = String(args.search || '').trim().toLowerCase();
    const categoryFilter = String(args.category || '').trim().toLowerCase();
    const sizeFilter = String(args.size || '').trim().toLowerCase();
    const stockStatus = String(args.stock_status || 'ALL').toUpperCase();
    const minPrice = args.min_price != null ? Number(args.min_price) : null;
    const maxPrice = args.max_price != null ? Number(args.max_price) : null;
    const limit = Math.max(1, Math.min(150, Number(args.limit || 40)));
    const offset = Math.max(0, Math.min(2000, Math.round(Number(args.offset || 0))));

    const dbWhere: any = {
        ...(stockStatus === 'INACTIVE' ? {} : { isActive: true, product: { isActive: true } }),
        ...(stockStatus === 'OUT_OF_STOCK' ? { stock: { lte: 0 } } : {}),
        ...(stockStatus === 'IN_STOCK' ? { stock: { gt: 0 } } : {}),
        ...(minPrice !== null && Number.isFinite(minPrice) && maxPrice !== null && Number.isFinite(maxPrice)
            ? { sellingPrice: { gte: minPrice, lte: maxPrice } }
            : minPrice !== null && Number.isFinite(minPrice)
            ? { sellingPrice: { gte: minPrice } }
            : maxPrice !== null && Number.isFinite(maxPrice)
            ? { sellingPrice: { lte: maxPrice } }
            : {}),
        ...(categoryFilter ? { product: { ...(stockStatus === 'INACTIVE' ? {} : { isActive: true }), category: { name: { contains: categoryFilter, mode: 'insensitive' } } } } : {}),
    };

    const since30 = new Date(Date.now() - 30 * 86_400_000);
    const [variants, recentSales, garmentProfiles] = await Promise.all([
        prisma.productVariant.findMany({
            where: dbWhere,
            include: { product: { include: { category: true } } },
            orderBy: [{ stock: 'asc' }, { updatedAt: 'desc' }],
            take: search || sizeFilter ? 500 : Math.min(500, offset + limit * 3),
        }),
        prisma.sale.findMany({
            where: { status: 'COMPLETED', isHistorical: false, ...buildEffectiveSaleDateWhere(since30, new Date(Date.now() + 86_400_000)) },
            include: { items: true },
        }),
        ((prisma as any).productVariantGarmentProfile?.findMany().catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
    ]);

    const profileMap = new Map<string, any>();
    for (const gp of garmentProfiles) {
        if (gp?.variantId) profileMap.set(gp.variantId, gp);
    }

    const sold30 = new Map<string, number>();
    for (const s of recentSales as any[]) {
        if (isDemoRecord(s.billNo)) continue;
        for (const i of s.items || []) {
            sold30.set(i.variantId, (sold30.get(i.variantId) || 0) + Number(i.quantity || 0));
        }
    }

    const supplierMap = new Map<string, string>();

    const filtered = (variants as any[])
        .filter((v) => {
            const pName = v.product?.name || '';
            const cName = v.product?.category?.name || 'Uncategorized';
            if (isDemoRecord(pName) || isDemoRecord(cName)) return false;

            const active = Boolean(v.isActive && v.product?.isActive);
            if (stockStatus === 'INACTIVE') {
                if (active) return false;
            } else {
                if (!active) return false;
                if (stockStatus === 'OUT_OF_STOCK' && v.stock > 0) return false;
                if (stockStatus === 'LOW_STOCK' && v.stock > (v.minStock ?? 5)) return false;
                if (stockStatus === 'IN_STOCK' && v.stock <= 0) return false;
            }

            if (categoryFilter && !cName.toLowerCase().includes(categoryFilter)) return false;
            if (sizeFilter && String(v.size || '').trim().toLowerCase() !== sizeFilter) return false;
            if (minPrice !== null && Number.isFinite(minPrice) && v.sellingPrice < minPrice) return false;
            if (maxPrice !== null && Number.isFinite(maxPrice) && v.sellingPrice > maxPrice) return false;
            if (search) {
                const gp = profileMap.get(v.id);
                const gpText = gp
                    ? `${gp.brand || ''} ${gp.fabric || ''} ${gp.quality || ''} ${gp.pattern || ''} ${gp.sleeve || ''} ${gp.fit || ''} ${gp.collar || ''} ${gp.pocket || ''} ${gp.styleRef || ''} ${gp.formattedDescription || ''}`
                    : '';
                const supName = v.lastSupplierName || supplierMap.get(v.id) || '';
                const hay = `${pName} ${cName} ${v.barcode || ''} ${v.sku || ''} ${v.size || ''} ${v.color || ''} ${supName} ${gpText}`.toLowerCase();
                if (!hay.includes(search)) return false;
            }
            return true;
        });

    const totalStockValueSell = filtered.reduce((s, v) => s + Math.max(0, v.stock) * Number(v.sellingPrice || 0), 0);
    const totalStockValueCost = canCost ? filtered.reduce((s, v) => s + Math.max(0, v.stock) * Number(v.costPrice || 0), 0) : null;
    const totalUnits = filtered.reduce((s, v) => s + Math.max(0, v.stock), 0);

    const rows = filtered.slice(offset, offset + limit).map((v) => {
        const netExGst = v.sellingPrice / (1 + Number(v.product?.taxRate || 5) / 100);
        const marginPct =
            canCost && v.costPrice > 0 && netExGst > 0
                ? Math.round(((netExGst - v.costPrice) / netExGst) * 1000) / 10
                : null;
        const gp = profileMap.get(v.id);
        const lastSupplier = v.lastSupplierName || supplierMap.get(v.id) || null;
        return {
            variantId: v.id,
            productId: v.productId,
            name: v.product?.name || 'Unknown',
            category: v.product?.category?.name || 'Uncategorized',
            size: v.size || null,
            color: v.color || null,
            sku: v.sku,
            barcode: v.barcode,
            hsn: v.product?.hsn || null,
            taxRate: v.product?.taxRate ?? 5,
            mrp: v.mrp,
            sellingPrice: v.sellingPrice,
            ...(canCost
                ? {
                      costPrice: v.costPrice,
                      estMarginPercent: marginPct,
                      lastPurchaseUnitCost: v.lastPurchaseUnitCost ?? null,
                  }
                : {}),
            costConfidence: v.costConfidence || (Number(v.costPrice || 0) > 0 ? 'CATALOGUE' : 'UNKNOWN'),
            isPrepared: Boolean(v.isPrepared || gp?.isPrepared),
            isTracked: Boolean(v.isTracked),
            stock: v.stock,
            minStock: v.minStock,
            sold30d: sold30.get(v.id) || 0,
            lastSupplier,
            lastPurchasedAt: v.lastPurchasedAt ?? null,
            garmentProfile: gp
                ? {
                      brand: gp.brand ?? null,
                      fabric: gp.fabric ?? null,
                      quality: gp.quality ?? null,
                      pattern: gp.pattern ?? null,
                      sleeve: gp.sleeve ?? null,
                      fit: gp.fit ?? null,
                      collar: gp.collar ?? null,
                      pocket: gp.pocket ?? null,
                      styleRef: gp.styleRef ?? null,
                      formattedDescription: gp.formattedDescription ?? null,
                  }
                : null,
            isActive: Boolean(v.isActive && v.product?.isActive),
        };
    });

    const lines = [
        `Matched ${filtered.length} SKUs (${totalUnits} total pcs, Retail Stock Value ${fmtRs(totalStockValueSell)}${
            canCost && totalStockValueCost !== null ? `, Cost Value ${fmtRs(totalStockValueCost)}` : ''
        }). Showing top ${rows.length}:`,
        ...rows.map(
            (r) =>
                `• ${r.name}${r.size ? ` (${r.size})` : ''}${r.color ? ` [${r.color}]` : ''} · ${r.category}${
                    r.isPrepared ? ' · [Prepared]' : ''
                } · id: ${r.variantId} · Barcode: ${r.barcode} · Stock: ${r.stock} (min ${r.minStock}) · 30d Sold: ${r.sold30d} · MRP ${fmtRs(r.mrp)}, Sell ${fmtRs(r.sellingPrice)}${
                    canCost ? `, Cost ${fmtRs(r.costPrice)} [${r.costConfidence}]${r.estMarginPercent != null ? ` (${r.estMarginPercent}% margin)` : ''}` : ''
                }${r.lastSupplier ? ` · Supplier: ${r.lastSupplier}` : ''}${
                    r.garmentProfile?.formattedDescription ? ` · Details: ${r.garmentProfile.formattedDescription}` : ''
                }`
        ),
    ];

    return {
        text: rows.length ? lines.join('\n') : 'No products/variants matched your filter.',
        structured: { totalMatched: filtered.length, totalUnits, totalStockValueSell, ...(canCost ? { totalStockValueCost } : {}), items: rows },
    };
}

export async function handleBillsAndReturns(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    if (actor.role !== 'ADMIN' && !actor.permViewSales && !actor.permViewReports) {
        return {
            text: 'Permission denied: your POS account needs View Sales or View Reports permission to inspect individual bills.',
            structured: {},
            isError: true,
        };
    }

    const billNoQ = String(args.bill_no || '').trim().toLowerCase();
    const customerQ = String(args.customer || '').trim().toLowerCase();
    const staffQ = String(args.staff || '').trim().toLowerCase();
    const payModeQ = String(args.payment_mode || 'ALL').toUpperCase();
    const typeQ = String(args.type || 'ALL').toUpperCase();
    const includeHistorical = Boolean(args.include_historical);
    const limit = Math.max(1, Math.min(100, Number(args.limit || 25)));

    const range = resolveIstDateRange({
        days: args.days,
        start_date: args.start_date,
        end_date: args.end_date,
        defaultDays: billNoQ || customerQ ? 180 : 14,
        maxDays: 366,
    });

    const [sales, refunds, exchanges] = await Promise.all([
        prisma.sale.findMany({
            where: {
                ...(includeHistorical ? {} : { isHistorical: false }),
                ...buildEffectiveSaleDateWhere(range.start, range.endExclusive),
                ...(billNoQ ? { billNo: { contains: billNoQ, mode: 'insensitive' } } : {}),
            },
            include: {
                user: { select: { name: true, username: true } },
                payments: true,
                items: { include: { variant: { include: { product: true } } } },
                refunds: { include: { items: true } },
                exchanges: { include: { items: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 400,
        }),
        prisma.refund
            .findMany({
                where: { refundDate: { gte: range.start, lt: range.endExclusive } },
                include: { invoice: { select: { billNo: true, customerName: true, customerPhone: true } }, items: true, payments: true },
                orderBy: { refundDate: 'desc' },
                take: 150,
            })
            .catch(() => [] as any[]),
        prisma.exchange
            .findMany({
                where: { exchangeDate: { gte: range.start, lt: range.endExclusive } },
                include: { invoice: { select: { billNo: true, customerName: true, customerPhone: true } }, items: true, payments: true },
                orderBy: { exchangeDate: 'desc' },
                take: 150,
            })
            .catch(() => [] as any[]),
    ]);

    const filteredBills = (sales as any[])
        .filter((s) => !isDemoRecord(s.billNo))
        .filter((s) => {
            if (billNoQ && !String(s.billNo || '').toLowerCase().includes(billNoQ)) return false;
            if (staffQ) {
                const st = `${s.user?.name || ''} ${s.user?.username || ''}`.toLowerCase();
                if (!st.includes(staffQ)) return false;
            }
            if (customerQ) {
                const nameMatch = String(s.customerName || '').toLowerCase().includes(customerQ);
                const phoneMatch = phoneMatchesSearch(s.customerPhone, customerQ);
                if (!nameMatch && !phoneMatch) return false;
            }
            const modes: string[] = (s.payments || []).length
                ? s.payments.map((p: any) => String(p.paymentMode || '').toUpperCase())
                : [String(s.paymentMethod || 'CASH').toUpperCase()];
            if (payModeQ !== 'ALL' && !modes.includes(payModeQ)) return false;
            if (typeQ === 'VOIDED' && s.status === 'COMPLETED') return false;
            if (typeQ === 'SALES' && s.status !== 'COMPLETED') return false;
            if (typeQ === 'REFUNDS' && !(s.refunds || []).length) return false;
            if (typeQ === 'EXCHANGES' && !(s.exchanges || []).length) return false;
            if (typeQ === 'HIGH_DISCOUNT') {
                const disc = Number(s.discount || 0);
                const pct = Number(s.discountPercent || 0);
                if (disc < 50 && pct < 10) return false;
            }
            return true;
        })
        .slice(0, limit)
        .map((s) => ({
            billNo: s.billNo,
            dateIst: fmtIstDateTime(s.actualSaleDate || s.createdAt),
            status: s.status,
            staff: s.user?.name || s.user?.username || 'Staff',
            customerName: maskPhonesInText(s.customerName) || 'Walk-in',
            customerPhoneMasked: maskPhone(s.customerPhone),
            paymentModes: (s.payments || []).length
                ? s.payments.map((p: any) => `${p.paymentMode}: ${fmtRs(p.amount)}`).join(', ')
                : `${s.paymentMethod || 'CASH'}: ${fmtRs(s.grandTotal)}`,
            subtotal: s.subtotal,
            discount: s.discount,
            discountPercent: s.discountPercent,
            taxAmount: s.taxAmount,
            grandTotal: s.grandTotal,
            remarks: maskPhonesInText(s.remarks),
            items: (s.items || []).map((i: any) => ({
                name: resolveCanonicalProductName(i.productName, i.variant?.product?.name),
                size: i.variant?.size || null,
                qty: i.quantity,
                total: i.total,
            })),
            refundCount: (s.refunds || []).length,
            exchangeCount: (s.exchanges || []).length,
        }));

    const cleanRefunds = (refunds as any[])
        .filter((r) => !isDemoRecord(r.invoice?.billNo))
        .filter((r) => (!billNoQ ? true : String(r.invoice?.billNo || '').toLowerCase().includes(billNoQ)))
        .filter((r) =>
            !customerQ
                ? true
                : String(r.invoice?.customerName || '').toLowerCase().includes(customerQ) ||
                  phoneMatchesSearch(r.invoice?.customerPhone, customerQ)
        )
        .slice(0, limit)
        .map((r) => ({
            dateIst: fmtIstDateTime(r.refundDate),
            billNo: r.invoice?.billNo || 'Unknown',
            customerName: maskPhonesInText(r.invoice?.customerName) || 'Walk-in',
            customerPhoneMasked: maskPhone(r.invoice?.customerPhone),
            amount: r.totalRefundAmount,
            reason: maskPhonesInText(r.reason),
            returnedQty: (r.items || []).reduce((sum: number, i: any) => sum + Number(i.quantity || 0), 0),
        }));

    const cleanExchanges = (exchanges as any[])
        .filter((e) => !isDemoRecord(e.invoice?.billNo))
        .filter((e) => (!billNoQ ? true : String(e.invoice?.billNo || '').toLowerCase().includes(billNoQ)))
        .filter((e) =>
            !customerQ
                ? true
                : String(e.invoice?.customerName || '').toLowerCase().includes(customerQ) ||
                  phoneMatchesSearch(e.invoice?.customerPhone, customerQ)
        )
        .slice(0, limit)
        .map((e) => ({
            dateIst: fmtIstDateTime(e.exchangeDate),
            billNo: e.invoice?.billNo || 'Unknown',
            customerName: maskPhonesInText(e.invoice?.customerName) || 'Walk-in',
            customerPhoneMasked: maskPhone(e.invoice?.customerPhone),
            differenceAmount: e.differenceAmount,
            notes: maskPhonesInText(e.notes),
            returnedUnits: (e.items || []).reduce((sum: number, i: any) => sum + Number(i.returnedQty || 0), 0),
            newUnits: (e.items || []).reduce((sum: number, i: any) => sum + Number(i.newQty || 0), 0),
        }));

    const lines = [
        `Bills & Returns (${range.label}): ${filteredBills.length} bills, ${cleanRefunds.length} refunds, ${cleanExchanges.length} exchanges`,
        ``,
        ...(typeQ === 'REFUNDS' || typeQ === 'EXCHANGES'
            ? []
            : [
                  `Bills:`,
                  ...(filteredBills.length
                      ? filteredBills.map(
                            (b) =>
                                `• #${b.billNo} (${b.dateIst}) [${b.status}] · Staff: ${b.staff} · ${b.customerName}${
                                    b.customerPhoneMasked ? ` (${b.customerPhoneMasked})` : ''
                                } · Total ${fmtRs(b.grandTotal)} (Disc ${fmtRs(b.discount)}, GST ${fmtRs(b.taxAmount)}) · ${
                                    b.paymentModes
                                } · Items: ${b.items.map((i: any) => `${i.name}${i.size ? `(${i.size})` : ''}×${i.qty}`).join(', ')}${
                                    b.remarks ? ` · Note: ${b.remarks}` : ''
                                }`
                        )
                      : ['- No matching bills.']),
              ]),
        ``,
        `Refunds (${cleanRefunds.length}):`,
        ...(cleanRefunds.length
            ? cleanRefunds.map(
                  (r) =>
                      `- Bill #${r.billNo} (${r.dateIst}) · ${r.customerName}${
                          r.customerPhoneMasked ? ` (${r.customerPhoneMasked})` : ''
                      } · -${fmtRs(r.amount)} (${r.returnedQty} pcs) · Reason: ${r.reason}`
              )
            : ['- None in window.']),
        ``,
        `Exchanges (${cleanExchanges.length}):`,
        ...(cleanExchanges.length
            ? cleanExchanges.map(
                  (e) =>
                      `- Bill #${e.billNo} (${e.dateIst}) · ${e.customerName}${
                          e.customerPhoneMasked ? ` (${e.customerPhoneMasked})` : ''
                      } · Returned ${e.returnedUnits} → New ${e.newUnits} · Diff ${e.differenceAmount >= 0 ? '+' : ''}${fmtRs(e.differenceAmount)}${
                          e.notes ? ` · Note: ${e.notes}` : ''
                      }`
              )
            : ['- None in window.']),
    ].filter((l) => l !== '');

    return {
        text: lines.join('\n'),
        structured: { range: range.label, bills: filteredBills, refunds: cleanRefunds, exchanges: cleanExchanges },
    };
}

export async function handleCustomersAndHistory(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    if (actor.role !== 'ADMIN' && !actor.permViewSales && !actor.permViewReports && !actor.permViewInsights) {
        return { text: 'Permission denied to view customer records.', structured: {}, isError: true };
    }

    const search = String(args.search || '').trim().toLowerCase();
    const sortBy = String(args.sort || 'TOP_SPEND').toUpperCase();
    const minVisits = Math.max(0, Number(args.min_visits || 0));
    const limit = Math.max(1, Math.min(100, Number(args.limit || 30)));

    const [customers, sales, dbCreditNotes] = await Promise.all([
        prisma.customer
            .findMany({
                ...(search && !/^\d{3,4}$/.test(search)
                    ? {
                          where: {
                              OR: [
                                  { name: { contains: search, mode: 'insensitive' } },
                                  { gstin: { contains: search, mode: 'insensitive' } },
                              ],
                          },
                      }
                    : {}),
                orderBy: { createdAt: 'desc' },
                take: 500,
            })
            .catch(() => [] as any[]),
        prisma.sale.findMany({
            where: { status: 'COMPLETED', isHistorical: false },
            include: { items: { include: { variant: { include: { product: { include: { category: true } } } } } } },
            orderBy: { createdAt: 'desc' },
            take: 1500,
        }),
        ((prisma as any).creditNoteSummary
            ?.findMany({ where: { status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 50 })
            .catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
    ]);

    type CustAgg = {
        name: string;
        rawPhone: string | null;
        gstin: string | null;
        visits: number;
        totalSpend: number;
        lastVisitAt: Date | null;
        categories: Map<string, number>;
        recentBills: Array<{ billNo: string; dateIst: string; total: number; items: string[] }>;
    };

    const aggMap = new Map<string, CustAgg>();

    const keyFor = (phone?: string | null, name?: string | null) => {
        const digits = String(phone || '').replace(/\D+/g, '');
        if (digits.length >= 6) return `p:${digits.slice(-10)}`;
        const cleanName = String(name || '').trim();
        if (cleanName && cleanName.toLowerCase() !== 'walk-in customer' && cleanName.toLowerCase() !== 'walk-in') {
            return `n:${cleanName.toLowerCase()}`;
        }
        return null;
    };

    for (const c of customers as any[]) {
        if (isDemoRecord(c.name)) continue;
        const k = keyFor(c.phone, c.name);
        if (!k) continue;
        aggMap.set(k, {
            name: c.name,
            rawPhone: c.phone || null,
            gstin: c.gstin || null,
            visits: 0,
            totalSpend: 0,
            lastVisitAt: null,
            categories: new Map(),
            recentBills: [],
        });
    }

    for (const s of sales as any[]) {
        if (isDemoRecord(s.billNo) || isDemoRecord(s.customerName)) continue;
        const k = keyFor(s.customerPhone, s.customerName);
        if (!k) continue;
        const cur: CustAgg = aggMap.get(k) || {
            name: s.customerName || 'Customer',
            rawPhone: s.customerPhone || null,
            gstin: null,
            visits: 0,
            totalSpend: 0,
            lastVisitAt: null,
            categories: new Map<string, number>(),
            recentBills: [] as CustAgg['recentBills'],
        };
        const dt = new Date(s.actualSaleDate || s.createdAt);
        cur.visits++;
        cur.totalSpend += Number(s.grandTotal || 0);
        if (!cur.lastVisitAt || dt > cur.lastVisitAt) cur.lastVisitAt = dt;
        const itemLabels: string[] = [];
        for (const it of s.items || []) {
            const cat = it.variant?.product?.category?.name || 'Apparel';
            cur.categories.set(cat, (cur.categories.get(cat) || 0) + Number(it.quantity || 1));
            itemLabels.push(`${resolveCanonicalProductName(it.productName, it.variant?.product?.name)}×${it.quantity}`);
        }
        if (cur.recentBills.length < 5) {
            cur.recentBills.push({ billNo: s.billNo, dateIst: istDay(dt), total: s.grandTotal, items: itemLabels });
        }
        aggMap.set(k, cur);
    }

    const creditNotes = dbCreditNotes.map((c: any) => ({
        code: c.code,
        customerName: c.customerName ? maskPhonesInText(c.customerName) : null,
        customerPhoneMasked: maskPhone(c.customerPhoneMasked),
        remainingPaise: c.remainingPaise,
    }));

    const all = [...aggMap.values()];
    const repeatCount = all.filter((c) => c.visits >= 2).length;
    const filtered = all
        .filter((c) => c.visits >= minVisits)
        .filter((c) => {
            if (!search) return true;
            return (
                c.name.toLowerCase().includes(search) ||
                String(c.gstin || '').toLowerCase().includes(search) ||
                phoneMatchesSearch(c.rawPhone, search)
            );
        })
        .sort((a, b) => {
            if (sortBy === 'MOST_VISITS') return b.visits - a.visits || b.totalSpend - a.totalSpend;
            if (sortBy === 'RECENT') return (b.lastVisitAt?.getTime() || 0) - (a.lastVisitAt?.getTime() || 0);
            return b.totalSpend - a.totalSpend || b.visits - a.visits;
        })
        .slice(0, limit)
        .map((c) => ({
            name: maskPhonesInText(c.name) || 'Customer',
            phoneMasked: maskPhone(c.rawPhone),
            gstin: c.gstin,
            visits: c.visits,
            totalSpend: c.totalSpend,
            avgBill: c.visits > 0 ? Math.round(c.totalSpend / c.visits) : 0,
            lastVisit: c.lastVisitAt ? istDay(c.lastVisitAt) : null,
            topCategories: [...c.categories.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([cat]) => cat),
            recentBills: c.recentBills,
        }));

    const lines = [
        `Customer Summary (all phone numbers masked to last 4 digits): ${all.length} tracked customers, ${repeatCount} repeat buyers (>=2 visits). Showing ${filtered.length}:`,
        ...filtered.map(
            (c) =>
                `• ${c.name}${c.phoneMasked ? ` (${c.phoneMasked})` : ''}${c.gstin ? ` [GSTIN: ${c.gstin}]` : ''} · ${c.visits} visits · Total ${fmtRs(
                    c.totalSpend
                )} (Avg ${fmtRs(c.avgBill)}) · Last: ${c.lastVisit || 'N/A'}${c.topCategories.length ? ` · Likes: ${c.topCategories.join(', ')}` : ''}${
                    c.recentBills.length ? ` · Latest #${c.recentBills[0].billNo} (${c.recentBills[0].items.slice(0, 3).join(', ')})` : ''
                }`
        ),
        creditNotes.length ? `\nActive Store Credit Notes (${creditNotes.length}): ${creditNotes.slice(0, 8).map((cn: any) => `${cn.code} (${cn.customerName || 'Customer'}${cn.customerPhoneMasked ? ` ${cn.customerPhoneMasked}` : ''}): ${fmtRsFromPaise(cn.remainingPaise)} left`).join('; ')}` : '',
    ].filter(Boolean);

    return {
        text: filtered.length ? lines.join('\n') : 'No matching customers found.',
        structured: { totalCustomers: all.length, repeatBuyers: repeatCount, customers: filtered },
    };
}

export async function handleCashDrawerAndExpenses(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    if (actor.role !== 'ADMIN' && !actor.permManageCashDrawer && !actor.permViewReports && !actor.permViewInsights) {
        return { text: 'Permission denied to view cash drawer & expense entries.', structured: {}, isError: true };
    }

    const statusFilter = String(args.status || 'ALL').toUpperCase();
    const txCatFilter = String(args.tx_category || 'ALL').toUpperCase();
    const range = resolveIstDateRange({
        days: args.days,
        start_date: args.date || args.start_date,
        end_date: args.date || args.end_date,
        defaultDays: 14,
        maxDays: 120,
    });

    const [registers, overview, dbExpenses] = await Promise.all([
        prisma.cashRegister
            .findMany({
                where: {
                    ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
                    ...(args.date || args.start_date || args.end_date
                        ? { date: { gte: range.startDay, lte: range.endDay } }
                        : { OR: [{ status: 'OPEN' }, { date: { gte: range.startDay, lte: range.endDay } }] }),
                },
                include: { transactions: { orderBy: { createdAt: 'desc' } } },
                orderBy: [{ date: 'desc' }, { openedAt: 'desc' }],
                take: 45,
            })
            .catch(() => [] as any[]),
        getCloudManagerOverview(prisma, actor).catch(() => null),
        ((prisma as any).shopExpenseSummary
            ?.findMany({
                where: {
                    status: 'ACTIVE',
                    expenseDate: { gte: range.startDay, lte: range.endDay },
                },
                orderBy: { expenseDate: 'desc' },
                take: 100,
            })
            .catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
    ]);

    const mappedRegs = (registers as any[]).map((r) => {
        const txs = (r.transactions || [])
            .filter((t: any) => (txCatFilter === 'ALL' ? true : String(t.category).toUpperCase() === txCatFilter))
            .map((t: any) => ({
                type: t.type,
                category: t.category,
                amount: t.amount,
                note: maskPhonesInText(t.note),
                timeIst: fmtIstDateTime(t.createdAt),
            }));
        return {
            date: r.date,
            status: r.status,
            openingFloat: r.openingFloat,
            closingExpected: r.closingExpected,
            closingActual: r.closingActual,
            difference: r.difference,
            notes: maskPhonesInText(r.notes),
            transactions: txs,
        };
    });

    let syncedExp = overview?.report?.operationsSummary?.expensesSummary;
    if (dbExpenses.length > 0) {
        const catMap = new Map<string, { category: string; count: number; totalPaise: number }>();
        let totalReviewedPaise = 0;
        for (const e of dbExpenses) {
            const cat = String(e.category || 'OTHER');
            const amt = Number(e.amountPaise || 0);
            totalReviewedPaise += amt;
            const prev = catMap.get(cat) || { category: cat, count: 0, totalPaise: 0 };
            prev.count += 1;
            prev.totalPaise += amt;
            catMap.set(cat, prev);
        }
        syncedExp = {
            totalReviewedPaise,
            byCategory: [...catMap.values()].sort((a, b) => b.totalPaise - a.totalPaise),
            recentExpenses: dbExpenses.slice(0, 20).map((e) => ({
                id: e.id,
                date: e.expenseDate,
                category: e.category,
                amountPaise: e.amountPaise,
                note: e.note,
                paymentSource: e.paymentSource,
            })),
        };
    }
    const lines = [
        `Cash Registers (${range.label}, ${mappedRegs.length} registers shown):`,
        ...(mappedRegs.length
            ? mappedRegs.map((r) => {
                  const head = `• ${r.date} [${r.status}] · Float ${fmtRs(r.openingFloat)}${
                      r.closingExpected != null ? ` · Expected ${fmtRs(r.closingExpected)}` : ''
                  }${r.closingActual != null ? ` · Actual ${fmtRs(r.closingActual)}` : ''}${
                      r.difference != null ? ` · Diff ${r.difference >= 0 ? '+' : ''}${fmtRs(r.difference)}` : ''
                  }${r.notes ? ` · Note: ${r.notes}` : ''}`;
                  const txLines = r.transactions
                      .slice(0, 8)
                      .map((t: any) => `    - [${t.type}/${t.category}] ${fmtRs(t.amount)}: ${t.note} (${t.timeIst})`);
                  return [head, ...txLines].join('\n');
              })
            : ['- No cash register records synced in this date range.']),
        syncedExp && (syncedExp.byCategory?.length || syncedExp.recentExpenses?.length)
            ? `\nShop PC Categorized Expenses (Active Total ${fmtRsFromPaise(syncedExp.totalReviewedPaise)}):\n` +
              (syncedExp.byCategory || []).map((c: any) => `- ${c.category}: ${c.count} entries (${fmtRsFromPaise(c.totalPaise)})`).join('\n') +
              '\n' +
              (syncedExp.recentExpenses || []).slice(0, 10).map((e: any) => `  • ${e.date} [${e.category}/${e.paymentSource}] ${fmtRsFromPaise(e.amountPaise)}: ${maskPhonesInText(e.note)}`).join('\n')
            : '',
    ].filter(Boolean);

    return {
        text: lines.join('\n'),
        structured: { range: range.label, registers: mappedRegs, expensesSummary: syncedExp || null },
    };
}

export async function handleInventoryMovementsAndActivity(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const view = String(args.view || 'ALL').toUpperCase();
    const search = String(args.search || '').trim().toLowerCase();
    const movType = String(args.movement_type || 'ALL').toUpperCase();
    const limit = Math.max(1, Math.min(120, Number(args.limit || 40)));

    const range = resolveIstDateRange({
        days: args.days,
        start_date: args.start_date,
        end_date: args.end_date,
        defaultDays: 14,
        maxDays: 90,
    });

    const canMovements = actor.role === 'ADMIN' || actor.permManageInventory || actor.permViewReports || actor.permViewInsights;
    const canAudit = actor.role === 'ADMIN' || actor.permViewReports || actor.permViewInsights;

    const [movements, audits, notifications] = await Promise.all([
        canMovements && (view === 'ALL' || view === 'MOVEMENTS')
            ? prisma.inventoryMovement
                  .findMany({
                      where: {
                          createdAt: { gte: range.start, lt: range.endExclusive },
                          ...(movType !== 'ALL' ? { type: movType } : {}),
                      },
                      include: { variant: { include: { product: true } } },
                      orderBy: { createdAt: 'desc' },
                      take: limit * 2,
                  })
                  .catch(() => [] as any[])
            : Promise.resolve([]),
        canAudit && (view === 'ALL' || view === 'AUDIT')
            ? prisma.auditLog
                  .findMany({
                      where: { createdAt: { gte: range.start, lt: range.endExclusive } },
                      include: { user: { select: { name: true, username: true } } },
                      orderBy: { createdAt: 'desc' },
                      take: limit * 2,
                  })
                  .catch(() => [] as any[])
            : Promise.resolve([]),
        view === 'ALL' || view === 'ALERTS'
            ? prisma.notification
                  .findMany({
                      where: { shopId: getShopId(), createdAt: { gte: range.start, lt: range.endExclusive } },
                      orderBy: { createdAt: 'desc' },
                      take: 30,
                  })
                  .catch(() => [] as any[])
            : Promise.resolve([]),
    ]);

    const mappedMovs = (movements as any[])
        .filter((m) => !isDemoRecord(m.variant?.product?.name))
        .filter((m) =>
            !search
                ? true
                : `${m.variant?.product?.name || ''} ${m.variant?.barcode || ''} ${m.reason || ''} ${m.reference || ''} ${m.createdBy || ''}`
                      .toLowerCase()
                      .includes(search)
        )
        .slice(0, limit)
        .map((m) => ({
            timeIst: fmtIstDateTime(m.createdAt),
            type: m.type,
            productName: m.variant?.product?.name || 'Item',
            size: m.variant?.size || null,
            barcode: m.variant?.barcode || null,
            quantity: m.quantity,
            reason: maskPhonesInText(m.reason),
            reference: m.reference || null,
        }));

    const mappedAudits = (audits as any[])
        .filter((a) => !isDemoRecord(a.details))
        .filter((a) =>
            !search
                ? true
                : `${a.action} ${a.details} ${a.user?.name || ''} ${a.user?.username || ''}`.toLowerCase().includes(search)
        )
        .slice(0, limit)
        .map((a) => ({
            timeIst: fmtIstDateTime(a.createdAt),
            action: a.action,
            actor: a.user?.name || a.user?.username || 'System',
            details: maskPhonesInText(a.details),
        }));

    const mappedAlerts = (notifications as any[])
        .map((n) => ({
            timeIst: fmtIstDateTime(n.createdAt),
            type: n.type,
            title: maskPhonesInText(n.title),
            message: maskPhonesInText(n.message),
            read: Boolean(n.read),
        }))
        .filter((n) => (!search ? true : `${n.title} ${n.message}`.toLowerCase().includes(search)))
        .slice(0, limit);

    const sections: string[] = [];
    if (view === 'ALL' || view === 'MOVEMENTS') {
        sections.push(
            `Inventory Movements (${mappedMovs.length}):\n` +
                (mappedMovs.length
                    ? mappedMovs
                          .map(
                              (m) =>
                                  `- [${m.type}] ${m.productName}${m.size ? ` (${m.size})` : ''} qty ${m.quantity} (${m.timeIst})${
                                      m.reason ? ` · ${m.reason}` : ''
                                  }${m.reference ? ` · Ref: ${m.reference}` : ''}`
                          )
                          .join('\n')
                    : '- None matching in this window.')
        );
    }
    if (view === 'ALL' || view === 'AUDIT') {
        sections.push(
            `Audit & Activity Log (${mappedAudits.length}):\n` +
                (mappedAudits.length
                    ? mappedAudits.map((a) => `- [${a.action}] ${a.actor}: ${a.details} (${a.timeIst})`).join('\n')
                    : '- None matching in this window.')
        );
    }
    if (view === 'ALL' || view === 'ALERTS') {
        sections.push(
            `Notifications & Alerts (${mappedAlerts.length}):\n` +
                (mappedAlerts.length
                    ? mappedAlerts.map((n) => `- [${n.type}${n.read ? '' : '/UNREAD'}] ${n.title}: ${n.message} (${n.timeIst})`).join('\n')
                    : '- None in this window.')
        );
    }

    return {
        text: sections.join('\n\n'),
        structured: { range: range.label, movements: mappedMovs, auditLogs: mappedAudits, notifications: mappedAlerts },
    };
}

export async function handleSuppliersPurchasesAndCredits(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const search = String(args.search || '').trim().toLowerCase();
    const maskPhoneValue = (raw?: string | null) => maskPhone(raw);

    const [overview, dbSuppliers, dbPurchases, dbCreditNotes] = await Promise.all([
        getCloudManagerOverview(prisma, actor).catch(() => null),
        ((prisma as any).supplier?.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }).catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
        ((prisma as any).purchaseInvoiceSummary
            ?.findMany({ where: { status: 'ACTIVE' }, include: { lines: true }, orderBy: { invoiceDate: 'desc' }, take: 60 })
            .catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
        ((prisma as any).creditNoteSummary
            ?.findMany({ where: { status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 60 })
            .catch(() => []) ?? Promise.resolve([])) as Promise<any[]>,
    ]);

    const report = overview?.report;
    const ops = report?.operationsSummary;
    const hasNormalizedOps = dbSuppliers.length > 0 || dbPurchases.length > 0 || dbCreditNotes.length > 0;

    const restockSuppliers = new Map<string, { supplier: string; items: number }>();
    for (const r of report?.restockPlan || []) {
        if (!r.lastSupplier) continue;
        const e = restockSuppliers.get(r.lastSupplier) || { supplier: r.lastSupplier, items: 0 };
        e.items++;
        restockSuppliers.set(r.lastSupplier, e);
    }

    if (!ops && !hasNormalizedOps) {
        const list = [...restockSuppliers.values()].filter((s) => (!search ? true : s.supplier.toLowerCase().includes(search)));
        const lines = [
            `Suppliers, Purchases & Credit Notes (Basis: ${report?.sourceBasis || 'CLOUD'}, synced ${fmtIstDateTime(overview?.syncedAt || null)}):`,
            canCost && report?.kpis?.unpaidSupplierDuePaise != null
                ? `- Total Unpaid Supplier Dues: ${fmtRsFromPaise(report.kpis.unpaidSupplierDuePaise)}`
                : '',
            list.length
                ? `Suppliers seen on restock items:\n` + list.map((s) => `- ${s.supplier}: ${s.items} restock SKU(s)`).join('\n')
                : '- Detailed Purchase Invoices & Credit Notes are not in this Shop PC snapshot yet.',
            `Tip: Run Sync Phone on the updated Shop PC Desktop POS build to sync full line-by-line supplier dues, purchase bills, categorized shop expenses, and active customer credit notes.`,
        ].filter(Boolean);
        return { text: lines.join('\n'), structured: { syncedFromUpdatedBuild: false, suppliers: list } };
    }

    let rawSuppliers: any[] = ops?.suppliers || [];
    if (dbPurchases.length > 0 || dbSuppliers.length > 0) {
        const supMetaByKey = new Map<string, any>();
        for (const s of dbSuppliers) {
            supMetaByKey.set(String(s.supplierKey || s.name || '').trim().toLowerCase(), s);
        }
        const agg = new Map<string, any>();
        for (const s of dbSuppliers) {
            const key = String(s.supplierKey || s.name || '').trim().toLowerCase();
            if (!key) continue;
            agg.set(key, {
                supplier: s.name,
                invoiceCount: 0,
                lastInvoiceDate: null as string | null,
                totalPurchasedPaise: canCost ? 0 : null,
                paidPaise: canCost ? 0 : null,
                duePaise: canCost ? 0 : null,
                phoneMasked: maskPhoneValue(s.phone),
                gstin: s.gstin || null,
                paymentTerms: s.paymentTerms || null,
                leadTimeDays: s.leadTimeDays ?? null,
                moq: s.moq ?? null,
            });
        }
        if (dbPurchases.length > 0) {
            for (const p of dbPurchases) {
                const name = String(p.supplierName || '').trim();
                const key = name.toLowerCase();
                if (!key) continue;
                const meta = supMetaByKey.get(key);
                const prev = agg.get(key) || {
                    supplier: name,
                    invoiceCount: 0,
                    lastInvoiceDate: null as string | null,
                    totalPurchasedPaise: canCost ? 0 : null,
                    paidPaise: canCost ? 0 : null,
                    duePaise: canCost ? 0 : null,
                    phoneMasked: meta ? maskPhoneValue(meta.phone) : null,
                    gstin: meta?.gstin || null,
                    paymentTerms: meta?.paymentTerms || null,
                    leadTimeDays: meta?.leadTimeDays ?? null,
                    moq: meta?.moq ?? null,
                };
                prev.invoiceCount += 1;
                if (!prev.lastInvoiceDate || String(p.invoiceDate) > prev.lastInvoiceDate) {
                    prev.lastInvoiceDate = p.invoiceDate;
                }
                if (canCost) {
                    prev.totalPurchasedPaise = Number(prev.totalPurchasedPaise || 0) + Number(p.totalPaise || 0);
                    prev.paidPaise = Number(prev.paidPaise || 0) + Number(p.paidPaise || 0);
                    prev.duePaise = Number(prev.duePaise || 0) + Number(p.duePaise || 0);
                }
                agg.set(key, prev);
            }
            rawSuppliers = [...agg.values()];
        } else if (rawSuppliers.length > 0) {
            rawSuppliers = rawSuppliers.map((s: any) => {
                const meta = supMetaByKey.get(String(s.supplier || '').trim().toLowerCase());
                return meta
                    ? {
                          ...s,
                          phoneMasked: s.phoneMasked ?? maskPhoneValue(meta.phone),
                          gstin: s.gstin ?? meta.gstin ?? null,
                          paymentTerms: s.paymentTerms ?? meta.paymentTerms ?? null,
                          leadTimeDays: s.leadTimeDays ?? meta.leadTimeDays ?? null,
                          moq: s.moq ?? meta.moq ?? null,
                      }
                    : s;
            });
        } else {
            rawSuppliers = [...agg.values()];
        }
    }

    const rawPurchases =
        dbPurchases.length > 0
            ? dbPurchases.map((p: any) => ({
                  id: p.id,
                  supplier: p.supplierName,
                  invoiceNumber: p.invoiceNumber,
                  invoiceDate: p.invoiceDate,
                  batchName: p.batchName,
                  totalPaise: canCost ? p.totalPaise : null,
                  paidPaise: canCost ? p.paidPaise : null,
                  duePaise: canCost ? p.duePaise : null,
                  lineCount: p.lineCount,
                  totalUnits: p.totalUnits,
                  lines: (p.lines || []).slice(0, 25).map((l: any) => ({
                      variantId: l.variantId,
                      productName: l.productName,
                      barcode: l.barcode,
                      size: l.size,
                      quantity: l.quantity,
                      ...(canCost
                          ? {
                                unitCostPaise: l.unitCostPaise,
                                landedUnitCostPaise: l.landedUnitCostPaise,
                                landedTotalPaise: l.landedTotalPaise,
                            }
                          : {}),
                      sellingPricePaise: l.sellingPricePaise,
                      mrpPaise: l.mrpPaise,
                  })),
              }))
            : ops?.recentPurchases || [];

    const rawCreditNotes =
        dbCreditNotes.length > 0
            ? dbCreditNotes.map((c: any) => ({
                  code: c.code,
                  customerName: c.customerName,
                  customerPhoneMasked: c.customerPhoneMasked ? maskPhonesInText(c.customerPhoneMasked) : null,
                  originalBillNo: c.originalBillNo,
                  amountPaise: c.amountPaise,
                  remainingPaise: c.remainingPaise,
                  reason: c.reason,
                  createdAt: c.createdAt,
              }))
            : ops?.activeCreditNotes || [];

    const suppliers = rawSuppliers.filter((s: any) => (!search ? true : String(s.supplier).toLowerCase().includes(search)));
    const purchases = rawPurchases.filter((p: any) =>
        !search ? true : `${p.supplier} ${p.invoiceNumber} ${p.batchName || ''}`.toLowerCase().includes(search)
    );
    const creditNotes = rawCreditNotes.filter((c: any) =>
        !search ? true : `${c.code} ${c.customerName || ''} ${c.customerPhoneMasked || ''} ${c.originalBillNo || ''}`.toLowerCase().includes(search)
    );
    const totalUnpaidDuePaise = canCost
        ? dbPurchases.length > 0
            ? dbPurchases.reduce((sum: number, p: any) => sum + Number(p.duePaise || 0), 0)
            : report?.kpis?.unpaidSupplierDuePaise ?? null
        : null;

    const lines = [
        `Suppliers, Purchases & Credit Notes (Shop PC Sync: ${fmtIstDateTime(overview?.syncedAt || null)}):`,
        canCost && totalUnpaidDuePaise != null
            ? `- Total Unpaid Supplier Dues: ${fmtRsFromPaise(totalUnpaidDuePaise)}`
            : !canCost
            ? '- Supplier invoice rupee totals & dues are hidden (requires View Cost Price permission).'
            : '',
        ``,
        `Suppliers (${suppliers.length}):`,
        ...(suppliers.length
            ? suppliers.map(
                  (s: any) =>
                      `- ${s.supplier}: ${s.invoiceCount} bills (Last ${s.lastInvoiceDate || 'N/A'})${
                          s.paymentTerms ? ` · Terms: ${s.paymentTerms}` : ''
                      }${s.leadTimeDays != null ? ` · Lead ${s.leadTimeDays}d` : ''}${s.moq != null ? ` · MOQ ${s.moq}` : ''}${
                          canCost ? ` · Purchased ${fmtRsFromPaise(s.totalPurchasedPaise)}, Paid ${fmtRsFromPaise(s.paidPaise)}, Due ${fmtRsFromPaise(s.duePaise)}` : ''
                      }`
              )
            : ['- None matched.']),
        ``,
        `Recent Purchase Invoices (${purchases.length}):`,
        ...(purchases.length
            ? purchases.slice(0, 15).map(
                  (p: any) =>
                      `- ${p.invoiceDate} · ${p.supplier} (#${p.invoiceNumber}${p.batchName ? `, ${p.batchName}` : ''}) · ${p.totalUnits} pcs (${p.lineCount} lines)${
                          canCost ? ` · Total ${fmtRsFromPaise(p.totalPaise)}, Due ${fmtRsFromPaise(p.duePaise)}` : ''
                      }`
              )
            : ['- None matched.']),
        ``,
        `Active Store Credit Notes (${creditNotes.length}, phones masked to last 4 digits):`,
        ...(creditNotes.length
            ? creditNotes.map(
                  (c: any) =>
                      `- ${c.code}: ${c.customerName || 'Customer'}${c.customerPhoneMasked ? ` (${c.customerPhoneMasked})` : ''} · Remaining ${fmtRsFromPaise(
                          c.remainingPaise
                      )} of ${fmtRsFromPaise(c.amountPaise)}${c.originalBillNo ? ` (Bill #${c.originalBillNo})` : ''}${c.reason ? ` · ${c.reason}` : ''}`
              )
            : ['- None active.']),
    ].filter((l) => l !== '');

    return {
        text: lines.join('\n'),
        structured: {
            syncedFromUpdatedBuild: true,
            syncedAt: overview?.syncedAt || null,
            suppliers,
            recentPurchases: purchases,
            expensesSummary: ops?.expensesSummary || null,
            activeCreditNotes: creditNotes,
        },
    };
}

export async function handleWhatsAppAndSocialActivity(
    prisma: PrismaClient,
    _actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const limit = Math.max(1, Math.min(80, Number(args.limit || 25)));
    const search = String(args.search || '').trim().toLowerCase();

    const [waMessages, waDispatches, socialItems, igReplies, strategies] = await Promise.all([
        prisma.whatsAppMessage
            .findMany({
                orderBy: { createdAt: 'desc' },
                take: limit * 2,
                select: { customerPhone: true, customerName: true, direction: true, type: true, body: true, isAutoReply: true, status: true, createdAt: true },
            })
            .catch(() => [] as any[]),
        prisma.whatsAppDispatchStatus
            .findMany({ orderBy: { updatedAt: 'desc' }, take: 200 })
            .catch(() => [] as any[]),
        prisma.socialQueueItem
            .findMany({
                orderBy: { scheduledFor: 'desc' },
                take: 40,
                select: { id: true, category: true, fabric: true, sizes: true, caption: true, postFormat: true, scheduledFor: true, status: true, reachCount: true, likesCount: true, savesCount: true, sharesCount: true, error: true, publishedAt: true },
            })
            .catch(() => [] as any[]),
        prisma.socialCommentReply
            .findMany({ orderBy: { createdAt: 'desc' }, take: 30 })
            .catch(() => [] as any[]),
        prisma.socialStrategySnapshot
            .findMany({ orderBy: { createdAt: 'desc' }, take: 2 })
            .catch(() => [] as any[]),
    ]);

    const mappedWa = (waMessages as any[])
        .filter((m) =>
            !search
                ? true
                : `${m.customerName || ''} ${m.body || ''}`.toLowerCase().includes(search) || phoneMatchesSearch(m.customerPhone, search)
        )
        .slice(0, limit)
        .map((m) => ({
            timeIst: fmtIstDateTime(m.createdAt),
            direction: m.direction,
            customerName: m.customerName ? maskPhonesInText(m.customerName) : 'Contact',
            phoneMasked: maskPhone(m.customerPhone),
            type: m.type,
            status: m.status,
            isAutoReply: Boolean(m.isAutoReply),
            body: maskPhonesInText(String(m.body || '').slice(0, 220)),
        }));

    const campaignCounts = new Map<string, { campaign: string; total: number; deliveredOrRead: number; failed: number }>();
    for (const d of waDispatches as any[]) {
        const key = d.campaignName || d.templateName || 'Direct Template';
        const cur = campaignCounts.get(key) || { campaign: key, total: 0, deliveredOrRead: 0, failed: 0 };
        cur.total++;
        if (d.status === 'DELIVERED' || d.status === 'READ') cur.deliveredOrRead++;
        if (d.status === 'FAILED') cur.failed++;
        campaignCounts.set(key, cur);
    }

    const mappedSocial = (socialItems as any[]).slice(0, limit).map((p) => ({
        category: p.category,
        fabric: p.fabric,
        sizes: p.sizes,
        format: p.postFormat,
        status: p.status,
        scheduledIst: fmtIstDateTime(p.scheduledFor),
        reach: p.reachCount,
        likes: p.likesCount,
        saves: p.savesCount,
        shares: p.sharesCount,
        captionPreview: maskPhonesInText(String(p.caption || '').slice(0, 140)),
        error: p.error || null,
    }));

    const mappedIg = (igReplies as any[]).slice(0, 20).map((c) => ({
        timeIst: fmtIstDateTime(c.createdAt),
        category: c.category,
        status: c.status,
        commentText: maskPhonesInText(String(c.commentText || '').slice(0, 160)),
    }));

    const lines = [
        `WhatsApp & Social Activity (phones masked to last 4 digits):`,
        ``,
        `WhatsApp Campaigns Summary (${campaignCounts.size}):`,
        ...(campaignCounts.size
            ? [...campaignCounts.values()].map((c) => `- ${c.campaign}: ${c.total} sent (${c.deliveredOrRead} delivered/read, ${c.failed} failed)`)
            : ['- No WhatsApp campaign dispatch records found.']),
        ``,
        `Recent WhatsApp Messages (${mappedWa.length}):`,
        ...(mappedWa.length
            ? mappedWa.map(
                  (m) => `- [${m.direction}] ${m.customerName} (${m.phoneMasked || 'unknown'}) · ${m.timeIst}: "${m.body}"`
              )
            : ['- None matching.']),
        ``,
        `Social Queue Items (${mappedSocial.length}):`,
        ...(mappedSocial.length
            ? mappedSocial.map(
                  (p) =>
                      `- [${p.status}] ${p.fabric} ${p.category} (${p.format}, sizes ${p.sizes || 'N/A'}) · ${p.scheduledIst} · Reach ${p.reach}, Saves ${p.saves}${
                          p.error ? ` · Error: ${p.error}` : ''
                      }`
              )
            : ['- Social Auto-Post queue is empty.']),
        ``,
        `Recent IG Comments (${mappedIg.length}):`,
        ...(mappedIg.length
            ? mappedIg.map((c) => `- [${c.category}/${c.status}] "${c.commentText}" (${c.timeIst})`)
            : ['- None synced yet.']),
        strategies[0]?.summaryText
            ? `\nLatest AI Social Strategy (${fmtIstDateTime(strategies[0].createdAt)}): ${maskPhonesInText(strategies[0].summaryText)}`
            : '',
    ].filter(Boolean);

    return {
        text: lines.join('\n'),
        structured: {
            whatsappCampaigns: [...campaignCounts.values()],
            whatsappMessages: mappedWa,
            socialPosts: mappedSocial,
            igComments: mappedIg,
        },
    };
}

export async function handleSyncAndPendingChanges(
    prisma: PrismaClient,
    _actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const shopId = getShopId();
    const limit = Math.max(1, Math.min(60, Number(args.limit || 25)));
    const statusFilter = String(args.status || 'ALL').toUpperCase();

    const [snap, directives, counts] = await Promise.all([
        prisma.storeManagerSnapshot.findUnique({ where: { shopId } }).catch(() => null),
        prisma.managerDirective
            .findMany({
                where: { shopId, ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}) },
                orderBy: { createdAt: 'desc' },
                take: limit,
            })
            .catch(() => [] as any[]),
        Promise.all([
            prisma.productVariant.count({ where: { isActive: true } }).catch(() => 0),
            prisma.sale.count({ where: { status: 'COMPLETED', isHistorical: false } }).catch(() => 0),
            prisma.customer.count().catch(() => 0),
            prisma.cashRegister.count().catch(() => 0),
        ]),
    ]);

    const mappedDirs = (directives as any[]).map((d) => ({
        directiveId: d.id,
        actionType: d.actionType,
        status: d.status,
        summary: maskPhonesInText(d.summary),
        requestedBy: d.requestedByName,
        createdIst: fmtIstDateTime(d.createdAt),
        appliedIst: d.appliedAt ? fmtIstDateTime(d.appliedAt) : null,
        error: d.error ? maskPhonesInText(d.error) : null,
    }));

    const lines = [
        `Shop PC & Cloud Sync Status:`,
        `- Desktop Manager Snapshot: ${snap ? `${snap.sourceBasis} through ${snap.throughDate} (last synced ${fmtIstDateTime(snap.syncedAt)})` : 'Not synced yet — click Sync Phone on Shop PC AI Store Manager.'}`,
        `- Cloud Database Records: ${counts[0]} active SKUs, ${counts[1]} completed sales, ${counts[2]} customers, ${counts[3]} cash registers`,
        ``,
        `Queued Shop PC Actions / Directives (${mappedDirs.length}):`,
        ...(mappedDirs.length
            ? mappedDirs.map(
                  (d) =>
                      `- [${d.status}] ${d.summary} (id: ${d.directiveId}) · By ${d.requestedBy} at ${d.createdIst}${
                          d.appliedIst ? ` · Applied ${d.appliedIst}` : ''
                      }${d.error ? ` · Error: ${d.error}` : ''}`
              )
            : ['- No queued price/stop/idea changes found.']),
    ];

    return {
        text: lines.join('\n'),
        structured: {
            snapshotSyncedAt: snap?.syncedAt?.toISOString() || null,
            snapshotBasis: snap?.sourceBasis || null,
            throughDate: snap?.throughDate || null,
            cloudCounts: { activeSkus: counts[0], completedSales: counts[1], customers: counts[2], cashRegisters: counts[3] },
            directives: mappedDirs,
        },
    };
}

export async function handleCancelPendingChange(
    prisma: PrismaClient,
    actor: User,
    scope: string,
    args: Record<string, any>
): Promise<McpToolResult> {
    if (!scope.split(/\s+/).includes('mcp:actions')) {
        return { text: 'Action denied: reconnect with action permission (mcp:actions) enabled.', structured: {}, isError: true };
    }
    if (actor.role !== 'ADMIN' && !actor.permManageProducts) {
        return { text: 'Permission denied: your POS account needs permManageProducts to cancel queued changes.', structured: {}, isError: true };
    }

    const directiveId = String(args.directive_id || '').trim();
    if (!directiveId) {
        return { text: 'Provide directive_id (call get_sync_and_pending_changes first to find the ID).', structured: {}, isError: true };
    }

    const existing = await prisma.managerDirective.findUnique({ where: { id: directiveId } }).catch(() => null);
    if (!existing) {
        return { text: `Directive ${directiveId} not found.`, structured: {}, isError: true };
    }
    if (existing.status !== 'PENDING_DESKTOP') {
        return {
            text: `Cannot cancel: "${existing.summary}" already has status ${existing.status}. Only PENDING_DESKTOP directives can be cancelled before Shop PC sync.`,
            structured: { directiveId, currentStatus: existing.status },
            isError: true,
        };
    }

    const safeSummary = maskPhonesInText(existing.summary);
    await prisma.managerDirective.update({
        where: { id: directiveId },
        data: { status: 'CANCELLED', error: `Cancelled via Phone AI MCP by ${actor.name || actor.username}` },
    });
    await prisma.auditLog.create({
        data: {
            action: 'MCP_MANAGER_CANCEL_DIRECTIVE',
            details: `Cancelled pending directive "${safeSummary}" (${directiveId})`,
            userId: actor.id,
        },
    });

    return {
        text: `Cancelled pending Shop PC change: "${safeSummary}". It will NOT apply on the counter PC.`,
        structured: { directiveId, status: 'CANCELLED', summary: safeSummary },
    };
}
