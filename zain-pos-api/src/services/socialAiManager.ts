export type HookStyle =
    | 'bold_drop'
    | 'styling_tip'
    | 'detail_spotlight'
    | 'question_hook'
    | 'lifestyle_vibe';

export interface AiCaptionResult {
    visualSummary: string;
    hookStyle: HookStyle;
    caption: string;
    suggestedFormat: 'CAROUSEL' | 'REEL' | 'SINGLE';
}

export interface PostPerformanceSample {
    category: string;
    fabric: string;
    sizes: string;
    postFormat: string;
    aiHookStyle?: string | null;
    reachCount: number;
    likesCount: number;
    commentsCount: number;
    sharesCount: number;
    savesCount: number;
    engagementScore: number;
    postedHourIst: string;
    caption: string;
}

export interface CommentClassificationResult {
    category: 'BUYING_INQUIRY' | 'PRAISE' | 'SPAM_OR_NEGATIVE';
    replyText: string;
}

function parseGeminiJson<T>(rawText: string): T {
    const trimmed = String(rawText || '').trim();
    const cleaned = trimmed
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
    return JSON.parse(cleaned) as T;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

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
    'omni',
    'preview',
];

async function discoverFlashModelCandidates(apiKey: string, fetcher: typeof fetch = fetch): Promise<string[]> {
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
                return (
                    Array.isArray(m.supportedGenerationMethods) &&
                    m.supportedGenerationMethods.includes('generateContent')
                );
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

async function callGeminiGenerate(
    apiKey: string,
    payload: Record<string, any>,
    fetcher: typeof fetch = fetch
): Promise<{ model: string; data: any }> {
    const attemptRequest = async (model: string) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetcher(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            ...(fetcher === fetch ? { signal: AbortSignal.timeout(12000) } : {}),
        });
        const data: any = await res.json().catch(() => ({}));
        return { res, data, model };
    };

    const tried = new Set<string>();
    const initialCandidates = [DEFAULT_GEMINI_MODEL, 'gemini-flash-latest'];
    let lastAttempt = await attemptRequest(DEFAULT_GEMINI_MODEL);
    tried.add(DEFAULT_GEMINI_MODEL);

    const isRetryableModelFailure = (res: Response, data: any) => {
        if (res.ok) return false;
        const msg = String(data?.error?.message || '').toLowerCase();
        return (
            res.status === 404 ||
            res.status === 400 ||
            (res.status === 429 && msg.includes('limit: 0')) ||
            msg.includes('update your code') ||
            msg.includes('no longer available') ||
            msg.includes('deprecated') ||
            msg.includes('not found') ||
            msg.includes('not supported')
        );
    };

    if (isRetryableModelFailure(lastAttempt.res, lastAttempt.data)) {
        const discovered = await discoverFlashModelCandidates(apiKey, fetcher);
        const retryQueue = Array.from(new Set([...discovered, ...initialCandidates])).filter(
            (m) => !tried.has(m)
        );
        for (const candidate of retryQueue.slice(0, 2)) {
            tried.add(candidate);
            const next = await attemptRequest(candidate);
            lastAttempt = next;
            if (next.res.ok || !isRetryableModelFailure(next.res, next.data)) {
                break;
            }
        }
    }

    if (!lastAttempt.res.ok) {
        const msg = lastAttempt.data?.error?.message || `Gemini API HTTP ${lastAttempt.res.status}`;
        throw new Error(`[${lastAttempt.model}] ${msg}`);
    }

    return { model: lastAttempt.model, data: lastAttempt.data };
}

function extractGeminiText(data: any): string {
    const parts: any[] = Array.isArray(data?.candidates?.[0]?.content?.parts)
        ? data.candidates[0].content.parts
        : [];
    const outputParts = parts.filter((p) => typeof p?.text === 'string' && !p?.thought);
    const chosen = outputParts.length ? outputParts : parts.filter((p) => typeof p?.text === 'string');
    return chosen.map((p) => p.text).join('').trim();
}

export async function testGeminiConnection(
    apiKey: string,
    fetcher: typeof fetch = fetch
): Promise<{ connected: boolean; model?: string; reply?: string; error?: string }> {
    try {
        const { model, data } = await callGeminiGenerate(
            apiKey,
            {
                contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
                generationConfig: { maxOutputTokens: 256 },
            },
            fetcher
        );
        const reply = extractGeminiText(data) || 'OK';
        return { connected: true, model, reply };
    } catch (err: any) {
        return { connected: false, error: err?.message || 'Invalid Gemini API key' };
    }
}

async function callGeminiJson<T>(
    apiKey: string,
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
    fetcher: typeof fetch = fetch
): Promise<T> {
    const { data } = await callGeminiGenerate(
        apiKey,
        {
            contents: [{ role: 'user', parts }],
            generationConfig: {
                temperature: 0.85,
                responseMimeType: 'application/json',
            },
        },
        fetcher
    );

    const text = extractGeminiText(data);
    if (!text) {
        throw new Error('Gemini returned an empty response.');
    }
    return parseGeminiJson<T>(text);
}

/**
 * Inspects actual product photos with Gemini Vision and writes a unique, non-template caption
 * informed by Zain Gents Palace's best-performing past posts.
 */
export async function analyzePhotosAndWriteCaption(
    params: {
        apiKey: string;
        imagesBase64: Array<{ base64Data: string; mimeType?: string }>;
        category: string;
        fabric: string;
        sizes: string;
        styleNote?: string;
        topPerformers?: PostPerformanceSample[];
        recentHookStyles?: string[];
    },
    fetcher: typeof fetch = fetch
): Promise<AiCaptionResult> {
    if (!params.apiKey?.trim()) {
        throw new Error('Google Gemini API Key is not configured.');
    }

    const topSummary = (params.topPerformers || [])
        .slice(0, 3)
        .map(
            (p, idx) =>
                `#${idx + 1}: ${p.fabric} ${p.category} (hook=${p.aiHookStyle || 'unknown'}, reach=${p.reachCount}, saves=${p.savesCount}, shares=${p.sharesCount}) -> opener: "${p.caption.split('\n')[0]}"`
        )
        .join('\n');

    const avoidHooks = (params.recentHookStyles || []).slice(0, 3).join(', ') || 'none';

    const prompt = `You are the Social Media Manager for "Zain Gents Palace" (a stylish men's & boys clothing store at Chirammal Tower, Raja Road, Nileshwar, Kasaragod, Kerala).

Look closely at the uploaded garment photo(s) and write a fresh, scroll-stopping Instagram & Facebook caption that gets high Saves and Shares.

PRODUCT INFO:
- Product Type: ${params.category}
- Fabric: ${params.fabric}
- Available Sizes: ${params.sizes || 'All regular sizes'}
${params.styleNote ? `- Store Note: ${params.styleNote}` : ''}

RULES:
1. DO NOT mention price or ₹ numbers anywhere unless explicitly provided in Store Note. Focus on visual details you literally see in the photo(s) (exact colors, prints, collar/sleeve details, fit, vibe) + how the ${params.fabric} fabric feels.
2. NEVER use generic repetitive openers like "Fresh off the rack" or "New Arrival at Zain Gents Palace".
3. Choose a hookStyle from ["bold_drop","styling_tip","detail_spotlight","question_hook","lifestyle_vibe"], avoiding recent hooks: [${avoidHooks}].
4. Include "Available Sizes: ${params.sizes || 'S, M, L, XL'}" clearly.
5. End cleanly with a short call-to-action to save/share or DM/WhatsApp: https://wa.me/917907814523 and store line: Zain Gents Palace | Chirammal Tower, Raja Road, Nileshwar, plus **4 to 5 focused high-discovery Instagram hashtags ONLY** (never exceed 5 hashtags). NEVER include brand vanity tags like #ZainGentsPalace or joined words nobody searches. Mix 1-2 regional Kerala/Malabar buyer tags (#KeralaMensWear, #KasaragodShopping, #KannurFashion, #NileshwarShopping), 2 specific garment/pattern tags (#MensShirts, #StripedShirt, #CheckedShirt, etc.), and 1 occasion/styling tag (#SmartCasualMen, #MensOutfitIdeas).
6. Weave natural searchable phrases into the first two lines (e.g. "men's casual shirt", "cotton checks shirt"). Keep total caption under 950 characters, well-spaced, crisp, natural, no excessive emojis (max 3-4).

${topSummary ? `RECENT TOP PERFORMING POSTS TO LEARN FROM:\n${topSummary}\n` : ''}
Return strict JSON with keys:
{
  "visualSummary": "1 short sentence describing colors/prints/style seen in the photos",
  "hookStyle": "bold_drop | styling_tip | detail_spotlight | question_hook | lifestyle_vibe",
  "caption": "full ready-to-publish Instagram/Facebook caption",
  "suggestedFormat": "${params.imagesBase64.length > 1 ? 'REEL or CAROUSEL' : 'SINGLE'}"
}`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        { text: prompt },
        ...params.imagesBase64.slice(0, 4).map((img) => ({
            inlineData: {
                mimeType: img.mimeType || 'image/jpeg',
                data: img.base64Data.includes(',') ? img.base64Data.split(',')[1] : img.base64Data,
            },
        })),
    ];

    const parsed = await callGeminiJson<AiCaptionResult>(params.apiKey, parts, fetcher);
    const validHooks: HookStyle[] = [
        'bold_drop',
        'styling_tip',
        'detail_spotlight',
        'question_hook',
        'lifestyle_vibe',
    ];
    const hookStyle = validHooks.includes(parsed.hookStyle) ? parsed.hookStyle : 'detail_spotlight';
    const suggestedFormat =
        parsed.suggestedFormat === 'REEL'
            ? 'REEL'
            : params.imagesBase64.length > 1
                ? 'CAROUSEL'
                : 'SINGLE';

    return {
        visualSummary: String(parsed.visualSummary || `${params.fabric} ${params.category}`).trim(),
        hookStyle,
        caption: String(parsed.caption || '').trim(),
        suggestedFormat,
    };
}

/**
 * Generates an actionable social growth report from live Reach/Saves/Shares data.
 */
export async function generateGrowthStrategyReport(
    params: {
        apiKey?: string;
        posts: PostPerformanceSample[];
        currentPostTimeIst: string;
        learnedBestHourIst: string | null;
    },
    fetcher: typeof fetch = fetch
): Promise<{ summaryText: string; recommendations: string[] }> {
    const posts = params.posts || [];
    if (!posts.length) {
        return {
            summaryText: 'Publish 3+ posts to unlock data-backed growth insights for @zaingentspalace.',
            recommendations: [
                'Post 2–4 color variants as Carousels or Auto-Reels to encourage swipes & watch time.',
                'Focus on graphic tees, linen shirts, and festival ethnic drops for higher local Shares.',
            ],
        };
    }

    if (params.apiKey?.trim()) {
        try {
            const condensed = posts.slice(0, 15).map((p) => ({
                item: `${p.fabric} ${p.category}`,
                format: p.postFormat,
                hook: p.aiHookStyle || 'template',
                hourIst: p.postedHourIst,
                reach: p.reachCount,
                saves: p.savesCount,
                shares: p.sharesCount,
                likes: p.likesCount,
                comments: p.commentsCount,
            }));

            const prompt = `You are the AI Social Media Manager for Zain Gents Palace (Menswear store in Nileshwar, Kerala).
Analyze these real Instagram & Facebook post metrics and give crisp, practical advice the store owner can act on today:
Current daily schedule: ${params.currentPostTimeIst} IST
Calculated top hour: ${params.learnedBestHourIst || 'not enough data yet'}
Data: ${JSON.stringify(condensed)}

Return JSON:
{
  "summaryText": "2-sentence summary of what is working best right now",
  "recommendations": ["actionable tip 1", "actionable tip 2", "actionable tip 3"]
}`;
            const ai = await callGeminiJson<{ summaryText: string; recommendations: string[] }>(
                params.apiKey,
                [{ text: prompt }],
                fetcher
            );
            if (ai?.summaryText && Array.isArray(ai.recommendations) && ai.recommendations.length) {
                return {
                    summaryText: String(ai.summaryText).trim(),
                    recommendations: ai.recommendations.slice(0, 4).map((r) => String(r).trim()).filter(Boolean),
                };
            }
        } catch {
            // Fall back cleanly to deterministic summary below
        }
    }

    const totalReach = posts.reduce((s, p) => s + p.reachCount, 0);
    const totalSavesShares = posts.reduce((s, p) => s + p.savesCount + p.sharesCount, 0);
    const best = [...posts].sort((a, b) => b.engagementScore - a.engagementScore)[0];
    return {
        summaryText: `Tracked ${posts.length} published posts with ${totalReach} total reach and ${totalSavesShares} saves/shares. Best performer so far: ${best.fabric} ${best.category} (${best.postFormat}).`,
        recommendations: [
            `Shoot more ${best.fabric} ${best.category} drops — this style leads your current engagement.`,
            params.learnedBestHourIst
                ? `Peak audience response observed around ${params.learnedBestHourIst} IST.`
                : 'Keep posting 1 product daily so the optimizer gathers enough hourly reach data.',
            'Try Auto-Reel mode on multi-color uploads to reach new local Nileshwar/Kasaragod shoppers.',
        ],
    };
}

/**
 * Classifies an incoming Instagram comment and writes a concise store reply.
 */
export async function draftOrClassifyComment(
    params: {
        apiKey?: string;
        commentText: string;
        username?: string;
        category: string;
        fabric: string;
        sizes: string;
    },
    fetcher: typeof fetch = fetch
): Promise<CommentClassificationResult> {
    const text = String(params.commentText || '').trim();
    if (params.apiKey?.trim()) {
        try {
            const prompt = `Classify this Instagram comment on a Zain Gents Palace post (${params.fabric} ${params.category}, Sizes: ${params.sizes || 'M, L, XL'}) and write a friendly reply under 160 characters.
Comment by @${params.username || 'customer'}: "${text}"
Rules:
- For buying questions (price, size, color, delivery, location): category="BUYING_INQUIRY", tell them available sizes/store (Chirammal Tower, Nileshwar) and invite them to WhatsApp https://wa.me/917907814523 for instant price & booking. Do not invent prices.
- For compliments/emojis: category="PRAISE", write a short warm thank-you inviting them to visit.
- For spam/bots/rude comments: category="SPAM_OR_NEGATIVE", replyText="".
Return JSON: {"category": "BUYING_INQUIRY | PRAISE | SPAM_OR_NEGATIVE", "replyText": "..."}`;

            const parsed = await callGeminiJson<CommentClassificationResult>(
                params.apiKey,
                [{ text: prompt }],
                fetcher
            );
            return {
                category: parsed.category || 'BUYING_INQUIRY',
                replyText: String(parsed.replyText || '').trim(),
            };
        } catch {
            // Fall through to lightweight rule fallback
        }
    }

    const lower = text.toLowerCase();
    if (/(promo|follow back|dm me for collab|http|bit\.ly)/i.test(lower)) {
        return { category: 'SPAM_OR_NEGATIVE', replyText: '' };
    }
    if (/(price|pp|cost|rate|size|xl|xxl|avail|delivery|location|where|shop|dm|book|color)/i.test(lower) || lower.includes('?')) {
        return {
            category: 'BUYING_INQUIRY',
            replyText: `Hi! Available in ${params.sizes || 'regular sizes'} at Zain Gents Palace, Nileshwar. WhatsApp us for price & instant booking: https://wa.me/917907814523`,
        };
    }
    return {
        category: 'PRAISE',
        replyText: 'Thank you so much! Visit Zain Gents Palace, Raja Road, Nileshwar or WhatsApp https://wa.me/917907814523 anytime.',
    };
}
