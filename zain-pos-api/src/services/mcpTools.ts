import { PrismaClient, User } from '@prisma/client';
import { getShopId } from '../lib/runtime';
import {
    AI_MANAGER_IDEAS_STATE_KEY,
    getCloudManagerOverview,
    loadCloudManagerConfig,
} from './managerCloud';

const fmtRs = (paise: number | null | undefined) =>
    paise === null || paise === undefined
        ? 'Unavailable'
        : `₹${Math.round(Number(paise) / 100).toLocaleString('en-IN')}`;

export interface McpToolDef {
    name: string;
    description: string;
    inputSchema: Record<string, any>;
    annotations?: {
        readOnlyHint?: boolean;
        destructiveHint?: boolean;
        idempotentHint?: boolean;
        openWorldHint?: boolean;
    };
}

export const MCP_TOOLS: McpToolDef[] = [
    {
        name: 'get_daily_manager_brief',
        description:
            'Get today’s complete Zain Gents Palace store manager briefing: top 5 prioritized actions, 28-day sales, restock budget, slow/dead stock cash locked, profit leaks, data confidence, and proactive store ideas.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_restock_recommendations',
        description:
            'List fast-selling items and sizes running low, with 28-day sales velocity, days of cover left, exact recommended reorder quantities, estimated purchase budget, and last supplier.',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Filter by item name, size, category, barcode, or supplier' },
                urgency: { type: 'string', enum: ['ALL', 'CRITICAL', 'SOON', 'WATCH'] },
                limit: { type: 'number', description: 'Max items to return (default 25)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_slow_and_stop_items',
        description:
            'List dead stock, slow movers, broken size curves (e.g. M/L/XL sold out while XXL sits unsold), and high-return items, showing days unsold, cash locked, and whether to stop reordering or clear.',
        inputSchema: {
            type: 'object',
            properties: {
                issue_type: { type: 'string', enum: ['ALL', 'DEAD_STOCK', 'SLOW_MOVING', 'BROKEN_SIZE_RUN', 'HIGH_RETURNS'] },
                search: { type: 'string', description: 'Filter by product name, size, or barcode' },
                limit: { type: 'number', description: 'Max items to return (default 25)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'calculate_safe_discount',
        description:
            'Check how much discount can be safely given on slow or selected items without cutting below landed cost + GST + target minimum profit margin %. Can also test a specific proposed_discount_percent.',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Product name, barcode, or size to inspect' },
                variant_id: { type: 'string', description: 'Exact variant ID if known' },
                proposed_discount_percent: {
                    type: 'number',
                    description: 'Optional discount % (1-80) to test profit safety against floor price',
                },
                limit: { type: 'number', description: 'Max items to return (default 20)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_store_leaks_and_timing',
        description:
            'Inspect store profit leaks and operational changes needed: heavy counter discounts, below-cost items, unclosed or mismatched cash registers, unclassified drawer expenses, unpaid supplier dues, legacy stock gaps, credit notes, and peak vs quiet shop hours.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_catalogue_and_gaps',
        description:
            'Inspect current catalogue categories, price ranges, available sizes, recent anonymized WhatsApp & Instagram buyer inquiries, and proactive never-stocked-before store ideas (like balaclavas, winter wear, counter impulse packs). Use this to brainstorm brand-new items to stock.',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Optional category or product keyword filter' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_sales_and_social_summary',
        description:
            'Get recent sales totals, bill counts, average basket, top selling items, and Instagram/Facebook post performance (reach, saves, shares) to coordinate promotions and stock.',
        inputSchema: {
            type: 'object',
            properties: {
                days: { type: 'number', description: 'Lookback days for sales summary (default 30, max 120)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'queue_price_change_for_shop_pc',
        description:
            'Queue a confirmed new selling price (clearance discount) for a product variant to be applied on the Shop PC at the next sync. IMPORTANT: Always confirm the exact item and rupee price with the store owner before calling this tool.',
        inputSchema: {
            type: 'object',
            required: ['variant_id', 'new_selling_price_rupees', 'reason'],
            properties: {
                variant_id: { type: 'string' },
                new_selling_price_rupees: { type: 'number' },
                reason: { type: 'string' },
            },
        },
        annotations: { readOnlyHint: false, destructiveHint: false },
    },
    {
        name: 'queue_stop_item_for_shop_pc',
        description:
            'Queue deactivating/stopping a dead or discontinued variant on the Shop PC at the next sync. IMPORTANT: Always confirm the exact item with the store owner before calling this tool.',
        inputSchema: {
            type: 'object',
            required: ['variant_id', 'reason'],
            properties: {
                variant_id: { type: 'string' },
                reason: { type: 'string' },
            },
        },
        annotations: { readOnlyHint: false, destructiveHint: true },
    },
    {
        name: 'save_or_dismiss_store_idea',
        description: 'Save or dismiss a proactive new-product or store-change idea across Cloud and Desktop POS.',
        inputSchema: {
            type: 'object',
            required: ['idea_id', 'status'],
            properties: {
                idea_id: { type: 'string' },
                status: { type: 'string', enum: ['NEW', 'SAVED', 'DISMISSED'] },
                title: { type: 'string' },
                why_now: { type: 'string' },
            },
        },
        annotations: { readOnlyHint: false, idempotentHint: true },
    },
];

export async function callMcpTool(
    prisma: PrismaClient,
    actor: User,
    scope: string,
    toolName: string,
    args: Record<string, any> = {}
): Promise<{ text: string; structured: any; isError?: boolean }> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const hasActionsScope = scope.split(/\s+/).includes('mcp:actions');

    if (toolName === 'get_daily_manager_brief') {
        const overview = await getCloudManagerOverview(prisma, actor);
        const r = overview.report;
        const lines = [
            `Zain Gents Palace — AI Store Manager Brief (${r.sourceBasis}, records through ${r.throughDate})`,
            `Source Note: ${r.sourceNote}`,
            ``,
            `Headline: ${r.headlineBrief}`,
            ``,
            `Key Metrics:`,
            `- Last 28d Sales: ${fmtRs(r.kpis?.recentSales28Paise)}`,
            `- Items to Restock: ${r.kpis?.totalRestockItems ?? 0}${canCost ? ` (Est. budget ${fmtRs(r.kpis?.estimatedRestockBudgetPaise)})` : ''}`,
            `- Slow / Dead Stock: ${r.kpis?.deadOrSlowCount ?? 0}${canCost ? ` (Cash locked ${fmtRs(r.kpis?.cashLockedInSlowStockPaise)})` : ''}`,
            `- Safe Discount Cash Unlock Potential: ${fmtRs(r.kpis?.cashUnlockPotentialPaise)} across ${r.kpis?.safeDiscountCandidates ?? 0} SKU(s)`,
            `- Store Leaks: ${r.storeHealth?.length ?? 0} (${r.kpis?.highSeverityLeaks ?? 0} HIGH priority)`,
            canCost && r.kpis?.unpaidSupplierDuePaise != null ? `- Unpaid Supplier Dues: ${fmtRs(r.kpis.unpaidSupplierDuePaise)}` : '',
            ``,
            `Top Actions:`,
            ...(r.topActions || []).map((a: any) => `${a.rank}. [${a.urgency}] ${a.title} (${a.impactLabel}) — ${a.whyItMatters}`),
            ``,
            `Proactive Never-Stocked Ideas Preview:`,
            ...(r.proactiveIdeas || []).slice(0, 4).map((i: any) => `- ${i.title}: ${i.whyNow} (Trial ~${fmtRs(i.estimatedBudgetPaise)})`),
        ].filter((l) => l !== '');

        return { text: lines.join('\n'), structured: overview };
    }

    if (toolName === 'get_restock_recommendations') {
        const overview = await getCloudManagerOverview(prisma, actor);
        const r = overview.report;
        const q = String(args.search || '').trim().toLowerCase();
        const urg = String(args.urgency || 'ALL').toUpperCase();
        const limit = Math.max(1, Math.min(60, Number(args.limit || 25)));

        const list = (r.restockPlan || [])
            .filter((item: any) => (urg === 'ALL' ? true : item.urgency === urg))
            .filter((item: any) =>
                !q
                    ? true
                    : `${item.name} ${item.category} ${item.barcode} ${item.size || ''} ${item.lastSupplier || ''}`
                          .toLowerCase()
                          .includes(q)
            )
            .slice(0, limit);

        const text = list.length
            ? list
                  .map(
                      (i: any) =>
                          `• [${i.urgency}] ${i.name}${i.size ? ` (${i.size})` : ''} [${i.barcode}] · Stock: ${i.currentStock}, Sold 28d: ${i.netUnits28}, Cover: ${
                              i.daysCover ?? 'low'
                          }d → Reorder ${i.suggestedQty} pcs${canCost && i.estimatedBudgetPaise != null ? ` (~${fmtRs(i.estimatedBudgetPaise)}, cost ${fmtRs(i.unitCostPaise)}/pc)` : ''}${
                              i.lastSupplier ? ` · Supplier: ${i.lastSupplier}` : ''
                          } (${i.stockTrust})`
                  )
                  .join('\n')
            : 'No restock shortages matched your filter.';

        return { text, structured: { basis: r.sourceBasis, count: list.length, items: list } };
    }

    if (toolName === 'get_slow_and_stop_items') {
        const overview = await getCloudManagerOverview(prisma, actor);
        const r = overview.report;
        const q = String(args.search || '').trim().toLowerCase();
        const issue = String(args.issue_type || 'ALL').toUpperCase();
        const limit = Math.max(1, Math.min(60, Number(args.limit || 25)));

        const list = (r.stopAndClearance || [])
            .filter((item: any) => (issue === 'ALL' ? true : item.issueType === issue))
            .filter((item: any) =>
                !q ? true : `${item.name} ${item.category} ${item.barcode} ${item.size || ''}`.toLowerCase().includes(q)
            )
            .slice(0, limit);

        const text = list.length
            ? list
                  .map(
                      (s: any) =>
                          `• [${s.issueType}] ${s.name}${s.size ? ` (${s.size})` : ''} (id: ${s.variantId}, barcode: ${s.barcode}) · Stock: ${s.stock} pcs, Sell: ${fmtRs(
                              s.sellingPricePaise
                          )}${canCost && s.lockedCashPaise != null ? `, Locked Cash: ${fmtRs(s.lockedCashPaise)}` : ''} · ${s.reason}`
                  )
                  .join('\n')
            : 'No slow, dead, or broken-size items matched.';

        return { text, structured: { basis: r.sourceBasis, count: list.length, items: list } };
    }

    if (toolName === 'calculate_safe_discount') {
        const overview = await getCloudManagerOverview(prisma, actor);
        const r = overview.report;
        if (!canCost) {
            return {
                text: 'Cost-price permission (Admin or permViewCostPrice) is required to view landed costs, floor prices, and safe discount margins.',
                structured: { costAccessGranted: false },
            };
        }

        const q = String(args.search || '').trim().toLowerCase();
        const variantId = String(args.variant_id || '').trim();
        const proposed = args.proposed_discount_percent != null ? Number(args.proposed_discount_percent) : null;
        const limit = Math.max(1, Math.min(40, Number(args.limit || 20)));

        let plans: any[] = (r.safeDiscounts || []).filter((d: any) => {
            if (variantId && d.variantId !== variantId) return false;
            if (!q) return true;
            return `${d.name} ${d.category} ${d.barcode} ${d.size || ''}`.toLowerCase().includes(q);
        });

        // If searching for an item not in slow-stock safeDiscounts, compute on the fly from ProductVariant
        if (plans.length === 0 && (q || variantId)) {
            const cfg = await loadCloudManagerConfig(prisma);
            const variants = await prisma.productVariant.findMany({
                where: {
                    isActive: true,
                    product: { isActive: true },
                    ...(variantId
                        ? { id: variantId }
                        : {
                              OR: [
                                  { barcode: { contains: q } },
                                  { product: { name: { contains: q, mode: 'insensitive' } } },
                              ],
                          }),
                },
                include: { product: { include: { category: true } } },
                take: 10,
            });
            const minMargin = Math.max(0, Math.min(60, cfg.minGrossMarginPercent || 15));
            plans = variants.map((v) => {
                const sellP = Math.round(v.sellingPrice * 100);
                const costP = v.costPrice > 0 ? Math.round(v.costPrice * 100) : null;
                const tax = v.product.taxRate || 5;
                const floorNet = costP ? Math.ceil(costP / Math.max(0.1, 1 - minMargin / 100)) : null;
                const floorP = floorNet
                    ? cfg.includeTaxInFloorCheck
                        ? Math.ceil(floorNet * (1 + tax / 100))
                        : floorNet
                    : null;
                const maxPct =
                    floorP && sellP > floorP ? Math.floor(((sellP - floorP) / sellP) * 1000) / 10 : 0;
                return {
                    variantId: v.id,
                    name: v.product.name,
                    size: v.size,
                    barcode: v.barcode,
                    stock: v.stock,
                    currentSellingPaise: sellP,
                    landedCostPaise: costP,
                    taxRate: tax,
                    minMarginPercent: minMargin,
                    floorPricePaise: floorP,
                    maxSafeDiscountPercent: maxPct,
                    recommendedDiscountPercent: maxPct >= 10 ? 10 : Math.floor(maxPct),
                    recommendedPricePaise: floorP && maxPct >= 5 ? Math.max(floorP, Math.round((sellP * 0.9) / 100) * 100) : sellP,
                    canDiscountSafely: Boolean(costP && maxPct >= 3),
                    includeTaxInFloorCheck: cfg.includeTaxInFloorCheck,
                };
            });
        }

        plans = plans.slice(0, limit);
        const evaluated = plans.map((d) => {
            if (proposed === null || !Number.isFinite(proposed)) return d;
            const testSellP = Math.round((d.currentSellingPaise * (1 - proposed / 100)) / 100) * 100;
            const netP = r.config?.includeTaxInFloorCheck !== false ? Math.round(testSellP / (1 + (d.taxRate || 5) / 100)) : testSellP;
            const profitP = d.landedCostPaise ? netP - d.landedCostPaise : null;
            const marginPct = profitP !== null && netP > 0 ? Math.round((profitP / netP) * 1000) / 10 : null;
            const safe = d.floorPricePaise !== null ? testSellP >= d.floorPricePaise : false;
            return {
                ...d,
                testedDiscountPercent: proposed,
                testedPricePaise: testSellP,
                testedProfitPerPiecePaise: profitP,
                testedMarginPercent: marginPct,
                testedSafe: safe,
            };
        });

        const text = evaluated.length
            ? evaluated
                  .map((d: any) => {
                      const base = `• ${d.name}${d.size ? ` (${d.size})` : ''} (id: ${d.variantId}, stock: ${d.stock}) · Current: ${fmtRs(
                          d.currentSellingPaise
                      )}, Cost: ${fmtRs(d.landedCostPaise)}, Floor (${d.minMarginPercent}% margin): ${fmtRs(
                          d.floorPricePaise
                      )}, Max Safe: ${d.maxSafeDiscountPercent ?? 0}%`;
                      if (d.testedDiscountPercent != null) {
                          return `${base} | TEST ${d.testedDiscountPercent}% OFF → ${fmtRs(d.testedPricePaise)} (${
                              d.testedSafe ? 'SAFE' : 'TOO RISKY / BELOW FLOOR'
                          }, profit ${fmtRs(d.testedProfitPerPiecePaise)}/pc, ${d.testedMarginPercent ?? '?'}% margin)`;
                      }
                      return `${base} | Rec: ${d.recommendedDiscountPercent ?? 0}% off (${fmtRs(d.recommendedPricePaise)})`;
                  })
                  .join('\n')
            : 'No matching items found to calculate discounts.';

        return { text, structured: { count: evaluated.length, items: evaluated } };
    }

    if (toolName === 'get_store_leaks_and_timing') {
        const overview = await getCloudManagerOverview(prisma, actor);
        const r = overview.report;
        const leaks = r.storeHealth || [];
        const pt = r.peakTiming || {};

        const lines = [
            `Store Health & Profit Leaks (${leaks.length} found):`,
            ...(leaks.length
                ? leaks.map(
                      (l: any) =>
                          `- [${l.severity}] ${l.title}: ${l.plainEnglishSummary} Fix: ${l.suggestedFix}${
                              l.evidence?.length ? ` (${l.evidence.join('; ')})` : ''
                          }`
                  )
                : ['- No urgent store leaks detected right now.']),
            ``,
            `Peak Shop Timing & Payment Mix:`,
            `- Busiest Day: ${pt.bestWeekday || 'N/A'} | Quietest Day: ${pt.quietestWeekday || 'N/A'}`,
            `- Rush Hour: ${pt.peakHourWindow || 'N/A'} | Average Bill: ${fmtRs(pt.avgBillPaise)}`,
            `- UPI: ${pt.upiSharePercent ?? 'N/A'}% | Cash: ${pt.cashSharePercent ?? 'N/A'}%`,
            ...(pt.operationalAdvice || []).map((tip: string) => `- Advice: ${tip}`),
        ];

        return { text: lines.join('\n'), structured: { storeHealth: leaks, peakTiming: pt, dataConfidence: r.dataConfidence } };
    }

    if (toolName === 'get_catalogue_and_gaps') {
        const search = String(args.search || '').trim().toLowerCase();
        const [overview, products, waInbound, igComments] = await Promise.all([
            getCloudManagerOverview(prisma, actor),
            prisma.product.findMany({
                where: { isActive: true },
                include: { category: true, variants: { where: { isActive: true } } },
            }),
            prisma.whatsAppMessage.findMany({
                where: { direction: 'INBOUND', type: 'text' },
                orderBy: { createdAt: 'desc' },
                take: 30,
                select: { body: true, createdAt: true },
            }),
            prisma.socialCommentReply.findMany({
                where: { category: 'BUYING_INQUIRY' },
                orderBy: { createdAt: 'desc' },
                take: 20,
                select: { commentText: true, createdAt: true },
            }),
        ]);

        const catMap = new Map<string, { products: number; variants: number; totalStock: number; sizes: Set<string>; prices: number[] }>();
        for (const p of products) {
            if (/^\s*(?:\[)?DEMO/i.test(p.name)) continue;
            const cat = p.category?.name || 'Uncategorized';
            if (search && !`${p.name} ${cat}`.toLowerCase().includes(search)) continue;
            const entry = catMap.get(cat) || { products: 0, variants: 0, totalStock: 0, sizes: new Set(), prices: [] };
            entry.products++;
            for (const v of p.variants) {
                entry.variants++;
                entry.totalStock += v.stock;
                if (v.size) entry.sizes.add(v.size);
                if (v.sellingPrice > 0) entry.prices.push(v.sellingPrice);
            }
            catMap.set(cat, entry);
        }

        const categories = [...catMap.entries()].map(([category, d]) => ({
            category,
            products: d.products,
            variants: d.variants,
            totalStock: d.totalStock,
            sizes: [...d.sizes],
            minPriceRupees: d.prices.length ? Math.min(...d.prices) : null,
            maxPriceRupees: d.prices.length ? Math.max(...d.prices) : null,
        }));

        const anonymizedInquiries = [
            ...waInbound.map((m) => String(m.body || '').slice(0, 140)),
            ...igComments.map((c) => String(c.commentText || '').slice(0, 140)),
        ].filter(Boolean);

        const ideas = overview.report?.proactiveIdeas || [];
        const lines = [
            `Store Profile: ${overview.report?.config?.storeNiche || 'Zain Gents Palace'} in ${overview.report?.config?.storeCity || 'Nileshwar, Kerala'}`,
            ``,
            `Active Catalogue Categories (${categories.length}):`,
            ...categories.map(
                (c) =>
                    `- ${c.category}: ${c.products} products, ${c.totalStock} pcs in stock, sizes [${c.sizes.join(', ') || 'unspecified'}], prices ₹${c.minPriceRupees ?? '?'}–₹${c.maxPriceRupees ?? '?'}`
            ),
            ``,
            `Recent Anonymized WhatsApp & Instagram Inquiries (${anonymizedInquiries.length}):`,
            ...(anonymizedInquiries.slice(0, 12).map((txt) => `- "${txt}"`) || ['- None']),
            ``,
            `Current Proactive New-Product Pitches:`,
            ...ideas.map((i: any) => `- [${i.status}] ${i.title} (${i.category}) — ${i.whyNow}`),
        ];

        return {
            text: lines.join('\n'),
            structured: { categories, anonymizedInquiries, proactiveIdeas: ideas },
        };
    }

    if (toolName === 'get_sales_and_social_summary') {
        const days = Math.max(1, Math.min(120, Number(args.days || 30)));
        const since = new Date(Date.now() - days * 86_400_000);
        const [sales, socialPosts] = await Promise.all([
            prisma.sale.findMany({
                where: {
                    status: 'COMPLETED',
                    isHistorical: false,
                    OR: [{ actualSaleDate: { gte: since } }, { actualSaleDate: null, createdAt: { gte: since } }],
                },
                include: { items: true },
            }),
            prisma.socialQueueItem.findMany({
                where: { status: 'PUBLISHED' },
                orderBy: { engagementScore: 'desc' },
                take: 10,
                select: { category: true, fabric: true, postFormat: true, reachCount: true, likesCount: true, savesCount: true, sharesCount: true, engagementScore: true },
            }),
        ]);

        const cleanSales = sales.filter((s) => !/^\s*(?:\[)?DEMO/i.test(s.billNo));
        const totalRevenue = cleanSales.reduce((sum, s) => sum + Number(s.grandTotal || 0), 0);
        const totalDiscount = cleanSales.reduce((sum, s) => sum + Number(s.discount || 0), 0);
        const topMap = new Map<string, { qty: number; rev: number }>();
        for (const s of cleanSales) {
            for (const i of s.items) {
                const cur = topMap.get(i.productName) || { qty: 0, rev: 0 };
                cur.qty += i.quantity;
                cur.rev += i.total;
                topMap.set(i.productName, cur);
            }
        }
        const topSellers = [...topMap.entries()]
            .sort((a, b) => b[1].qty - a[1].qty)
            .slice(0, 10)
            .map(([name, stats]) => ({ name, ...stats }));

        const lines = [
            `Last ${days} Days Sales: ₹${Math.round(totalRevenue).toLocaleString('en-IN')} across ${cleanSales.length} bills (Avg bill ₹${
                cleanSales.length ? Math.round(totalRevenue / cleanSales.length).toLocaleString('en-IN') : 0
            }, Total Discounts ₹${Math.round(totalDiscount).toLocaleString('en-IN')}).`,
            ``,
            `Top Sellers:`,
            ...topSellers.map((t) => `- ${t.name}: ${t.qty} pcs (₹${Math.round(t.rev).toLocaleString('en-IN')})`),
            ``,
            `Recent Instagram / Facebook Performance:`,
            ...(socialPosts.length
                ? socialPosts.map(
                      (p) => `- ${p.fabric} ${p.category} (${p.postFormat}): Reach ${p.reachCount}, Saves ${p.savesCount}, Shares ${p.sharesCount}`
                  )
                : ['- No published social posts synced yet.']),
        ];

        return { text: lines.join('\n'), structured: { days, bills: cleanSales.length, totalRevenue, totalDiscount, topSellers, socialPosts } };
    }

    if (toolName === 'queue_price_change_for_shop_pc') {
        if (!hasActionsScope) {
            return { text: 'Action denied: this AI connection only has read permission (mcp:read). Reconnect with action approval enabled.', structured: {}, isError: true };
        }
        if (actor.role !== 'ADMIN' && !actor.permManageProducts) {
            return { text: 'Permission denied: your POS account needs permManageProducts to update selling prices.', structured: {}, isError: true };
        }
        const variantId = String(args.variant_id || '');
        const newPrice = Number(args.new_selling_price_rupees);
        const reason = String(args.reason || 'Approved via Phone AI MCP').slice(0, 200);
        const variant = await prisma.productVariant.findUnique({ where: { id: variantId }, include: { product: true } });
        if (!variant) return { text: 'Variant not found.', structured: {}, isError: true };
        if (!Number.isFinite(newPrice) || newPrice <= 0 || newPrice > variant.mrp) {
            return { text: `Invalid selling price ₹${newPrice}. Must be > 0 and <= MRP ₹${variant.mrp}.`, structured: {}, isError: true };
        }

        const cfg = await loadCloudManagerConfig(prisma);
        if (variant.costPrice > 0) {
            const minMargin = Math.max(0, Math.min(60, cfg.minGrossMarginPercent || 15));
            const tax = variant.product.taxRate || 5;
            const floorNet = Math.ceil((variant.costPrice * 100) / Math.max(0.1, 1 - minMargin / 100));
            const floorP = cfg.includeTaxInFloorCheck ? Math.ceil(floorNet * (1 + tax / 100)) : floorNet;
            if (Math.round(newPrice * 100) < floorP) {
                return {
                    text: `Blocked: ₹${newPrice} is below the safe floor price (~₹${Math.round(floorP / 100)}) for your ${minMargin}% target margin.`,
                    structured: { blockedBelowFloor: true, floorPriceRupees: Math.round(floorP / 100) },
                    isError: true,
                };
            }
        }

        const summary = `Change "${variant.product.name}${variant.size ? ` (${variant.size})` : ''}" price to ₹${newPrice}`;
        const directive = await prisma.managerDirective.create({
            data: {
                shopId: getShopId(),
                actionType: 'APPLY_SAFE_PRICE',
                summary,
                payloadJson: JSON.stringify({
                    type: 'APPLY_SAFE_PRICE',
                    variantId,
                    newSellingPriceRupees: newPrice,
                    reason,
                }),
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: `${actor.name || actor.username} (via Phone AI MCP)`,
            },
        });
        await prisma.auditLog.create({
            data: { action: 'MCP_MANAGER_APPLY_SAFE_PRICE', details: `${summary} · ${reason}`, userId: actor.id },
        });

        return {
            text: `Queued for Shop PC: ${summary}. It will apply on the counter PC at the next Cloud Sync.`,
            structured: { directiveId: directive.id, status: directive.status, summary },
        };
    }

    if (toolName === 'queue_stop_item_for_shop_pc') {
        if (!hasActionsScope) {
            return { text: 'Action denied: this AI connection only has read permission (mcp:read).', structured: {}, isError: true };
        }
        if (actor.role !== 'ADMIN' && !actor.permManageProducts) {
            return { text: 'Permission denied: your POS account needs permManageProducts.', structured: {}, isError: true };
        }
        const variantId = String(args.variant_id || '');
        const reason = String(args.reason || 'Stopped via Phone AI MCP').slice(0, 200);
        const variant = await prisma.productVariant.findUnique({ where: { id: variantId }, include: { product: true } });
        if (!variant) return { text: 'Variant not found.', structured: {}, isError: true };

        const summary = `Stop & deactivate "${variant.product.name}${variant.size ? ` (${variant.size})` : ''}"`;
        const directive = await prisma.managerDirective.create({
            data: {
                shopId: getShopId(),
                actionType: 'DEACTIVATE_VARIANT',
                summary,
                payloadJson: JSON.stringify({ type: 'DEACTIVATE_VARIANT', variantId, reason }),
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: `${actor.name || actor.username} (via Phone AI MCP)`,
            },
        });
        await prisma.auditLog.create({
            data: { action: 'MCP_MANAGER_DEACTIVATE_VARIANT', details: `${summary} · ${reason}`, userId: actor.id },
        });

        return {
            text: `Queued for Shop PC: ${summary}. It will deactivate on the counter PC at the next Cloud Sync.`,
            structured: { directiveId: directive.id, status: directive.status, summary },
        };
    }

    if (toolName === 'save_or_dismiss_store_idea') {
        const ideaId = String(args.idea_id || '').trim();
        const status = String(args.status || '').toUpperCase();
        if (!ideaId || !['NEW', 'SAVED', 'DISMISSED'].includes(status)) {
            return { text: 'Provide a valid idea_id and status (NEW, SAVED, DISMISSED).', structured: {}, isError: true };
        }

        let state: any = { statuses: {}, customIdeas: [], lastIdeaRefreshAt: null };
        try {
            const row = await prisma.setting.findUnique({ where: { key: AI_MANAGER_IDEAS_STATE_KEY } });
            if (row?.value) state = { ...state, ...JSON.parse(row.value) };
        } catch {}
        state.statuses[ideaId] = status;
        if (args.title && !state.customIdeas.some((c: any) => c.id === ideaId)) {
            state.customIdeas.push({
                id: ideaId,
                source: 'GEMINI_PITCH',
                title: String(args.title).slice(0, 120),
                category: 'AI Phone Pitch',
                neverStockedBefore: true,
                whyNow: String(args.why_now || 'Saved from AI phone conversation.'),
                suggestedTrialQty: 12,
                suggestedCostRangeRupees: 'Check supplier quote',
                suggestedPriceRangeRupees: '₹399 – ₹799',
                estimatedBudgetPaise: 400000,
                expectedMarginPercent: 40,
                actionSteps: ['Source a small 12-pc trial batch and track 30-day sell-through.'],
                status,
            });
        }
        await prisma.setting.upsert({
            where: { key: AI_MANAGER_IDEAS_STATE_KEY },
            update: { value: JSON.stringify(state) },
            create: { key: AI_MANAGER_IDEAS_STATE_KEY, value: JSON.stringify(state) },
        });
        await prisma.managerDirective.create({
            data: {
                shopId: getShopId(),
                actionType: 'SET_IDEA_STATUS',
                summary: `Mark idea ${ideaId} as ${status}`,
                payloadJson: JSON.stringify({ type: 'SET_IDEA_STATUS', ideaId, status }),
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: `${actor.name || actor.username} (via Phone AI MCP)`,
            },
        });
        return { text: `Saved idea "${args.title || ideaId}" as ${status}.`, structured: { ideaId, status } };
    }

    return { text: `Unknown tool: ${toolName}`, structured: {}, isError: true };
}
