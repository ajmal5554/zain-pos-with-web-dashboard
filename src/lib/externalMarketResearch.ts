import {
    NILESHWAR_LOCATION,
    buildClimatePriorFallback,
    parseOpenMeteoForecast,
    type WeatherTelemetrySummary,
} from './keralaSeasonality';
import type { ExternalResearchBenchmark } from './retailIntelligence';

export type ExternalResearchStatus =
    | 'LIVE_TAVILY_SEARCH'
    | 'LIVE_GEMINI_GROUNDING'
    | 'CLIENT_FINDINGS_ONLY'
    | 'UNCONFIGURED_NO_SEARCH_KEY';

export interface ExternalMarketResearchInput {
    todayIsoDate: string;
    productName: string;
    categoryName?: string | null;
    brand?: string | null;
    proposedSellingRupees?: number | null;
    unitCostRupees?: number | null;
    clientFindings?: ExternalResearchBenchmark[];
    tavilyApiKey?: string;
    geminiApiKey?: string;
    fetcher?: typeof fetch;
    skipNetwork?: boolean;
}

export interface ExternalMarketResearchResult {
    findings: ExternalResearchBenchmark[];
    researchStatus: ExternalResearchStatus;
    localMarketNote: string;
    provenanceSummary: string;
    missingInformation: string[];
}

const WEATHER_TTL_MS = 30 * 60 * 1000;
let cachedWeather: { expiresAt: number; data: WeatherTelemetrySummary } | null = null;

export function clearWeatherCache() {
    cachedWeather = null;
}

export async function fetchNileshwarWeatherForecast(params: {
    todayIsoDate: string;
    fetcher?: typeof fetch;
    bypassCache?: boolean;
    skipNetwork?: boolean;
}): Promise<WeatherTelemetrySummary> {
    const cleanDay = params.todayIsoDate.slice(0, 10);
    if (!params.bypassCache && !params.fetcher && cachedWeather && cachedWeather.expiresAt > Date.now()) {
        return cachedWeather.data;
    }
    if (params.skipNetwork) {
        return buildClimatePriorFallback(cleanDay);
    }

    const doFetch = params.fetcher || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) return buildClimatePriorFallback(cleanDay);
    const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${NILESHWAR_LOCATION.latitude}` +
        `&longitude=${NILESHWAR_LOCATION.longitude}` +
        `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max` +
        `&current=temperature_2m,relative_humidity_2m,precipitation,rain` +
        `&timezone=${encodeURIComponent(NILESHWAR_LOCATION.timezone)}` +
        `&forecast_days=16`;

    try {
        const res = await doFetch(url, {
            method: 'GET',
            ...(params.fetcher ? {} : { signal: AbortSignal.timeout(2500) }),
        });
        if (!res.ok) return buildClimatePriorFallback(cleanDay);
        const json: any = await res.json().catch(() => null);
        const parsed = parseOpenMeteoForecast(json, cleanDay);
        if (!parsed) return buildClimatePriorFallback(cleanDay);
        if (!params.fetcher) {
            cachedWeather = { expiresAt: Date.now() + WEATHER_TTL_MS, data: parsed };
        }
        return parsed;
    } catch {
        return buildClimatePriorFallback(cleanDay);
    }
}

function normalizeClientFindings(
    raw: ExternalResearchBenchmark[] | undefined,
    fallbackDate: string
): ExternalResearchBenchmark[] {
    if (!Array.isArray(raw)) return [];
    const cleaned: ExternalResearchBenchmark[] = [];
    for (const item of raw.slice(0, 10)) {
        const finding = String(item?.finding || '').trim();
        if (!finding) continue;
        const src = String(item?.source || 'Client Market Research').trim();
        const dt = /^\d{4}-\d{2}-\d{2}/.test(String(item?.researchDate || ''))
            ? String(item.researchDate).slice(0, 10)
            : fallbackDate;
        cleaned.push({
            source: src,
            researchDate: dt,
            finding: finding.slice(0, 500),
            onlineRetailAvgPaise:
                typeof item?.onlineRetailAvgPaise === 'number' && Number.isFinite(item.onlineRetailAvgPaise) && item.onlineRetailAvgPaise > 0
                    ? Math.round(item.onlineRetailAvgPaise)
                    : null,
            wholesaleLowPaise:
                typeof item?.wholesaleLowPaise === 'number' && Number.isFinite(item.wholesaleLowPaise) && item.wholesaleLowPaise > 0
                    ? Math.round(item.wholesaleLowPaise)
                    : null,
            wholesaleHighPaise:
                typeof item?.wholesaleHighPaise === 'number' && Number.isFinite(item.wholesaleHighPaise) && item.wholesaleHighPaise > 0
                    ? Math.round(item.wholesaleHighPaise)
                    : null,
        });
    }
    return cleaned;
}

function parseRupeeRangeHints(text: string): number[] {
    const nums: number[] = [];
    const matches = String(text || '').matchAll(/(?:₹|rs\.?|inr)\s*([\d,]{3,6})/gi);
    for (const m of matches) {
        const val = Number(m[1].replace(/,/g, ''));
        if (Number.isFinite(val) && val >= 100 && val <= 25000) nums.push(Math.round(val * 100));
    }
    return nums;
}

async function runTavilySearch(params: {
    apiKey: string;
    query: string;
    todayIsoDate: string;
    fetcher: typeof fetch;
}): Promise<ExternalResearchBenchmark[]> {
    try {
        const res = await params.fetcher('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                api_key: params.apiKey,
                query: params.query,
                search_depth: 'basic',
                include_answer: true,
                max_results: 4,
            }),
            ...(params.fetcher === fetch ? { signal: AbortSignal.timeout(8000) } : {}),
        });
        if (!res.ok) return [];
        const data: any = await res.json().catch(() => null);
        if (!data || typeof data !== 'object') return [];

        const results: ExternalResearchBenchmark[] = [];
        if (typeof data.answer === 'string' && data.answer.trim()) {
            const prices = parseRupeeRangeHints(data.answer);
            const avg = prices.length ? Math.round(prices.reduce((s, p) => s + p, 0) / prices.length) : null;
            results.push({
                source: 'Tavily Web Synthesis',
                researchDate: params.todayIsoDate,
                finding: data.answer.trim().slice(0, 420),
                onlineRetailAvgPaise: avg,
            });
        }
        for (const r of Array.isArray(data.results) ? data.results.slice(0, 4) : []) {
            const snippet = String(r?.content || r?.title || '').trim();
            const url = String(r?.url || r?.title || 'Web Source').trim();
            if (!snippet) continue;
            const prices = parseRupeeRangeHints(snippet);
            results.push({
                source: url,
                researchDate: params.todayIsoDate,
                finding: snippet.slice(0, 320),
                onlineRetailAvgPaise: prices.length ? prices[0] : null,
            });
        }
        return results;
    } catch {
        return [];
    }
}

async function runGeminiSearchGrounding(params: {
    apiKey: string;
    productName: string;
    categoryName?: string | null;
    todayIsoDate: string;
    fetcher: typeof fetch;
}): Promise<ExternalResearchBenchmark[]> {
    const prompt = `Search current Indian online menswear retail pricing (Amazon India, Flipkart, Ajio, Myntra) and North Kerala / Kasaragod / Tiruppur market context for: "${params.productName}" (category: "${params.categoryName || 'Menswear'}").
Provide a short 3-sentence factual price benchmark summary in INR (Rs), highlighting typical budget/value retail selling prices in small Kerala towns vs national online rates and any wholesale Tiruppur/Bengaluru hints found. Cite only observed search results as of ${params.todayIsoDate}. Do NOT invent figures.`;

    for (const model of ['gemini-2.5-flash', 'gemini-2.0-flash']) {
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
            const res = await params.fetcher(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    tools: [{ google_search: {} }],
                    generationConfig: { temperature: 0.2 },
                }),
                ...(params.fetcher === fetch ? { signal: AbortSignal.timeout(10000) } : {}),
            });
            if (!res.ok) continue;
            const data: any = await res.json().catch(() => null);
            const candidate = data?.candidates?.[0];
            const parts = candidate?.content?.parts;
            const text = Array.isArray(parts) ? parts.map((p: any) => p?.text || '').join(' ').trim() : '';
            if (!text) continue;

            const chunks: any[] = candidate?.groundingMetadata?.groundingChunks || [];
            const sources = chunks
                .map((c) => c?.web?.uri || c?.web?.title)
                .filter((x): x is string => typeof x === 'string' && x.length > 0)
                .slice(0, 3);
            const prices = parseRupeeRangeHints(text);
            const avg = prices.length ? Math.round(prices.reduce((s, p) => s + p, 0) / prices.length) : null;

            return [
                {
                    source: sources.length ? `Gemini Search Grounding (${sources.join(', ')})` : 'Gemini Google Search Grounding',
                    researchDate: params.todayIsoDate,
                    finding: text.slice(0, 480),
                    onlineRetailAvgPaise: avg,
                },
            ];
        } catch {
            continue;
        }
    }
    return [];
}

export async function researchExternalMarket(
    input: ExternalMarketResearchInput
): Promise<ExternalMarketResearchResult> {
    const cleanDay = input.todayIsoDate.slice(0, 10);
    const localMarketNote =
        'Local Market Context (ASSUMPTION unless locally verified): Nileshwar / Kasaragod shoppers are largely budget-to-mid-tier value buyers (popular shirt/trouser sweets spots ₹499–₹1,299); never assume metro mall pricing or national fast-fashion hype applies locally without checking competing Kasaragod/Nileshwar menswear shops.';

    const clientList = normalizeClientFindings(input.clientFindings, cleanDay);
    let liveList: ExternalResearchBenchmark[] = [];
    let status: ExternalResearchStatus = clientList.length > 0 ? 'CLIENT_FINDINGS_ONLY' : 'UNCONFIGURED_NO_SEARCH_KEY';

    const fetcher = input.fetcher || (typeof fetch === 'function' ? fetch : null);
    const cleanTavily = String(input.tavilyApiKey || '').trim();
    const cleanGemini = String(input.geminiApiKey || '').trim();

    if (!input.skipNetwork && fetcher && cleanTavily) {
        const q = `men "${input.productName}" ${input.categoryName || ''} price India Amazon Flipkart Ajio wholesale Kerala Kasaragod`.trim();
        liveList = await runTavilySearch({
            apiKey: cleanTavily,
            query: q,
            todayIsoDate: cleanDay,
            fetcher,
        });
        if (liveList.length > 0) status = 'LIVE_TAVILY_SEARCH';
    } else if (!input.skipNetwork && fetcher && cleanGemini) {
        liveList = await runGeminiSearchGrounding({
            apiKey: cleanGemini,
            productName: input.productName,
            categoryName: input.categoryName,
            todayIsoDate: cleanDay,
            fetcher,
        });
        if (liveList.length > 0) status = 'LIVE_GEMINI_GROUNDING';
    }

    const findings = [...clientList, ...liveList];
    const missingInformation: string[] = [];

    if (findings.length === 0) {
        missingInformation.push(
            'No live web/marketplace competitor research ran (no TAVILY_API_KEY / GEMINI_API_KEY search grounding result or external_research_findings supplied). Verify Amazon/Flipkart/Ajio prices and Nileshwar local shop rates before finalizing.'
        );
    }

    const provenanceSummary =
        findings.length > 0
            ? `${findings.length} external benchmark(s) cited (${status}, dated ${cleanDay}).`
            : `No verified external market benchmarks attached (${status}).`;

    return {
        findings,
        researchStatus: status,
        localMarketNote,
        provenanceSummary,
        missingInformation,
    };
}
