import type {
    BudgetRestockCandidate,
    ManagerChatMessage,
    ProactiveIdea,
    StoreManagerReport,
} from '../src/types/manager';
import {
    allocateBuyingBudget,
    evaluatePurchaseDecision,
    parseSupplierQuoteText,
    toCostConfidenceTier,
} from '../src/lib/retailIntelligence';
import {
    buildClimatePriorFallback,
    evaluateGarmentSeasonalSuitability,
    getKeralaRetailSeasonContext,
} from '../src/lib/keralaSeasonality';

export const DEFAULT_MANAGER_GEMINI_MODEL = 'gemini-2.5-flash';

const EXCLUDED_MODEL_KEYWORDS = [
    'tts',
    'audio',
    'image',
    'live',
    'native',
    'robotics',
    'computer',
    'embedding',
    'aqa',
    'bisect',
];

function parseGeminiJson<T>(rawText: string): T {
    const trimmed = String(rawText || '').trim();
    const cleaned = trimmed
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
    return JSON.parse(cleaned) as T;
}

async function discoverFlashModels(apiKey: string, fetcher: typeof fetch = fetch): Promise<string[]> {
    try {
        const res = await fetcher(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
            fetcher === fetch ? { signal: AbortSignal.timeout(8000) } : undefined
        );
        if (!res.ok) return [];
        const data: any = await res.json().catch(() => ({}));
        const models: Array<{ name?: string; supportedGenerationMethods?: string[] }> = Array.isArray(data?.models)
            ? data.models
            : [];

        return models
            .filter((m) => {
                if (typeof m.name !== 'string') return false;
                const id = m.name.toLowerCase();
                if (!id.includes('flash') || id.includes('lite')) return false;
                if (EXCLUDED_MODEL_KEYWORDS.some((kw) => id.includes(kw))) return false;
                return Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent');
            })
            .map((m) => String(m.name).replace(/^models\//, ''))
            .sort((a, b) => {
                const aStable = !a.includes('exp') && !a.includes('latest');
                const bStable = !b.includes('exp') && !b.includes('latest');
                if (aStable !== bStable) return aStable ? -1 : 1;
                return b.localeCompare(a, undefined, { numeric: true });
            });
    } catch {
        return [];
    }
}

async function callGemini(
    apiKey: string,
    payload: Record<string, any>,
    fetcher: typeof fetch = fetch
): Promise<string> {
    const attempt = async (model: string) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetcher(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            ...(fetcher === fetch ? { signal: AbortSignal.timeout(15000) } : {}),
        });
        const data: any = await res.json().catch(() => ({}));
        return { res, data, model };
    };

    const tried = new Set<string>();
    const fallbacks = [DEFAULT_MANAGER_GEMINI_MODEL, 'gemini-2.0-flash', 'gemini-flash-latest'];
    let last = await attempt(fallbacks[0]);
    tried.add(fallbacks[0]);

    const retryable = (res: Response, data: any) => {
        if (res.ok) return false;
        const msg = String(data?.error?.message || '').toLowerCase();
        return (
            res.status === 404 ||
            res.status === 400 ||
            msg.includes('not found') ||
            msg.includes('not supported') ||
            msg.includes('deprecated') ||
            msg.includes('no longer available')
        );
    };

    if (retryable(last.res, last.data)) {
        const discovered = await discoverFlashModels(apiKey, fetcher);
        const candidates = Array.from(new Set([...discovered, ...fallbacks])).filter((m) => !tried.has(m));
        for (const candidate of candidates.slice(0, 3)) {
            tried.add(candidate);
            const next = await attempt(candidate);
            last = next;
            if (next.res.ok || !retryable(next.res, next.data)) break;
        }
    }

    if (!last.res.ok) {
        const msg = last.data?.error?.message || `Gemini HTTP ${last.res.status}`;
        throw new Error(`[${last.model}] ${msg}`);
    }

    const parts = last.data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p: any) => p?.text || '').join('\n').trim() : '';
    if (!text) throw new Error('Gemini returned an empty response.');
    return text;
}

const inr = (paise: number | null) =>
    paise === null ? 'unavailable' : `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

export function buildCompactStoreContext(report: StoreManagerReport) {
    return {
        store: report.config.storeNiche,
        city: report.config.storeCity,
        throughDate: report.throughDate,
        sourceBasis: report.sourceBasis,
        costAccessGranted: report.costAccessGranted,
        guardrails: {
            minGrossMarginPercent: report.config.minGrossMarginPercent,
            deadStockDays: report.config.deadStockDays,
            leadTimeDays: report.config.leadTimeDays,
            bufferDays: report.config.bufferDays,
        },
        kpis: {
            salesLast28Days: inr(report.kpis.recentSales28Paise),
            salesChangeVsPrev28DaysPercent: report.kpis.salesChangePercent,
            restockItemsCount: report.kpis.totalRestockItems,
            estimatedRestockBudget: report.costAccessGranted ? inr(report.kpis.estimatedRestockBudgetPaise) : 'restricted',
            deadOrSlowItemsCount: report.kpis.deadOrSlowCount,
            cashLockedInSlowStock: report.costAccessGranted ? inr(report.kpis.cashLockedInSlowStockPaise) : 'restricted',
            cashUnlockPotential: inr(report.kpis.cashUnlockPotentialPaise),
            unpaidSupplierDue: report.costAccessGranted ? inr(report.kpis.unpaidSupplierDuePaise) : 'restricted',
        },
        topRestock: report.restockPlan.slice(0, 12).map((r) => ({
            name: r.size ? `${r.name} (${r.size})` : r.name,
            category: r.category,
            stock: r.currentStock,
            sold28d: r.netUnits28,
            daysCover: r.daysCover,
            suggestedReorderQty: r.suggestedQty,
            ...(report.costAccessGranted
                ? { unitCost: inr(r.unitCostPaise), estBudget: inr(r.estimatedBudgetPaise), supplier: r.lastSupplier }
                : {}),
        })),
        slowAndStop: report.stopAndClearance.slice(0, 12).map((s) => ({
            name: s.size ? `${s.name} (${s.size})` : s.name,
            category: s.category,
            issue: s.issueType,
            stock: s.stock,
            daysSinceLastSale: s.daysSinceLastSale,
            sellingPrice: inr(s.sellingPricePaise),
            ...(report.costAccessGranted && s.safeDiscount
                ? {
                      landedCost: inr(s.safeDiscount.landedCostPaise),
                      floorPrice: inr(s.safeDiscount.floorPricePaise),
                      maxSafeDiscountPercent: s.safeDiscount.maxSafeDiscountPercent,
                      recommendedDiscountPercent: s.safeDiscount.recommendedDiscountPercent,
                  }
                : {}),
        })),
        storeLeaks: report.storeHealth.slice(0, 8).map((l) => ({
            severity: l.severity,
            title: l.title,
            summary: l.plainEnglishSummary,
            impact: inr(l.impactPaise),
            fix: l.suggestedFix,
        })),
        peakTiming: {
            bestDay: report.peakTiming.bestWeekday,
            quietestDay: report.peakTiming.quietestWeekday,
            peakHour: report.peakTiming.peakHourWindow,
            avgBill: inr(report.peakTiming.avgBillPaise),
            upiSharePercent: report.peakTiming.upiSharePercent,
            cashSharePercent: report.peakTiming.cashSharePercent,
        },
        currentNewIdeas: report.proactiveIdeas.slice(0, 6).map((i) => ({
            title: i.title,
            category: i.category,
            whyNow: i.whyNow,
            trialBudget: inr(i.estimatedBudgetPaise),
        })),
        inventoryIntelligence: report.inventoryIntelligence
            ? {
                  ageingCohorts: report.inventoryIntelligence.ageingCohorts.map((c) => ({
                      label: c.label,
                      units: c.totalUnits,
                      retailValue: inr(c.retailValuePaise),
                      ...(report.costAccessGranted ? { costValue: inr(c.costValuePaise) } : {}),
                  })),
                  topCategories: report.inventoryIntelligence.categories.slice(0, 8).map((c) => ({
                      category: c.categoryName,
                      units: c.totalUnits,
                      sold28d: c.sold28Units,
                      trendPercent: c.trendPercent,
                      deadSharePercent: c.deadSharePercent,
                      missingCoreSizes: c.missingCoreSizes,
                      health: c.healthTag,
                  })),
                  decliningCount: report.inventoryIntelligence.decliningItems.length,
                  sizeGapCount: report.inventoryIntelligence.sizeCurveGaps.length,
              }
            : null,
    };
}

export function answerOfflineManagerQuestion(
    report: StoreManagerReport,
    question: string
): { text: string; highlights: string[] } {
    const q = String(question || '').trim().toLowerCase();
    const lines: string[] = [];
    const highlights: string[] = [];

    // Discount specific query (e.g. "how much discount", "can I give 25% off")
    if (/(discount|offer|sale|clear|price|margin|floor|%)/i.test(q)) {
        if (!report.costAccessGranted) {
            return {
                text: 'Safe discount limits require cost-price permission (Owner/Admin login) so we never recommend a discount below your purchase cost and GST.',
                highlights: ['Log in as Owner/Admin to view safe floor prices'],
            };
        }
        const pctMatch = q.match(/(\d{1,2})\s*%/);
        const askedPct = pctMatch ? Number(pctMatch[1]) : null;
        const candidates = report.safeDiscounts.filter((d) => d.canDiscountSafely);

        if (!candidates.length) {
            return {
                text: `Right now, your flagged slow items have tight margins near your ${report.config.minGrossMarginPercent}% safety floor. Instead of flat % discounts, bundle slow pieces with fast-selling shirts or review cost data in Purchases.`,
                highlights: ['Use bundles instead of below-floor discounts'],
            };
        }

        if (askedPct !== null) {
            const safeForAsked = candidates.filter((d) => (d.maxSafeDiscountPercent ?? 0) >= askedPct);
            const unsafeCount = candidates.length - safeForAsked.length;
            lines.push(
                `Checking **${askedPct}% discount** against your ${report.config.minGrossMarginPercent}% minimum margin guardrail:`
            );
            if (safeForAsked.length > 0) {
                lines.push(`• **Safe on ${safeForAsked.length} item(s)**:`);
                for (const item of safeForAsked.slice(0, 5)) {
                    lines.push(
                        `  - ${item.name}${item.size ? ` (${item.size})` : ''}: Max safe is **${item.maxSafeDiscountPercent}%** (floor ${inr(item.floorPricePaise)}).`
                    );
                }
            }
            if (unsafeCount > 0) {
                lines.push(
                    `• **Too risky on ${unsafeCount} item(s)** — ${askedPct}% would cut below your ${report.config.minGrossMarginPercent}% margin target. Stick to their recommended 10–15% max.`
                );
            }
            return {
                text: lines.join('\n'),
                highlights: [`${safeForAsked.length} safe at ${askedPct}% off`, `${unsafeCount} need smaller discount`],
            };
        }

        lines.push(`Here is how much discount you can safely give without losing your **${report.config.minGrossMarginPercent}% margin**:`);
        for (const d of candidates.slice(0, 5)) {
            lines.push(
                `• **${d.name}${d.size ? ` (${d.size})` : ''}** (${d.stock} pcs left): Give **${d.recommendedDiscountPercent}% off** (${inr(d.currentSellingPaise)} → ${inr(d.recommendedPricePaise)}). Max safe limit is ${d.maxSafeDiscountPercent}% (floor ${inr(d.floorPricePaise)}).`
            );
        }
        return {
            text: lines.join('\n'),
            highlights: [`${candidates.length} items safe to discount`, `Potential cash unlock ${inr(report.kpis.cashUnlockPotentialPaise)}`],
        };
    }

    // Specific Budget Allocation query (when an explicit rupee budget is mentioned alongside budget/split/spend)
    const budgetRupeesMatch = q.match(/(?:rs\.?|inr|₹)?\s*([\d,]{4,7})\s*(?:budget|rupees|rs|to spend|split|allocate)?/i);
    if (/(budget|split|allocate|allocation)/i.test(q) && budgetRupeesMatch) {
        const budgetRupees = Number(budgetRupeesMatch[1].replace(/,/g, ''));
        if (Number.isFinite(budgetRupees) && budgetRupees >= 1000) {
            if (!report.costAccessGranted) {
                return {
                    text: 'Budget allocation requires cost-price permission (Owner/Admin login) so we can calculate unit costs and reserve safety buffers.',
                    highlights: ['Log in as Owner/Admin to run budget allocation'],
                };
            }
            const restockCandidates: BudgetRestockCandidate[] = report.restockPlan.map((r) => ({
                variantId: r.variantId,
                productId: r.productId,
                name: r.name,
                category: r.category,
                size: r.size,
                color: r.color,
                currentStock: r.currentStock,
                suggestedQty: r.suggestedQty,
                netUnits28: r.netUnits28,
                daysCover: r.daysCover,
                urgency: r.urgency,
                unitCostPaise: r.unitCostPaise,
                costConfidence: toCostConfidenceTier(r.costSource, r.unitCostPaise),
                sellingPricePaise: r.sellingPricePaise,
                lastSupplier: r.lastSupplier,
            }));
            const alloc = allocateBuyingBudget({
                confirmedBudgetPaise: Math.round(budgetRupees * 100),
                restockCandidates,
                inventoryIntelligence: report.inventoryIntelligence,
                costAccessGranted: true,
            });
            lines.push(
                `**Buying Budget Plan for ${inr(alloc.confirmedBudgetPaise)}** (Reserve ${inr(alloc.reserveBufferPaise)}, Allocated ${inr(alloc.allocatedTotalPaise)}):`
            );
            for (const a of alloc.allocations.slice(0, 6)) {
                lines.push(`• **${a.name}${a.size ? ` (${a.size})` : ''}**: ${a.qty} pcs @ ${inr(a.unitCostPaise)} = ${inr(a.allocatedPaise)} (${a.reason})`);
            }
            if (!alloc.allocations.length) {
                lines.push('• No priced restock candidates met reorder & confidence rules — check unknown-cost items or new ideas first.');
            }
            return {
                text: lines.join('\n'),
                highlights: [
                    `Allocated ${inr(alloc.allocatedTotalPaise)}`,
                    `Safety reserve ${inr(alloc.reserveBufferPaise)}`,
                ],
            };
        }
    }

    // Specific Supplier Quotation / Purchase Decision query
    const looksLikePurchaseEvaluation =
        (/(should i buy|should i purchase|evaluate quote|supplier quote|quotation)/i.test(q) ||
            (/(?:@|cost|rate|moq)\s*[:=\-]?\s*(?:rs\.?|inr|₹)?\s*\d+/i.test(q) && /(buy|purchase|quote|order|pcs|pieces)/i.test(q))) &&
        !/(discount|offer|clear|margin)/i.test(q);
    if (looksLikePurchaseEvaluation) {
        const parsed = parseSupplierQuoteText(question);
        const categories = report.inventoryIntelligence?.categories || [];
        const matchedCat = categories.find((c) => q.includes(c.categoryName.toLowerCase()));
        const seasonCtx = getKeralaRetailSeasonContext(
            report.throughDate,
            buildClimatePriorFallback(report.throughDate)
        );
        const seasonalHint = evaluateGarmentSeasonalSuitability({
            productName: parsed.productDescription || question.slice(0, 80),
            categoryName: matchedCat?.categoryName,
            fabric: parsed.fabricOrQuality,
            gsm: parsed.gsm,
            context: seasonCtx,
        });
        const decision = evaluatePurchaseDecision({
            todayIsoDate: report.throughDate,
            productName: parsed.productDescription || question.slice(0, 80),
            categoryName: matchedCat?.categoryName || undefined,
            fabric: parsed.fabricOrQuality,
            gsm: parsed.gsm,
            quotationText: question,
            seasonalHint,
            variants: [],
            variantStats: {},
            inventoryIntelligence: report.inventoryIntelligence,
            minGrossMarginPercent: report.config.minGrossMarginPercent,
            costAccessGranted: report.costAccessGranted,
        });
        lines.push(`**Purchase Recommendation: ${decision.verdict.replace(/_/g, ' ')}** (Confidence: ${decision.confidence})`);
        lines.push(`• **Kerala Seasonal Check (${seasonalHint.suitability})**: ${seasonalHint.summary}`);
        lines.push(`• Recommended Qty: **${decision.recommendedQuantity} pcs**${decision.expectedInvestmentPaise != null ? ` (Est. investment ${inr(decision.expectedInvestmentPaise)})` : ''}`);
        if (decision.financials.costKnown && decision.financials.sellingPriceKnown) {
            lines.push(`• Cash Landed Cost: **${inr(decision.financials.cashLandedCostPerPiecePaise)}/pc**, Est. Margin: **${decision.financials.grossMarginPercent}%**`);
        }
        lines.push(`• Next Step: ${decision.recommendedNextAction}`);
        return {
            text: lines.join('\n'),
            highlights: [decision.verdict, `Season: ${seasonalHint.suitability}`],
        };
    }

    // Kerala Weather / Festival Seasonality query
    if (/(weather|monsoon|rain|summer|winter|onam|vishu|eid|sabarimala|climate|season)/i.test(q) && !/(idea|new|never|discount|stock|restock)/i.test(q)) {
        const seasonCtx = getKeralaRetailSeasonContext(
            report.throughDate,
            buildClimatePriorFallback(report.throughDate)
        );
        lines.push(`**Nileshwar & Kasaragod Retail Climate Context (${seasonCtx.todayIsoDate}):**`);
        lines.push(`• ${seasonCtx.weather.summary}`);
        for (const w of seasonCtx.activeWindows) {
            lines.push(`• **Active Window — ${w.name}**: ${w.detail} *(Favors: ${w.categoriesFavored.slice(0, 4).join(', ')})*`);
        }
        for (const u of seasonCtx.upcomingWindows.slice(0, 2)) {
            lines.push(`• **Upcoming Window — ${u.name}**: ${u.detail}`);
        }
        return {
            text: lines.join('\n'),
            highlights: [seasonCtx.weather.regime, `${seasonCtx.activeWindows.length} active Kerala window(s)`],
        };
    }

    // Inventory Ageing / Size-Curve / Category Intelligence query
    if (/(ageing|aging|90 days|cohort|size curve|size gap|declining)/i.test(q) && report.inventoryIntelligence) {
        const intel = report.inventoryIntelligence;
        lines.push(`**Inventory Ageing & Size Health (${intel.totalActiveUnits} active pcs):**`);
        for (const c of intel.ageingCohorts.filter((x) => x.totalUnits > 0)) {
            lines.push(
                `• **${c.label}**: ${c.totalUnits} pcs (${inr(c.retailValuePaise)} retail${report.costAccessGranted ? `, cost ${inr(c.costValuePaise)}` : ''})`
            );
        }
        if (intel.sizeCurveGaps.length > 0) {
            lines.push(`• **Broken Size Curves (${intel.sizeCurveGaps.length})**: e.g. ${intel.sizeCurveGaps[0].summary}`);
        }
        if (intel.decliningItems.length > 0) {
            lines.push(`• **Declining Demand (${intel.decliningItems.length} SKUs held from auto-reorder)**: e.g. ${intel.decliningItems[0].productName} dropped ${intel.decliningItems[0].dropPercent}%.`);
        }
        return {
            text: lines.join('\n'),
            highlights: [`${intel.sizeCurveGaps.length} size gaps`, `${intel.decliningItems.length} declining SKUs gated`],
        };
    }

    // Restock / Buy query
    if (/(stock|restock|reorder|buy|order|purchase|budget)/i.test(q) && !/(stop|dead|never)/i.test(q)) {
        if (!report.restockPlan.length) {
            return {
                text: 'No items are urgently running out based on recent velocity. Keep checking audited counts in Stock.',
                highlights: ['0 urgent restocks today'],
            };
        }
        const top = report.restockPlan.slice(0, 6);
        lines.push(`Focus your next purchase on **${report.restockPlan.length} running-low items**${report.costAccessGranted ? ` (total budget ~${inr(report.kpis.estimatedRestockBudgetPaise)})` : ''}:`);
        for (const r of top) {
            lines.push(
                `• **${r.name}${r.size ? ` (${r.size})` : ''}**: Stock ${r.currentStock}, sold ${r.netUnits28} in 28d → Order **${r.suggestedQty} pcs**${
                    report.costAccessGranted && r.estimatedBudgetPaise !== null ? ` (~${inr(r.estimatedBudgetPaise)})` : ''
                }.`
            );
        }
        return {
            text: lines.join('\n'),
            highlights: [`Top ${top.length} items prioritized`, '1-click Purchase Draft ready in Restock tab'],
        };
    }

    // Stop / Dead stock query
    if (/(stop|dead|slow|unsold|stuck|remove|inactive)/i.test(q)) {
        if (!report.stopAndClearance.length) {
            return {
                text: `No dead or stagnant items crossed your ${report.config.deadStockDays}-day rule today.`,
                highlights: ['Inventory movement looks clean'],
            };
        }
        lines.push(`**${report.stopAndClearance.length} items** are tying up cash${report.costAccessGranted ? ` (${inr(report.kpis.cashLockedInSlowStockPaise)})` : ''}:`);
        for (const s of report.stopAndClearance.slice(0, 5)) {
            lines.push(`• **${s.name}${s.size ? ` (${s.size})` : ''}** (${s.stock} pcs): ${s.reason}`);
        }
        return {
            text: lines.join('\n'),
            highlights: [`Stop reordering stagnant sizes`, 'Clear with safe discounts or deactivate'],
        };
    }

    // Proactive / New ideas query
    if (/(idea|new|never stocked|balaclava|suggest|grow|add|product|change)/i.test(q)) {
        const activeIdeas = report.proactiveIdeas.filter((i) => i.status !== 'DISMISSED').slice(0, 4);
        lines.push('Here are **proactive store ideas** based on what your shop is missing right now:');
        for (const idea of activeIdeas) {
            lines.push(
                `• **${idea.title}** (Trial ${idea.suggestedTrialQty} pcs, ~${inr(idea.estimatedBudgetPaise)}, ~${idea.expectedMarginPercent}% margin): ${idea.whyNow}`
            );
        }
        return {
            text: lines.join('\n'),
            highlights: activeIdeas.map((i) => i.category),
        };
    }

    // Store health / leaks / timing
    if (/(leak|profit|loss|cash|expense|register|hour|time|busy|day|mistake)/i.test(q)) {
        lines.push(`**Store Health & Timing Check:**`);
        if (report.storeHealth.length) {
            for (const l of report.storeHealth.slice(0, 4)) {
                lines.push(`• **[${l.severity}] ${l.title}**: ${l.plainEnglishSummary} → *${l.suggestedFix}*`);
            }
        } else {
            lines.push('• No major cash drawer, expense, or margin leaks flagged right now.');
        }
        if (report.peakTiming.peakHourWindow || report.peakTiming.bestWeekday) {
            lines.push(
                `• **Shop Rhythm**: Busiest on **${report.peakTiming.bestWeekday || 'weekends'}** around **${
                    report.peakTiming.peakHourWindow || 'evenings'
                }**; quietest on **${report.peakTiming.quietestWeekday || 'weekdays'}**.`
            );
        }
        return {
            text: lines.join('\n'),
            highlights: [`${report.kpis.highSeverityLeaks} high-priority leaks`, report.peakTiming.peakHourWindow || 'Check timing'],
        };
    }

    // Default comprehensive daily manager briefing
    lines.push(report.headlineBrief);
    lines.push('');
    lines.push('**Your Top Action Plan Today:**');
    for (const act of report.topActions.slice(0, 5)) {
        lines.push(`${act.rank}. **${act.title}** (${act.impactLabel}) — ${act.whyItMatters}`);
    }
    return {
        text: lines.join('\n'),
        highlights: report.topActions.slice(0, 3).map((a) => a.impactLabel),
    };
}

export async function askStoreManager(params: {
    report: StoreManagerReport;
    question: string;
    history?: ManagerChatMessage[];
    apiKey?: string;
    fetcher?: typeof fetch;
}): Promise<{ text: string; mode: 'GEMINI' | 'OFFLINE_RULES'; highlights: string[] }> {
    const cleanKey = (params.apiKey || '').trim();
    if (!cleanKey) {
        const offline = answerOfflineManagerQuestion(params.report, params.question);
        return { ...offline, mode: 'OFFLINE_RULES' };
    }

    try {
        const context = buildCompactStoreContext(params.report);
        const recentHistory = (params.history || [])
            .slice(-6)
            .map((m) => `${m.role === 'user' ? 'Owner' : 'AI Manager'}: ${m.text}`)
            .join('\n');

        const prompt = `You are the practical, trusted AI Store Manager for ${params.report.config.storeNiche} in ${params.report.config.storeCity}.
The store owner wants plain, simple, actionable direction with ZERO accounting jargon.
Never invent numbers, stock counts, or costs not present in the Store Data below. If costAccessGranted is false, do NOT mention or guess cost prices or profit margins.
Give specific item names, rupee amounts (₹), percentages, and crisp bullet points telling the owner exactly what to do.

STORE DATA SNAPSHOT:
${JSON.stringify(context)}

RECENT CHAT:
${recentHistory || '(none)'}

OWNER QUESTION: "${params.question}"

Return JSON only:
{
  "text": "Clear, encouraging plain-English answer with specific store numbers and step-by-step advice (max 220 words).",
  "highlights": ["short bullet 1", "short bullet 2"]
}`;

        const raw = await callGemini(
            cleanKey,
            {
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: 'application/json', temperature: 0.35 },
            },
            params.fetcher || fetch
        );
        const parsed = parseGeminiJson<{ text?: string; highlights?: string[] }>(raw);
        if (parsed?.text?.trim()) {
            return {
                text: parsed.text.trim(),
                mode: 'GEMINI',
                highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 4).map(String) : [],
            };
        }
    } catch {
        // Fall back cleanly to exact offline deterministic answer
    }

    const offline = answerOfflineManagerQuestion(params.report, params.question);
    return { ...offline, mode: 'OFFLINE_RULES' };
}

export async function generateProactiveIdeasWithAi(params: {
    report: StoreManagerReport;
    apiKey?: string;
    fetcher?: typeof fetch;
}): Promise<ProactiveIdea[]> {
    const cleanKey = (params.apiKey || '').trim();
    if (!cleanKey) return [];

    try {
        const context = buildCompactStoreContext(params.report);
        const prompt = `You are an experienced retail merchandise manager for ${params.report.config.storeNiche} in ${params.report.config.storeCity}.
Look at the store's current snapshot and propose 3 BRAND-NEW, practical product or store-change ideas they have NEVER stocked before (for example: winter balaclavas for riders, travel pouches, socks/belt counter bundles, linen co-ord sets, wedding kurta combos, monsoon windcheaters, extended sizes, etc.) tailored to Kerala menswear shoppers and the current date (${params.report.throughDate}).
Avoid repeating items already listed in currentNewIdeas.

STORE SNAPSHOT:
${JSON.stringify(context)}

Return JSON array of 3 objects:
[
  {
    "title": "Short clear pitch title",
    "category": "Category name",
    "whyNow": "1-2 simple sentences on why this fits the shop and timing right now",
    "suggestedTrialQty": 15,
    "suggestedCostRangeRupees": "₹120 – ₹180 / pc",
    "suggestedPriceRangeRupees": "₹299 – ₹399 / pc",
    "estimatedBudgetRupees": 2250,
    "expectedMarginPercent": 45,
    "actionSteps": ["Step 1", "Step 2"]
  }
]`;

        const raw = await callGemini(
            cleanKey,
            {
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { responseMimeType: 'application/json', temperature: 0.7 },
            },
            params.fetcher || fetch
        );
        const parsed = parseGeminiJson<any[]>(raw);
        if (!Array.isArray(parsed)) return [];

        return parsed.slice(0, 3).map((item, idx) => {
            const budgetRupees = Math.max(500, Math.min(200_000, Math.round(Number(item?.estimatedBudgetRupees || 3000))));
            const slug = String(item?.title || `idea-${idx}`)
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .slice(0, 32);
            return {
                id: `gemini-${slug}-${Date.now().toString(36).slice(-4)}`,
                source: 'GEMINI_PITCH' as const,
                title: String(item?.title || 'New Store Opportunity').trim(),
                category: String(item?.category || 'New Category').trim(),
                neverStockedBefore: true,
                whyNow: String(item?.whyNow || 'Fits your current shop profile and seasonal demand.').trim(),
                suggestedTrialQty: Math.max(4, Math.min(100, Math.round(Number(item?.suggestedTrialQty || 12)))),
                suggestedCostRangeRupees: String(item?.suggestedCostRangeRupees || 'Check supplier quote').trim(),
                suggestedPriceRangeRupees: String(item?.suggestedPriceRangeRupees || '₹399 – ₹799').trim(),
                estimatedBudgetPaise: budgetRupees * 100,
                expectedMarginPercent: Math.max(15, Math.min(75, Math.round(Number(item?.expectedMarginPercent || 35)))),
                actionSteps: Array.isArray(item?.actionSteps)
                    ? item.actionSteps.slice(0, 3).map((s: any) => String(s).trim()).filter(Boolean)
                    : ['Order a small trial batch first and display near entrance.'],
                status: 'NEW' as const,
            };
        });
    } catch {
        return [];
    }
}
