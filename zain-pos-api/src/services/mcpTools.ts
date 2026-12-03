import crypto from 'crypto';
import { PrismaClient, User } from '@prisma/client';
import { getShopId } from '../lib/runtime';
import {
    AI_MANAGER_IDEAS_STATE_KEY,
    getCloudManagerOverview,
    invalidateCloudOverviewCache,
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
import {
    handleAllocateBuyingBudget,
    handleAnalyzeSupplierQuotation,
    handleAuditDataConfidenceAndMapping,
    handleEvaluatePurchaseDecision,
    handleInventoryAgeingAndHealth,
    handleManagementReview,
} from './mcpRetailTools';

export interface McpToolDef {
    name: string;
    description: string;
    inputSchema: Record<string, any>;
    outputSchema?: Record<string, any>;
    annotations?: {
        readOnlyHint?: boolean;
        destructiveHint?: boolean;
        idempotentHint?: boolean;
        openWorldHint?: boolean;
    };
}

const ISO_DATE_SCHEMA = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'IST date in YYYY-MM-DD format' };

export const MCP_TOOLS: McpToolDef[] = [
    {
        name: 'get_daily_manager_brief',
        description:
            'Get today’s compact Zain Gents Palace executive manager briefing: top 5 prioritized actions, 28-day sales, restock budget, slow/dead cash locked, ageing snapshot, profit leaks, data confidence, and proactive ideas. Use drill-down tools for full SKU lists.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: {
            type: 'object',
            properties: {
                basis: { type: 'string' },
                syncedAt: { type: ['string', 'null'] },
                throughDate: { type: 'string' },
                headlineBrief: { type: 'string' },
                kpis: { type: 'object' },
                topActions: { type: 'array' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'evaluate_purchase_decision',
        description:
            'Evaluate whether Zain Gents Palace (Nileshwar, Kasaragod, Kerala) should buy a proposed garment or batch. Combines internal POS category/size demand, past PurchaseInvoice cost benchmarks, live Nileshwar Open-Meteo weather & Kerala season calendar, 3-scenario financials (GST, freight, Optimistic/Expected/Pessimistic), and optional cited external benchmarks -> returns BUY | BUY_SMALL_QUANTITY | NEGOTIATE | REJECT | INVESTIGATE_FURTHER.',
        inputSchema: {
            type: 'object',
            required: ['product_name'],
            additionalProperties: false,
            properties: {
                product_name: { type: 'string', minLength: 2, maxLength: 140 },
                category: { type: 'string', maxLength: 80 },
                brand: { type: 'string', maxLength: 80 },
                fabric: { type: 'string', maxLength: 80 },
                gsm: { type: 'number', minimum: 60, maximum: 600 },
                proposed_qty: { type: 'integer', minimum: 1, maximum: 5000 },
                moq: { type: 'integer', minimum: 1, maximum: 5000 },
                unit_cost_rupees: { type: 'number', minimum: 1, maximum: 200000 },
                gst_percent: { type: 'number', minimum: 0, maximum: 28 },
                gst_mode: { type: 'string', enum: ['EXCLUSIVE', 'INCLUSIVE'] },
                gst_credit_eligible: { type: 'boolean' },
                freight_rupees: { type: 'number', minimum: 0, maximum: 500000 },
                proposed_selling_price_rupees: { type: 'number', minimum: 1, maximum: 200000 },
                mrp_rupees: { type: 'number', minimum: 1, maximum: 200000 },
                payment_terms: { type: 'string', maxLength: 120 },
                delivery_days: { type: 'integer', minimum: 0, maximum: 120 },
                sizes_offered: { type: 'array', items: { type: 'string', maxLength: 20 }, maxItems: 20 },
                colours_offered: { type: 'array', items: { type: 'string', maxLength: 30 }, maxItems: 20 },
                external_research_findings: {
                    type: 'array',
                    maxItems: 8,
                    items: {
                        type: 'object',
                        required: ['source', 'finding'],
                        properties: {
                            source: { type: 'string' },
                            research_date: ISO_DATE_SCHEMA,
                            finding: { type: 'string' },
                            online_retail_avg_rupees: { type: 'number', minimum: 1 },
                            wholesale_low_rupees: { type: 'number', minimum: 1 },
                            wholesale_high_rupees: { type: 'number', minimum: 1 },
                        },
                    },
                },
                run_web_search: { type: 'boolean', description: 'Use server search adapter if TAVILY_API_KEY or GEMINI_API_KEY is configured' },
            },
        },
        outputSchema: {
            type: 'object',
            required: ['verdict', 'confidence', 'recommendedQuantity', 'financials', 'evidence', 'missingInformation'],
            properties: {
                verdict: { type: 'string', enum: ['BUY', 'BUY_SMALL_QUANTITY', 'NEGOTIATE', 'REJECT', 'INVESTIGATE_FURTHER'] },
                confidence: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'] },
                recommendedQuantity: { type: 'integer' },
                recommendedSizeDistribution: { type: 'array' },
                financials: { type: 'object' },
            },
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
    },
    {
        name: 'analyze_supplier_quotation',
        description:
            'Extract line terms from pasted supplier quotation text / WhatsApp message / invoice extract (qty, rate, GST, freight, MOQ, credit, GSM/fabric, sizes, colours) and evaluate against past Zain purchases, local Nileshwar climate/season, and 3-scenario profitability.',
        inputSchema: {
            type: 'object',
            required: ['quotation_text'],
            additionalProperties: false,
            properties: {
                quotation_text: { type: 'string', minLength: 5, maxLength: 4000 },
                product_name: { type: 'string', maxLength: 140 },
                category: { type: 'string', maxLength: 80 },
                proposed_qty: { type: 'integer', minimum: 1, maximum: 5000 },
                unit_cost_rupees: { type: 'number', minimum: 1, maximum: 200000 },
                proposed_selling_price_rupees: { type: 'number', minimum: 1, maximum: 200000 },
                external_research_findings: { type: 'array', maxItems: 8, items: { type: 'object' } },
                run_web_search: { type: 'boolean' },
            },
        },
        outputSchema: {
            type: 'object',
            properties: {
                verdict: { type: 'string' },
                confidence: { type: 'string' },
                negotiationTargets: { type: 'array' },
                benchmarkVsPastPurchases: { type: 'object' },
            },
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
    },
    {
        name: 'allocate_buying_budget',
        description:
            'Allocate an owner-confirmed rupee budget across urgent fast-mover core size restocks and optional new trial items, preserving a safety cash reserve buffer, capping overstocked categories, and excluding declining or unpriced SKUs.',
        inputSchema: {
            type: 'object',
            required: ['confirmed_budget_rupees'],
            additionalProperties: false,
            properties: {
                confirmed_budget_rupees: { type: 'number', minimum: 500, maximum: 10000000 },
                reserve_buffer_percent: { type: 'number', minimum: 0, maximum: 40 },
                max_category_share_percent: { type: 'number', minimum: 25, maximum: 100 },
                proposed_trials: {
                    type: 'array',
                    maxItems: 10,
                    items: {
                        type: 'object',
                        required: ['name', 'unit_cost_rupees'],
                        properties: {
                            name: { type: 'string' },
                            category: { type: 'string' },
                            qty: { type: 'integer', minimum: 1, maximum: 500 },
                            unit_cost_rupees: { type: 'number', minimum: 1 },
                            selling_price_rupees: { type: 'number', minimum: 1 },
                        },
                    },
                },
            },
        },
        outputSchema: {
            type: 'object',
            properties: {
                hasValidBudget: { type: 'boolean' },
                allocatedTotalPaise: { type: 'number' },
                reserveBufferPaise: { type: ['number', 'null'] },
                allocations: { type: 'array' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_inventory_ageing_and_health',
        description:
            'Inspect stock ageing cohorts (0-30d, 31-60d, 61-90d, 90d+ dead risk), category capital concentration, 28d demand trends, declining SKUs held back from automatic reorder, missing core sizes, and broken size-curve leftovers.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                category: { type: 'string', maxLength: 80 },
            },
        },
        outputSchema: {
            type: 'object',
            properties: {
                generatedForDate: { type: 'string' },
                totalActiveUnits: { type: 'number' },
                totalActiveSkus: { type: 'number' },
                totalRetailValuePaise: { type: 'number' },
                totalCostValuePaise: { type: ['number', 'null'] },
                ageingCohorts: { type: 'array' },
                categories: { type: 'array' },
                sizeCurveGaps: { type: 'array' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_management_review',
        description:
            'Generate a structured DAILY, WEEKLY, or MONTHLY store management review with prior-period comparisons, net sales, discounts, refunds, ageing/dead stock risk, supplier dues, live Nileshwar Kerala weather & festival calendar outlook, and prioritized actions.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                period: { type: 'string', enum: ['DAILY', 'WEEKLY', 'MONTHLY'] },
                reference_date: ISO_DATE_SCHEMA,
            },
        },
        outputSchema: {
            type: 'object',
            properties: {
                period: { type: 'string', enum: ['DAILY', 'WEEKLY', 'MONTHLY'] },
                windowLabel: { type: 'string' },
                performance: { type: 'object' },
                inventoryHealth: { type: 'object' },
            },
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
    },
    {
        name: 'audit_data_confidence_and_mapping',
        description:
            "Audit Zain POS data quality and provenance: VERIFIED vs ESTIMATED vs UNKNOWN purchase cost coverage, audited tracking vs legacy barcodes, simplified 'Color' audit compliance, unmapped historical bills, and Shop PC sync freshness.",
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: {
            type: 'object',
            properties: {
                activeSkus: { type: 'number' },
                stockAuditCoverage: { type: 'object' },
                costConfidenceCoverage: { type: ['object', 'null'] },
                colorWorkflowCoverage: { type: 'object' },
                salesMapping: { type: 'object' },
                syncFreshness: { type: 'object' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_restock_recommendations',
        description:
            'List fast-selling items and sizes gated as safe to reorder (excluding declining or high-return SKUs), with 28-day velocity, days cover, reorder qty, estimated budget, and last supplier.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 100 },
                urgency: { type: 'string', enum: ['ALL', 'CRITICAL', 'SOON', 'WATCH'] },
                limit: { type: 'integer', minimum: 1, maximum: 60 },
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
            additionalProperties: false,
            properties: {
                issue_type: { type: 'string', enum: ['ALL', 'DEAD_STOCK', 'SLOW_MOVING', 'BROKEN_SIZE_RUN', 'HIGH_RETURNS'] },
                search: { type: 'string', maxLength: 100 },
                limit: { type: 'integer', minimum: 1, maximum: 60 },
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
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 100 },
                variant_id: { type: 'string', maxLength: 80 },
                proposed_discount_percent: { type: 'number', minimum: 1, maximum: 80 },
                limit: { type: 'integer', minimum: 1, maximum: 40 },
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
            'Inspect active catalogue categories, price ranges, size availability, top anonymized demand gaps, and proactive never-stocked-before ideas. Use get_whatsapp_and_social_activity for full WA/Instagram logs.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 100 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_sales_and_social_summary',
        description:
            'Get detailed POS sales summary by exact IST calendar date range (start_date / end_date) or last N days (max 366), with optional previous period/month comparison, deduplicated top sellers, category/size/payment-mode/staff breakdowns, returns/exchanges, GST, estimated margin, and social queue summary.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                days: { type: 'integer', minimum: 1, maximum: 366 },
                start_date: ISO_DATE_SCHEMA,
                end_date: ISO_DATE_SCHEMA,
                compare_previous: { type: 'boolean' },
                include_historical: { type: 'boolean' },
                category: { type: 'string', maxLength: 80 },
                top_limit: { type: 'integer', minimum: 1, maximum: 100 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'search_products_and_stock',
        description:
            'Search every product and variant in the POS catalogue by name, category, garment profile (fabric, brand, collar), barcode, SKU, size, color, price range, or stock level with pagination.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 100 },
                category: { type: 'string', maxLength: 80 },
                size: { type: 'string', maxLength: 30 },
                stock_status: { type: 'string', enum: ['ALL', 'IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'INACTIVE'] },
                min_price: { type: 'number', minimum: 0 },
                max_price: { type: 'number', minimum: 0 },
                limit: { type: 'integer', minimum: 1, maximum: 150 },
                offset: { type: 'integer', minimum: 0, maximum: 2000 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_bills_and_returns',
        description:
            'Inspect individual POS bills, refunds, exchanges, voided bills, high-discount bills, and staff billing history (customer phones masked to last 4 digits).',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                bill_no: { type: 'string', maxLength: 60 },
                customer: { type: 'string', maxLength: 80 },
                staff: { type: 'string', maxLength: 60 },
                payment_mode: { type: 'string', enum: ['ALL', 'CASH', 'UPI', 'CARD'] },
                type: { type: 'string', enum: ['ALL', 'SALES', 'REFUNDS', 'EXCHANGES', 'VOIDED', 'HIGH_DISCOUNT'] },
                start_date: ISO_DATE_SCHEMA,
                end_date: ISO_DATE_SCHEMA,
                days: { type: 'integer', minimum: 1, maximum: 366 },
                include_historical: { type: 'boolean' },
                limit: { type: 'integer', minimum: 1, maximum: 100 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_customers_and_history',
        description:
            'Search customers, repeat buyers, GSTIN buyers, lifetime spend, visit counts, favorite categories, active credit notes, and recent bills (phones masked to last 4 digits).',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 80 },
                sort: { type: 'string', enum: ['TOP_SPEND', 'MOST_VISITS', 'RECENT'] },
                min_visits: { type: 'integer', minimum: 0, maximum: 500 },
                limit: { type: 'integer', minimum: 1, maximum: 100 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_cash_drawer_and_expenses',
        description:
            'Inspect daily open/closed cash registers, opening float, expected vs actual closing cash variance, cash-in/cash-out entries, and categorized shop expenses.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                date: ISO_DATE_SCHEMA,
                start_date: ISO_DATE_SCHEMA,
                end_date: ISO_DATE_SCHEMA,
                days: { type: 'integer', minimum: 1, maximum: 120 },
                status: { type: 'string', enum: ['ALL', 'OPEN', 'CLOSED'] },
                tx_category: { type: 'string', enum: ['ALL', 'OWNER_WITHDRAWAL', 'FREIGHT', 'MUNICIPALITY', 'EXPENSE', 'CHANGE_FLOAT', 'TOP_UP'] },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_inventory_movements_and_activity',
        description:
            'Inspect stock movement ledger, POS Audit/Activity Logs, and unread notifications/security alerts.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                view: { type: 'string', enum: ['ALL', 'MOVEMENTS', 'AUDIT', 'ALERTS'] },
                search: { type: 'string', maxLength: 80 },
                movement_type: { type: 'string', enum: ['ALL', 'IN', 'OUT', 'ADJUSTMENT', 'REFUND', 'EXCHANGE_OUT', 'EXCHANGE_RETURN'] },
                start_date: ISO_DATE_SCHEMA,
                end_date: ISO_DATE_SCHEMA,
                days: { type: 'integer', minimum: 1, maximum: 90 },
                limit: { type: 'integer', minimum: 1, maximum: 100 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_suppliers_purchases_and_credits',
        description:
            'Inspect Shop PC suppliers (with payment terms, lead time, MOQ), recent purchase invoices + landed line costs, unpaid supplier dues, and active Store Credit Notes.',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 80 },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'get_whatsapp_and_social_activity',
        description:
            'Inspect WhatsApp inbound customer inquiries, WhatsApp campaigns, Social Auto-Post queue, Instagram comment inquiries, and AI social strategy snapshots (phones masked to last 4 digits).',
        inputSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                search: { type: 'string', maxLength: 80 },
                limit: { type: 'integer', minimum: 1, maximum: 60 },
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
            additionalProperties: false,
            required: ['variant_id', 'new_selling_price_rupees', 'reason'],
            properties: {
                variant_id: { type: 'string' },
                new_selling_price_rupees: { type: 'number', exclusiveMinimum: 0 },
                reason: { type: 'string', maxLength: 200 },
                operation_id: { type: 'string', maxLength: 80 },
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
            additionalProperties: false,
            required: ['variant_id', 'reason'],
            properties: {
                variant_id: { type: 'string' },
                reason: { type: 'string', maxLength: 200 },
                operation_id: { type: 'string', maxLength: 80 },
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

function validateMcpArgs(args: Record<string, any>): string | null {
    for (const dateField of ['date', 'start_date', 'end_date', 'reference_date']) {
        const v = args?.[dateField];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim())) {
                return `Invalid ${dateField}: "${v}". Must use YYYY-MM-DD format.`;
            }
        }
    }
    for (const numField of ['proposed_qty', 'moq', 'unit_cost_rupees', 'proposed_selling_price_rupees', 'mrp_rupees', 'confirmed_budget_rupees']) {
        const v = args?.[numField];
        if (v !== undefined && v !== null && (!Number.isFinite(Number(v)) || Number(v) <= 0)) {
            return `Invalid ${numField}: must be a positive number.`;
        }
    }
    if (args?.days !== undefined && args?.days !== null) {
        const d = Number(args.days);
        if (!Number.isFinite(d) || d < 1 || d > 366) return 'Invalid days: must be between 1 and 366.';
    }
    return null;
}

export async function callMcpTool(
    prisma: PrismaClient,
    actor: User,
    scope: string,
    toolName: string,
    args: Record<string, any> = {}
): Promise<{ text: string; structured: any; isError?: boolean }> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const hasActionsScope = scope.split(/\s+/).includes('mcp:actions');

    const validationErr = validateMcpArgs(args);
    if (validationErr) {
        return { text: validationErr, structured: undefined, isError: true };
    }

    if (toolName === 'get_daily_manager_brief') {
        const overview = await getCloudManagerOverview(prisma, actor);
        const r = overview.report;
        const compactCohorts = (r.inventoryIntelligence?.ageingCohorts || []).map((c: any) => ({
            bucket: c.bucket,
            label: c.label,
            totalUnits: c.totalUnits,
            retailValuePaise: c.retailValuePaise,
            ...(canCost ? { costValuePaise: c.costValuePaise } : {}),
        }));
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

        return {
            text: lines.join('\n'),
            structured: {
                basis: r.sourceBasis,
                syncedAt: overview.syncedAt,
                throughDate: r.throughDate,
                headlineBrief: r.headlineBrief,
                costAccessGranted: canCost,
                kpis: r.kpis,
                topActions: r.topActions || [],
                topRestockPreview: (r.restockPlan || []).slice(0, 8),
                topSlowPreview: (r.stopAndClearance || []).slice(0, 8),
                storeHealthPreview: (r.storeHealth || []).slice(0, 6),
                ageingSummary: compactCohorts,
                proactiveIdeasPreview: (r.proactiveIdeas || []).slice(0, 6),
                pendingDirectivesCount: (overview.directives || []).filter((d: any) => d.status === 'PENDING_DESKTOP').length,
            },
        };
    }

    if (toolName === 'evaluate_purchase_decision') {
        return handleEvaluatePurchaseDecision(prisma, actor, args);
    }
    if (toolName === 'analyze_supplier_quotation') {
        return handleAnalyzeSupplierQuotation(prisma, actor, args);
    }
    if (toolName === 'allocate_buying_budget') {
        return handleAllocateBuyingBudget(prisma, actor, args);
    }
    if (toolName === 'get_inventory_ageing_and_health') {
        return handleInventoryAgeingAndHealth(prisma, actor, args);
    }
    if (toolName === 'get_management_review') {
        return handleManagementReview(prisma, actor, args);
    }
    if (toolName === 'audit_data_confidence_and_mapping') {
        return handleAuditDataConfidenceAndMapping(prisma, actor);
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
            `Anonymized Buyer Demand Snippets (${anonymizedInquiries.length} recent — call get_whatsapp_and_social_activity for full logs):`,
            ...(anonymizedInquiries.slice(0, 5).map((txt) => `- "${txt}"`) || ['- None']),
            ``,
            `Current Proactive New-Product Pitches:`,
            ...ideas.map((i: any) => `- [${i.status}] ${i.title} (${i.category}) — ${i.whyNow}`),
        ];

        return {
            text: lines.join('\n'),
            structured: { categories, anonymizedInquiries: anonymizedInquiries.slice(0, 10), proactiveIdeas: ideas },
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

        const requestedOpId =
            typeof args.operation_id === 'string' && args.operation_id.trim()
                ? args.operation_id.trim().slice(0, 80)
                : '';
        if (requestedOpId) {
            const existingOp = await (prisma as any).managerDirective
                .findUnique?.({ where: { operationId: requestedOpId } })
                .catch(() => null);
            if (existingOp) {
                return {
                    text: `Already queued (idempotent): ${maskPhonesInText(existingOp.summary)}. Status: ${existingOp.status}.`,
                    structured: {
                        directiveId: existingOp.id,
                        operationId: requestedOpId,
                        status: existingOp.status,
                        summary: maskPhonesInText(existingOp.summary),
                        idempotentReplay: true,
                    },
                };
            }
        }

        const operationId = requestedOpId || crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        const preconditionJson = JSON.stringify({
            expectedIsActive: Boolean(variant.isActive),
            expectedSellingPriceRupees: Number(variant.sellingPrice),
            expectedMrpRupees: Number(variant.mrp),
            expectedCostPriceRupees: Number(variant.costPrice || 0),
        });
        const summary = maskPhonesInText(
            `Change "${variant.product.name}${variant.size ? ` (${variant.size})` : ''}" price to ₹${newPrice}`
        );
        const directive = await prisma.managerDirective.create({
            data: {
                shopId: getShopId(),
                operationId,
                actionType: 'APPLY_SAFE_PRICE',
                summary,
                payloadJson: JSON.stringify({
                    type: 'APPLY_SAFE_PRICE',
                    variantId,
                    newSellingPriceRupees: newPrice,
                    reason,
                    operationId,
                }),
                preconditionJson,
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: `${actor.name || actor.username} (via Phone AI MCP)`,
                approvedById: actor.id,
                approvedAt: new Date(),
                expiresAt,
            } as any,
        });
        await prisma.auditLog.create({
            data: { action: 'MCP_MANAGER_APPLY_SAFE_PRICE', details: `${summary} · ${reason}`, userId: actor.id },
        });

        return {
            text: `Queued for Shop PC: ${summary}. It will apply on the counter PC at the next Cloud Sync.`,
            structured: { directiveId: directive.id, operationId, status: directive.status, summary, expiresAt: expiresAt.toISOString() },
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

        const requestedOpId =
            typeof args.operation_id === 'string' && args.operation_id.trim()
                ? args.operation_id.trim().slice(0, 80)
                : '';
        if (requestedOpId) {
            const existingOp = await (prisma as any).managerDirective
                .findUnique?.({ where: { operationId: requestedOpId } })
                .catch(() => null);
            if (existingOp) {
                return {
                    text: `Already queued (idempotent): ${maskPhonesInText(existingOp.summary)}. Status: ${existingOp.status}.`,
                    structured: {
                        directiveId: existingOp.id,
                        operationId: requestedOpId,
                        status: existingOp.status,
                        summary: maskPhonesInText(existingOp.summary),
                        idempotentReplay: true,
                    },
                };
            }
        }

        const operationId = requestedOpId || crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        const preconditionJson = JSON.stringify({
            expectedIsActive: Boolean(variant.isActive),
            expectedSellingPriceRupees: Number(variant.sellingPrice),
            expectedMrpRupees: Number(variant.mrp),
        });
        const summary = maskPhonesInText(`Stop & deactivate "${variant.product.name}${variant.size ? ` (${variant.size})` : ''}"`);
        const directive = await prisma.managerDirective.create({
            data: {
                shopId: getShopId(),
                operationId,
                actionType: 'DEACTIVATE_VARIANT',
                summary,
                payloadJson: JSON.stringify({ type: 'DEACTIVATE_VARIANT', variantId, reason, operationId }),
                preconditionJson,
                status: 'PENDING_DESKTOP',
                requestedById: actor.id,
                requestedByName: `${actor.name || actor.username} (via Phone AI MCP)`,
                approvedById: actor.id,
                approvedAt: new Date(),
                expiresAt,
            } as any,
        });
        await prisma.auditLog.create({
            data: { action: 'MCP_MANAGER_DEACTIVATE_VARIANT', details: `${summary} · ${reason}`, userId: actor.id },
        });

        return {
            text: `Queued for Shop PC: ${summary}. It will deactivate on the counter PC at the next Cloud Sync.`,
            structured: { directiveId: directive.id, operationId, status: directive.status, summary, expiresAt: expiresAt.toISOString() },
        };
    }

    if (toolName === 'save_or_dismiss_store_idea') {
        if (!hasActionsScope) {
            return { text: 'Action denied: this AI connection only has read permission (mcp:read). Reconnect with action approval enabled.', structured: undefined, isError: true };
        }
        const ideaId = String(args.idea_id || '').trim();
        const status = String(args.status || '').toUpperCase();
        if (!ideaId || !['NEW', 'SAVED', 'DISMISSED'].includes(status)) {
            return { text: 'Provide a valid idea_id and status (NEW, SAVED, DISMISSED).', structured: undefined, isError: true };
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
        await prisma.auditLog.create({
            data: {
                action: 'MCP_MANAGER_IDEA_STATUS',
                details: `Idea ${ideaId} marked ${status}`,
                userId: actor.id,
            },
        });
        invalidateCloudOverviewCache();
        return { text: `Saved idea "${args.title || ideaId}" as ${status}.`, structured: { ideaId, status } };
    }

    return { text: `Unknown tool: ${toolName}`, structured: {}, isError: true };
}
