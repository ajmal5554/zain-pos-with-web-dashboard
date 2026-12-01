import { PrismaClient, User } from '@prisma/client';
import { getShopId } from '../lib/runtime';
import {
    AI_MANAGER_IDEAS_STATE_KEY,
    getCloudManagerOverview,
    loadCloudManagerConfig,
} from './managerCloud';
import { fmtRsFromPaise as fmtRs, maskPhonesInText } from './mcpHelpers';
import {
    handleBillsAndReturns,
    handleCancelPendingChange,
    handleCashDrawerAndExpenses,
    handleCustomersAndHistory,
    handleInventoryMovementsAndActivity,
    handleSalesAndSocialSummary,
    handleSearchProductsAndStock,
    handleSuppliersPurchasesAndCredits,
    handleSyncAndPendingChanges,
    handleWhatsAppAndSocialActivity,
} from './mcpPosTools';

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
            'Inspect current catalogue categories, price ranges, available sizes, recent masked WhatsApp & Instagram buyer inquiries, and proactive never-stocked-before store ideas. Use this to brainstorm brand-new items to stock.',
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
            'Get detailed POS sales summary by exact IST calendar date range (start_date / end_date, e.g. full November) or last N days (max 366), with optional comparison to the previous month/period, deduplicated top sellers, category/size/payment-mode/staff breakdowns, returns/exchanges, GST, estimated margin, and social queue stats.',
        inputSchema: {
            type: 'object',
            properties: {
                days: { type: 'number', description: 'Lookback days if start_date/end_date omitted (default 30, max 366)' },
                start_date: { type: 'string', description: 'Optional IST start date YYYY-MM-DD (e.g. 2026-11-01)' },
                end_date: { type: 'string', description: 'Optional IST end date YYYY-MM-DD (e.g. 2026-11-30)' },
                compare_previous: { type: 'boolean', description: 'Compare against equal previous period or previous calendar month (default true)' },
                include_historical: { type: 'boolean', description: 'Include imported historical bills (default false)' },
                category: { type: 'string', description: 'Optional category name filter' },
                top_limit: { type: 'number', description: 'Max top-selling products to list (default 20, max 100)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'search_products_and_stock',
        description:
            'Search every product and variant in the POS catalogue by name, category, barcode, SKU, size, color, price range, or stock level (IN_STOCK, LOW_STOCK, OUT_OF_STOCK, INACTIVE). Returns prices, stock, 30d sales, supplier, HSN, GST, and margins when permitted.',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Keyword matching name, category, barcode, SKU, color, or supplier' },
                category: { type: 'string', description: 'Optional category filter' },
                size: { type: 'string', description: 'Optional size filter (e.g. L, XL, 32)' },
                stock_status: { type: 'string', enum: ['ALL', 'IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'INACTIVE'] },
                min_price: { type: 'number' },
                max_price: { type: 'number' },
                limit: { type: 'number', description: 'Max SKUs to return (default 40, max 150)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_bills_and_returns',
        description:
            'Inspect individual POS bills, refunds, exchanges, voided bills, high-discount bills, and staff billing history. Search by bill number, customer name or last 4 digits of phone, staff name, payment mode, or date range (all customer phone numbers are masked showing last 4 digits only).',
        inputSchema: {
            type: 'object',
            properties: {
                bill_no: { type: 'string', description: 'Exact or partial bill number' },
                customer: { type: 'string', description: 'Customer name or last 4 phone digits' },
                staff: { type: 'string', description: 'Cashier/staff name or username' },
                payment_mode: { type: 'string', enum: ['ALL', 'CASH', 'UPI', 'CARD'] },
                type: { type: 'string', enum: ['ALL', 'SALES', 'REFUNDS', 'EXCHANGES', 'VOIDED', 'HIGH_DISCOUNT'] },
                start_date: { type: 'string', description: 'Optional IST start date YYYY-MM-DD' },
                end_date: { type: 'string', description: 'Optional IST end date YYYY-MM-DD' },
                days: { type: 'number', description: 'Lookback days if dates omitted (default 14)' },
                include_historical: { type: 'boolean' },
                limit: { type: 'number', description: 'Max rows (default 25, max 100)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_customers_and_history',
        description:
            'Search customers, repeat buyers, GSTIN buyers, lifetime spend, visit counts, favorite categories, active credit notes, and recent bills. Customer phone numbers are always masked to show only the last 4 digits.',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Customer name, GSTIN, or last 4 digits of phone' },
                sort: { type: 'string', enum: ['TOP_SPEND', 'MOST_VISITS', 'RECENT'] },
                min_visits: { type: 'number', description: 'Minimum completed visits (e.g. 2 for repeat buyers)' },
                limit: { type: 'number', description: 'Max customers (default 30, max 100)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_cash_drawer_and_expenses',
        description:
            'Inspect daily open/closed cash registers, opening float, expected vs actual closing cash variance, cash-in/cash-out entries (owner withdrawals, freight, municipality, expenses), and categorized shop expenses.',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'Specific IST date YYYY-MM-DD' },
                start_date: { type: 'string', description: 'Optional start date YYYY-MM-DD' },
                end_date: { type: 'string', description: 'Optional end date YYYY-MM-DD' },
                days: { type: 'number', description: 'Lookback days if dates omitted (default 14)' },
                status: { type: 'string', enum: ['ALL', 'OPEN', 'CLOSED'] },
                tx_category: { type: 'string', enum: ['ALL', 'OWNER_WITHDRAWAL', 'FREIGHT', 'MUNICIPALITY', 'EXPENSE', 'CHANGE_FLOAT', 'TOP_UP'] },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_inventory_movements_and_activity',
        description:
            'Inspect stock movement ledger (IN, OUT, ADJUSTMENT, REFUND, EXCHANGE_OUT, EXCHANGE_RETURN), POS Audit/Activity Logs, and unread notifications/security alerts.',
        inputSchema: {
            type: 'object',
            properties: {
                view: { type: 'string', enum: ['ALL', 'MOVEMENTS', 'AUDIT', 'ALERTS'] },
                search: { type: 'string', description: 'Filter by item, barcode, action, user, or details' },
                movement_type: { type: 'string', enum: ['ALL', 'IN', 'OUT', 'ADJUSTMENT', 'REFUND', 'EXCHANGE_OUT', 'EXCHANGE_RETURN'] },
                start_date: { type: 'string' },
                end_date: { type: 'string' },
                days: { type: 'number', description: 'Default 14, max 90' },
                limit: { type: 'number', description: 'Max entries per section (default 40)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_suppliers_purchases_and_credits',
        description:
            'Inspect Shop PC suppliers, recent purchase invoices, unpaid supplier dues, and active customer Store Credit Notes (synced via Shop PC snapshot; phone numbers masked to last 4 digits; purchase amounts require cost permission).',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Filter by supplier name, invoice #, credit note code, customer, or bill #' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_whatsapp_and_social_activity',
        description:
            'Inspect WhatsApp inbound customer inquiries, WhatsApp campaign dispatch delivery rates, Social Auto-Post queue (queued/published/failed posts), Instagram comment inquiries, and AI social strategy snapshots. Phone numbers are masked to last 4 digits.',
        inputSchema: {
            type: 'object',
            properties: {
                search: { type: 'string', description: 'Search keyword or last 4 digits of phone' },
                limit: { type: 'number', description: 'Max rows per section (default 25)' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_sync_and_pending_changes',
        description:
            'Check when the Shop PC last synced to Cloud, Cloud record counts, and whether queued MCP price changes or stop-item approvals are PENDING_DESKTOP, APPLIED, FAILED, or CANCELLED.',
        inputSchema: {
            type: 'object',
            properties: {
                status: { type: 'string', enum: ['ALL', 'PENDING_DESKTOP', 'APPLIED', 'FAILED', 'CANCELLED'] },
                limit: { type: 'number', description: 'Max directives (default 25)' },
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
        name: 'cancel_pending_change',
        description:
            'Cancel/undo a previously queued price change or stop-item directive while its status is still PENDING_DESKTOP (before the Shop PC syncs and applies it).',
        inputSchema: {
            type: 'object',
            required: ['directive_id'],
            properties: {
                directive_id: { type: 'string', description: 'Directive ID from queue response or get_sync_and_pending_changes' },
            },
        },
        annotations: { readOnlyHint: false, idempotentHint: true },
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
            ...waInbound.map((m) => maskPhonesInText(String(m.body || '').slice(0, 140))),
            ...igComments.map((c) => maskPhonesInText(String(c.commentText || '').slice(0, 140))),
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
        return handleSalesAndSocialSummary(prisma, actor, args);
    }
    if (toolName === 'search_products_and_stock') {
        return handleSearchProductsAndStock(prisma, actor, args);
    }
    if (toolName === 'get_bills_and_returns') {
        return handleBillsAndReturns(prisma, actor, args);
    }
    if (toolName === 'get_customers_and_history') {
        return handleCustomersAndHistory(prisma, actor, args);
    }
    if (toolName === 'get_cash_drawer_and_expenses') {
        return handleCashDrawerAndExpenses(prisma, actor, args);
    }
    if (toolName === 'get_inventory_movements_and_activity') {
        return handleInventoryMovementsAndActivity(prisma, actor, args);
    }
    if (toolName === 'get_suppliers_purchases_and_credits') {
        return handleSuppliersPurchasesAndCredits(prisma, actor, args);
    }
    if (toolName === 'get_whatsapp_and_social_activity') {
        return handleWhatsAppAndSocialActivity(prisma, actor, args);
    }
    if (toolName === 'get_sync_and_pending_changes') {
        return handleSyncAndPendingChanges(prisma, actor, args);
    }
    if (toolName === 'cancel_pending_change') {
        return handleCancelPendingChange(prisma, actor, scope, args);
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
