import { PrismaClient, User } from '@prisma/client';
import {
    allocateCloudBuyingBudget,
    auditCloudDataConfidence,
    evaluateCloudPurchaseDecision,
    getCloudInventoryIntelligence,
    getCloudManagementReview,
    getCloudManagerOverview,
} from './managerCloud';
import { fmtRs, fmtRsFromPaise } from './mcpHelpers';
import type { McpToolResult } from './mcpPosTools';

const formatRupees = (paise: number | null | undefined) =>
    paise == null ? 'unavailable' : fmtRsFromPaise(paise);

function parsePositiveRupees(val: unknown): number | null {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

function normalizeClientBenchmarks(raw: unknown): any[] {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 8).map((item: any) => ({
        source: String(item?.source || 'MCP Client Web Research'),
        researchDate: String(item?.research_date || item?.researchDate || new Date().toISOString().slice(0, 10)),
        finding: String(item?.finding || ''),
        onlineRetailAvgPaise: parsePositiveRupees(item?.online_retail_avg_rupees ?? item?.onlineRetailAvgRupees),
        wholesaleLowPaise: parsePositiveRupees(item?.wholesale_low_rupees ?? item?.wholesaleLowRupees),
        wholesaleHighPaise: parsePositiveRupees(item?.wholesale_high_rupees ?? item?.wholesaleHighRupees),
    }));
}

function formatPurchaseDecisionReply(res: Awaited<ReturnType<typeof evaluateCloudPurchaseDecision>>, canCost: boolean): McpToolResult {
    const scLines =
        canCost && res.financials.scenarios.length
            ? res.financials.scenarios.map((s) => `  • [${s.scenario}] ${s.summary}`)
            : [];
    const lines = [
        `Zain Gents Palace — Purchase Decision: **${res.verdict}** (Confidence: ${res.confidence})`,
        `Product: ${res.productName} | Category: ${res.categoryName}`,
        `Recommended Qty: ${res.recommendedQuantity} pcs${
            canCost && res.expectedInvestmentPaise != null ? ` | Est. Capital Needed: ${formatRupees(res.expectedInvestmentPaise)}` : ''
        }`,
        res.estimatedSellingPricePaise != null ? `Proposed Selling Price: ${formatRupees(res.estimatedSellingPricePaise)}` : '',
        canCost && res.financials.costKnown && res.financials.sellingPriceKnown
            ? `Financials [CALCULATED]: Cash Landed Cost ${formatRupees(res.financials.cashLandedCostPerPiecePaise)}/pc | Net Margin ${
                  res.financials.grossMarginPercent
              }% | Break-even: ${res.financials.breakEvenUnits ?? 'Exceeds lot'} pcs`
            : `Financials: ${res.financials.missingInformation[0] || 'Cost/price restricted or missing — exact profit omitted.'}`,
        res.potentialGrossProfitRangePaise
            ? `Profit Range (Pessimistic → Expected → Optimistic): ${formatRupees(
                  res.potentialGrossProfitRangePaise.pessimisticPaise
              )} → ${formatRupees(res.potentialGrossProfitRangePaise.expectedPaise)} → ${formatRupees(
                  res.potentialGrossProfitRangePaise.optimisticPaise
              )}`
            : '',
        ...(scLines.length ? ['3-Scenario Projection:', ...scLines] : []),
        res.recommendedSizeDistribution.length
            ? `Size Split: ${res.recommendedSizeDistribution
                  .map((s) => `${s.size}: ${s.recommendedQty} pcs (${s.sharePercent}%, ${s.basis})`)
                  .join(' | ')}`
            : '',
        `Colour Guidance (${res.colourGuidance.basis}): ${res.colourGuidance.recommendation}`,
        res.seasonalContext
            ? `Nileshwar Climate & Season (${res.seasonalContext.weather.regime}, ${res.seasonalContext.weather.source}): ${res.seasonalContext.weather.summary}`
            : '',
        `Past Purchase Benchmark: ${res.benchmarkVsPastPurchases.summary}`,
        res.localMarketContextNote ? res.localMarketContextNote : '',
        ...(res.negotiationTargets.length ? ['Negotiation Levers:', ...res.negotiationTargets.map((n) => `  • ${n}`)] : []),
        ...(res.risks.length ? ['Key Risks:', ...res.risks.map((r) => `  • ${r}`)] : []),
        ...(res.evidence.length ? ['Evidence & Provenance:', ...res.evidence.map((e) => `  • [${e.tag}] ${e.detail}`)] : []),
        ...(res.missingInformation.length ? ['Missing / Unverified Data:', ...res.missingInformation.map((m) => `  • [UNKNOWN] ${m}`)] : []),
        `Recommended Next Action: ${res.recommendedNextAction}`,
    ].filter(Boolean);

    return {
        text: lines.join('\n'),
        structured: res,
    };
}

export async function handleEvaluatePurchaseDecision(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const productName = String(args.product_name || '').trim();
    if (!productName) {
        return { text: 'product_name is required to evaluate a purchase.', structured: undefined, isError: true };
    }
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);

    const res = await evaluateCloudPurchaseDecision(prisma, actor, {
        productName,
        categoryName: args.category ? String(args.category).trim() : null,
        brand: args.brand ? String(args.brand).trim() : null,
        fabric: args.fabric ? String(args.fabric).trim() : null,
        gsm: args.gsm != null ? Number(args.gsm) : null,
        proposedQty: args.proposed_qty != null ? Number(args.proposed_qty) : null,
        moq: args.moq != null ? Number(args.moq) : null,
        unitCostPaise: parsePositiveRupees(args.unit_cost_rupees),
        inputGstPercent: args.gst_percent != null ? Number(args.gst_percent) : null,
        gstMode: String(args.gst_mode || '').toUpperCase() === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE',
        gstCreditEligible: Boolean(args.gst_credit_eligible),
        freightTotalPaise: parsePositiveRupees(args.freight_rupees) ?? 0,
        proposedSellingPricePaise: parsePositiveRupees(args.proposed_selling_price_rupees),
        mrpPaise: parsePositiveRupees(args.mrp_rupees),
        paymentTerms: args.payment_terms ? String(args.payment_terms).trim() : null,
        deliveryDays: args.delivery_days != null ? Number(args.delivery_days) : null,
        sizesOffered: Array.isArray(args.sizes_offered) ? args.sizes_offered.map(String) : undefined,
        coloursOffered: Array.isArray(args.colours_offered) ? args.colours_offered.map(String) : undefined,
        externalBenchmarks: normalizeClientBenchmarks(args.external_research_findings),
        runWebResearch: Boolean(args.run_web_search),
        skipLiveExternal: Boolean(args._skip_live_external),
    });

    return formatPurchaseDecisionReply(res, canCost);
}

export async function handleAnalyzeSupplierQuotation(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const quotationText = String(args.quotation_text || '').trim();
    if (!quotationText || quotationText.length < 5) {
        return { text: 'Provide quotation_text extracted from the supplier message, photo, or invoice.', structured: undefined, isError: true };
    }
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);

    const res = await evaluateCloudPurchaseDecision(prisma, actor, {
        productName: String(args.product_name || quotationText.split(/\r?\n/)[0].slice(0, 80)).trim(),
        categoryName: args.category ? String(args.category).trim() : null,
        proposedQty: args.proposed_qty != null ? Number(args.proposed_qty) : undefined,
        unitCostPaise: parsePositiveRupees(args.unit_cost_rupees) ?? undefined,
        proposedSellingPricePaise: parsePositiveRupees(args.proposed_selling_price_rupees) ?? undefined,
        quotationText,
        externalBenchmarks: normalizeClientBenchmarks(args.external_research_findings),
        runWebResearch: Boolean(args.run_web_search),
        skipLiveExternal: Boolean(args._skip_live_external),
    });

    return formatPurchaseDecisionReply(res, canCost);
}

export async function handleAllocateBuyingBudget(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const budgetRupees = Number(args.confirmed_budget_rupees);
    if (!Number.isFinite(budgetRupees) || budgetRupees <= 0) {
        return {
            text: 'Provide a positive owner-confirmed confirmed_budget_rupees amount (e.g. 50000). Never assume cash on hand without confirmation.',
            structured: undefined,
            isError: true,
        };
    }

    const trials = Array.isArray(args.proposed_trials)
        ? args.proposed_trials.slice(0, 10).map((t: any, idx: number) => ({
              id: `mcp-trial-${idx}`,
              title: String(t?.name || `New Trial ${idx + 1}`),
              category: String(t?.category || 'New Arrivals'),
              suggestedQty: Math.max(1, Math.round(Number(t?.qty || 12))),
              unitCostPaise: parsePositiveRupees(t?.unit_cost_rupees),
              sellingPricePaise: parsePositiveRupees(t?.selling_price_rupees),
              priorityBoost: Number(t?.priority_boost || 5),
          }))
        : undefined;

    const alloc = await allocateCloudBuyingBudget(prisma, actor, {
        confirmedBudgetPaise: Math.round(budgetRupees * 100),
        reserveBufferPercent: args.reserve_buffer_percent != null ? Number(args.reserve_buffer_percent) : undefined,
        maxSingleCategorySharePercent:
            args.max_category_share_percent != null ? Number(args.max_category_share_percent) : undefined,
        trialCandidates: trials,
    });

    if (!alloc.hasValidBudget) {
        return {
            text: alloc.warnings.join('\n') || 'Could not allocate buying budget (cost permission or valid budget required).',
            structured: alloc,
            isError: false,
        };
    }

    const lines = [
        `Buying Budget Plan for Confirmed ${formatRupees(alloc.confirmedBudgetPaise)}:`,
        `- Safety Reserve Held: ${formatRupees(alloc.reserveBufferPaise)} | Investable Pool: ${formatRupees(alloc.investableBudgetPaise)}`,
        `- Allocated Capital: ${formatRupees(alloc.allocatedTotalPaise)} | Unallocated Buffer Left: ${formatRupees(alloc.remainingUnallocatedPaise)}`,
        ``,
        `Recommended Purchases (${alloc.allocations.length}):`,
        ...(alloc.allocations.length
            ? alloc.allocations.map(
                  (a) =>
                      `• [${a.kind}] ${a.name}${a.size ? ` (${a.size})` : ''} · ${a.category} · ${a.qty} pcs @ ${formatRupees(
                          a.unitCostPaise
                      )} = ${formatRupees(a.allocatedPaise)} [${a.costConfidence}] — ${a.reason}`
              )
            : ['- No priced items met reorder & confidence guardrails.']),
        alloc.categoryBreakdown.length
            ? `\nCategory Split:\n` +
              alloc.categoryBreakdown
                  .map((c) => `- ${c.category}: ${formatRupees(c.allocatedPaise)} (${c.shareOfBudgetPercent}%, ${c.totalUnits} pcs)`)
                  .join('\n')
            : '',
        alloc.deferredOrSkipped.length
            ? `\nSkipped / Held Items (${alloc.deferredOrSkipped.length}):\n` +
              alloc.deferredOrSkipped.slice(0, 12).map((d) => `- ${d.name}${d.size ? ` (${d.size})` : ''}: ${d.reason}`).join('\n')
            : '',
        ...alloc.warnings.map((w) => `Warning: ${w}`),
    ].filter(Boolean);

    return { text: lines.join('\n'), structured: alloc };
}

export async function handleInventoryAgeingAndHealth(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const catFilter = String(args.category || '').trim().toLowerCase();
    const intel = await getCloudInventoryIntelligence(prisma, actor);
    const filteredCats = (intel.categories || []).filter((c) =>
        catFilter ? c.categoryName.toLowerCase().includes(catFilter) : true
    );

    const lines = [
        `Inventory Ageing & Category Health (as of ${intel.generatedForDate}):`,
        `- Active Inventory: ${intel.totalActiveUnits} pcs across ${intel.totalActiveSkus} SKUs | Retail Value ${formatRupees(
            intel.totalRetailValuePaise
        )}${canCost ? ` | Known Cost Value ${formatRupees(intel.totalCostValuePaise)}` : ''}`,
        ``,
        `Ageing Cohorts:`,
        ...intel.ageingCohorts.map(
            (c) =>
                `- ${c.label}: ${c.totalUnits} pcs (${c.skuCount} SKUs) · Retail ${formatRupees(c.retailValuePaise)}${
                    canCost && c.costValuePaise != null ? ` · Cost ${formatRupees(c.costValuePaise)}` : ''
                }${c.unknownCostUnits > 0 ? ` (${c.unknownCostUnits} pcs cost unknown)` : ''}`
        ),
        ``,
        `Category Health & Size Curves (${filteredCats.length}):`,
        ...filteredCats.slice(0, 15).map(
            (c) =>
                `- ${c.categoryName} [${c.healthTag}]: ${c.totalUnits} pcs (${c.capitalSharePercent}% capital share) · Sold 28d: ${c.sold28Units}${
                    c.trendPercent != null ? ` (${c.trendPercent >= 0 ? '+' : ''}${c.trendPercent}% vs prev 28d)` : ''
                } · Dead Stock: ${c.deadSharePercent}%${
                    c.missingCoreSizes.length ? ` · Missing Core Sizes: ${c.missingCoreSizes.join(', ')}` : ''
                }`
        ),
        intel.decliningItems.length
            ? `\nDeclining Demand SKUs Held from Reorder (${intel.decliningItems.length}):\n` +
              intel.decliningItems
                  .slice(0, 10)
                  .map((d) => `- ${d.productName}${d.size ? ` (${d.size})` : ''}: dropped ${d.dropPercent}% (${d.prev28Units} → ${d.net28Units}), ${d.stock} pcs in stock`)
                  .join('\n')
            : '',
        intel.sizeCurveGaps.length
            ? `\nBroken Size Curves (${intel.sizeCurveGaps.length}):\n` + intel.sizeCurveGaps.slice(0, 8).map((g) => `- ${g.summary}`).join('\n')
            : '',
    ].filter(Boolean);

    return {
        text: lines.join('\n'),
        structured: {
            ...intel,
            categories: filteredCats,
        },
    };
}

export async function handleManagementReview(
    prisma: PrismaClient,
    actor: User,
    args: Record<string, any>
): Promise<McpToolResult> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const periodRaw = String(args.period || 'WEEKLY').toUpperCase();
    if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(periodRaw)) {
        return { text: 'Invalid period. Choose DAILY, WEEKLY, or MONTHLY.', structured: undefined, isError: true };
    }

    const review = await getCloudManagementReview(prisma, actor, {
        period: periodRaw as 'DAILY' | 'WEEKLY' | 'MONTHLY',
        referenceDate: args.reference_date ? String(args.reference_date) : undefined,
        skipLiveExternal: Boolean(args._skip_live_external),
    });

    const p = review.performance;
    const h = review.inventoryHealth;
    const lines = [
        `Zain Gents Palace — ${review.period} Retail Management Review (${review.windowLabel})`,
        `Basis: ${review.sourceBasis}${review.syncedAt ? ` · Shop PC Snapshot: ${review.syncedAt.slice(0, 16)}` : ''}`,
        ``,
        `Sales & Comparisons (vs ${review.comparisonWindowLabel}):`,
        `- Gross Billed Sales: ${formatRupees(p.revenuePaise)} (${p.billsCount} bills, ${p.unitsSold} pcs)${
            p.revenueChangePercent != null ? ` · ${p.revenueChangePercent >= 0 ? '+' : ''}${p.revenueChangePercent}% vs prior period` : ''
        }`,
        `- Net After Refunds: ${formatRupees(p.netAfterRefundsPaise)} · Avg Bill: ${formatRupees(p.avgBillPaise)} · Discounts Given: ${formatRupees(
            p.discountsGivenPaise
        )}`,
        ``,
        `Stock & Cash Health:`,
        `- Urgent Restocks: ${h.restockShortagesCount}${canCost ? ` (Est. budget ${formatRupees(h.estimatedRestockBudgetPaise)})` : ''}`,
        `- Dead/Slow SKUs: ${h.deadOrSlowCount}${canCost ? ` (Locked cash ${formatRupees(h.cashLockedInSlowStockPaise)})` : ''} · Aged 90d+ pcs: ${h.aged90PlusUnits}`,
        `- Declining SKUs Held: ${h.decliningSkusCount} · Broken Size Curves: ${h.sizeCurveGapsCount}`,
        canCost && review.unpaidSupplierDuePaise != null ? `- Unpaid Supplier Dues: ${formatRupees(review.unpaidSupplierDuePaise)}` : '',
        ``,
        `Nileshwar Seasonal Outlook:`,
        `- ${review.nileshwarSeasonalOutlook.weather.summary}`,
        ...review.nileshwarSeasonalOutlook.activeWindows.map((w) => `- Active Window: ${w.name}`),
        ``,
        `Consultant Action Priorities:`,
        ...(review.priorityChecklist.length ? review.priorityChecklist.map((c, idx) => `${idx + 1}. ${c}`) : ['- Operations look stable; continue routine stock audits.']),
    ].filter(Boolean);

    return { text: lines.join('\n'), structured: review };
}

export async function handleAuditDataConfidenceAndMapping(
    prisma: PrismaClient,
    actor: User
): Promise<McpToolResult> {
    const canCost = actor.role === 'ADMIN' || Boolean(actor.permViewCostPrice);
    const audit = await auditCloudDataConfidence(prisma, actor);
    const lines = [
        `Zain Gents Palace — Retail Data Confidence & Audit Diagnostics:`,
        `- Active Catalogue: ${audit.activeSkus} SKUs (${audit.preparedPendingSkus} prepared drafts pending activation, ${audit.garmentProfileSkus} with garment profiles)`,
        `- Stock Audit Tracking: ${audit.stockAuditCoverage.trackedCount} tracked (${audit.stockAuditCoverage.trackedPercent}%) vs ${audit.stockAuditCoverage.legacyCount} un-audited legacy`,
        canCost && audit.costConfidenceCoverage
            ? `- Cost Confidence: ${audit.costConfidenceCoverage.verifiedCount} VERIFIED (${audit.costConfidenceCoverage.verifiedPercent}%), ${audit.costConfidenceCoverage.estimatedCount} ESTIMATED/CATALOGUE, ${audit.costConfidenceCoverage.unknownCount} UNKNOWN (${audit.costConfidenceCoverage.unknownPercent}%)`
            : `- Cost Confidence: Hidden (requires View Cost Price permission)`,
        `- Colour Labeling: ${audit.colorWorkflowCoverage.specificNamedColorCount} specific named shades + ${audit.colorWorkflowCoverage.simplifiedColorValidCount} valid simplified 'Color' SKUs + ${audit.colorWorkflowCoverage.blankColorCount} blank`,
        `- Sales & Purchases Sync: ${audit.salesMapping.liveMappedBills} live bills, ${audit.salesMapping.historicalSummaryBills} historical summary bills, ${audit.salesMapping.syncedPurchaseInvoices} synced purchase invoices`,
        `- Sync Freshness: ${
            audit.syncFreshness.snapshotSyncedAt
                ? `${audit.syncFreshness.snapshotSyncedAt.slice(0, 19)} (${audit.syncFreshness.ageHours}h old${audit.syncFreshness.isStaleOver24h ? ' — STALE' : ''})`
                : 'No Shop PC snapshot uploaded yet'
        }`,
        ...audit.notes.map((n) => `• ${n}`),
    ];

    return { text: lines.join('\n'), structured: audit };
}
