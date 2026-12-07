export interface SocialCaptionInput {
    category: string;
    fabric: string;
    sizes: string[];
    styleNote?: string;
}

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export const SOCIAL_CATEGORIES = [
    'Shirt',
    'T-Shirt',
    'Trouser',
    'Jeans',
    'Kurta',
    'Formal Set',
    'Casual Wear',
] as const;

export const SOCIAL_FABRICS = [
    'Pure Cotton',
    'Pure Linen',
    'Satin',
    'Denim',
    'Oxford Cotton',
    'Cotton Blend',
    'Twill',
    'Rayon',
] as const;

export const SOCIAL_SIZE_PRESETS = [
    'S',
    'M',
    'L',
    'XL',
    'XXL',
    '38',
    '40',
    '42',
    '44',
    '28',
    '30',
    '32',
    '34',
    '36',
] as const;

const FABRIC_DESCRIPTIONS: Record<string, string> = {
    'Pure Cotton': 'Soft, breathable pure cotton crafted for all-day Kerala weather comfort.',
    'Pure Linen': 'Lightweight, airy pure linen with effortless drape and crisp texture.',
    Satin: 'Smooth satin finish with a subtle, refined sheen for evening and occasion wear.',
    Denim: 'Durable washed denim built for sharp everyday fit and lasting comfort.',
    'Oxford Cotton': 'Structured Oxford weave cotton that stays sharp from morning to night.',
    'Cotton Blend': 'Wrinkle-resistant cotton blend balancing crisp structure and easy comfort.',
    Twill: 'Rich diagonal twill weave with structured fall and premium handfeel.',
    Rayon: 'Fluid, cool-touch rayon that drapes effortlessly with minimal creasing.',
};

function toHashtag(text: string): string {
    const cleaned = text.replace(/[^a-zA-Z0-9]+/g, '');
    return cleaned ? `#${cleaned}` : '';
}

const LOCAL_REACH_PAIRS: ReadonlyArray<[string, string]> = [
    ['#KeralaMensWear', '#KasaragodShopping'],
    ['#KeralaMensStyle', '#KannurFashion'],
    ['#MensWearKerala', '#NileshwarShopping'],
    ['#MalabarMensWear', '#KasaragodStyle'],
    ['#MensFashionKerala', '#KannurMensWear'],
];

const CATEGORY_REACH_TAGS: Record<string, string[]> = {
    Shirt: ['#MensShirts', '#CasualShirtsForMen', '#MensCasualShirt'],
    'T-Shirt': ['#MensTShirts', '#CasualTeesMen', '#MensStreetwearIndia'],
    Trouser: ['#MensTrousers', '#ChinosForMen', '#MensFormalWear'],
    Jeans: ['#MensJeans', '#DenimForMen', '#CasualMensWear'],
    Kurta: ['#MensKurtas', '#MensEthnicWear', '#FestiveWearMen'],
    'Formal Set': ['#MensFormalWear', '#OfficeWearMen', '#ClassicMensStyle'],
    'Casual Wear': ['#MensCasualWear', '#MensEverydayStyle', '#WeekendLookMen'],
};

const FABRIC_REACH_TAGS: Record<string, string[]> = {
    'Pure Cotton': ['#CottonShirts', '#PureCottonWear', '#BreathableShirts'],
    'Pure Linen': ['#PureLinen', '#LinenShirts', '#SummerShirtsMen'],
    Satin: ['#SatinShirt', '#EveningWearMen', '#PartyWearMen'],
    Denim: ['#DenimStyle', '#IndigoWear', '#RuggedMensWear'],
    'Oxford Cotton': ['#OxfordShirt', '#SmartCasualShirt', '#MensButtonDown'],
    'Cotton Blend': ['#DailyWearMen', '#EasyCareShirts', '#ComfortFitMen'],
    Twill: ['#TwillShirt', '#TexturedShirt', '#WinterLayeringMen'],
    Rayon: ['#BreezyWear', '#ResortWearMen', '#RelaxedFitShirt'],
};

const OCCASION_REACH_TAGS = [
    '#SmartCasualMen',
    '#MensOutfitIdeas',
    '#WeekendLookMen',
    '#MensStyleIndia',
    '#MinimalMensWear',
];

/**
 * Picks 5 focused, high-discovery hashtags (local Kerala/Malabar intent + garment + fabric + style)
 * without zero-reach brand vanity tags.
 */
export function buildReachHashtags(input: SocialCaptionInput, variantSeed: number = 0): string[] {
    const seed = Math.abs(Math.floor(variantSeed));
    const category = (input.category || 'Shirt').trim();
    const fabric = (input.fabric || 'Pure Cotton').trim();

    const [localPrimary, localSecondary] = LOCAL_REACH_PAIRS[seed % LOCAL_REACH_PAIRS.length];
    const catPool = CATEGORY_REACH_TAGS[category] || [toHashtag(`Mens${category}`) || '#MensWear'];
    const fabPool = FABRIC_REACH_TAGS[fabric] || [toHashtag(fabric) || '#MensFashion'];

    const catTag = catPool[seed % catPool.length];
    const fabTag = fabPool[seed % fabPool.length];
    const occasionTag = OCCASION_REACH_TAGS[(seed + 2) % OCCASION_REACH_TAGS.length];

    const picked: string[] = [];
    for (const tag of [localPrimary, localSecondary, catTag, fabTag, occasionTag]) {
        if (tag && !picked.includes(tag)) {
            picked.push(tag);
        }
    }
    return picked.slice(0, 5);
}

/**
 * Builds varied, engagement-focused social captions with searchable keywords and 5 targeted reach tags.
 */
export function generateSocialCaption(input: SocialCaptionInput, variantSeed: number = 0): string {
    const category = (input.category || 'Shirt').trim();
    const fabric = (input.fabric || 'Pure Cotton').trim();
    const sizesList = (input.sizes || []).map((s) => s.trim()).filter(Boolean);
    const sizesLabel = sizesList.length ? sizesList.join(', ') : 'All Regular Sizes';
    const note = (input.styleNote || '').trim();

    const fabricBlurb =
        FABRIC_DESCRIPTIONS[fabric] ||
        `Premium ${fabric.toLowerCase()} finish tailored for clean fit and everyday comfort.`;

    const openers = [
        `Men's ${fabric} ${category} — clean silhouette built for daily comfort & sharp looks.`,
        `Searching for crisp ${fabric} ${category} fits in Nileshwar & Kasaragod? This one stays sharp all day.`,
        `Smart-casual upgrade: breathable ${fabric} ${category} crafted for Kerala weather.`,
        `Clean, versatile ${fabric} ${category} — wear it buttoned up for work or relaxed on weekends.`,
        `Everyday favorite in store now: ${fabric} ${category} with effortless drape and clean finish.`,
        `Sharp proportions, soft ${fabric.toLowerCase()} feel — made to pair effortlessly with chinos or denim.`,
    ];

    const engagementCues = [
        'Save this post for your next outfit pick or DM us with your size:',
        'Would you style this for work or weekend outings? Message us on WhatsApp to check stock:',
        'Send this to a friend who wears clean casuals, or WhatsApp us to reserve yours:',
        'Check colour & size availability straight on WhatsApp:',
    ];

    const seed = Math.abs(Math.floor(variantSeed));
    const lines: string[] = [openers[seed % openers.length], ''];
    lines.push(fabricBlurb);
    if (note) {
        lines.push(`Style highlight: ${note}`);
    }
    lines.push(`Available Sizes: ${sizesLabel}`);
    lines.push('');
    lines.push(engagementCues[seed % engagementCues.length]);
    lines.push('https://wa.me/917907814523');
    lines.push('');
    lines.push('Zain Gents Palace | Chirammal Tower, Raja Road, Nileshwar');

    const tags = buildReachHashtags(input, seed);
    lines.push('');
    lines.push(tags.join(' '));

    return lines.join('\n');
}

export interface NormalizedSocialImage {
    dataUrl: string;
    base64Data: string;
    mimeType: string;
}

/**
 * Normalizes any phone camera photo to an Instagram-safe 4:5 (1080x1350) JPEG
 * using a clean padded frame if needed so no collars/edges are cropped and IG never rejects aspect ratio.
 */
export async function normalizeSocialImageForMeta(
    fileOrDataUrl: File | string,
    targetAspect: '4:5' | '1:1' = '4:5'
): Promise<NormalizedSocialImage> {
    const srcUrl =
        typeof fileOrDataUrl === 'string'
            ? fileOrDataUrl
            : await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(String(reader.result || ''));
                  reader.onerror = () => reject(new Error('Could not read selected image'));
                  reader.readAsDataURL(fileOrDataUrl);
              });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode photo'));
        el.src = srcUrl;
    });

    const width = 1080;
    const height = targetAspect === '1:1' ? 1080 : 1350;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable in browser');

    // Clean warm-neutral studio background so tall portrait photos never get cropped
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);

    const ratio = img.width / img.height;
    const targetRatio = width / height;

    // Cover cleanly when close to target aspect ratio; contain nicely if extra tall/wide
    const needsContain = ratio < 0.72 || ratio > 1.35;
    if (needsContain) {
        const scale = Math.min(width / img.width, height / img.height);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        ctx.drawImage(img, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
    } else {
        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;
        if (ratio > targetRatio) {
            sw = img.height * targetRatio;
            sx = (img.width - sw) / 2;
        } else {
            sh = img.width / targetRatio;
            sy = (img.height - sh) / 2;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const commaIdx = dataUrl.indexOf(',');
    return {
        dataUrl,
        base64Data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
        mimeType: 'image/jpeg',
    };
}

export type SocialCommentMode = 'OFF' | 'DRAFT' | 'AUTO_REPLY';
export type SocialPostFormat = 'CAROUSEL' | 'REEL' | 'SINGLE';

export interface SocialConfigData {
    fbPageId: string;
    igUserId: string;
    publicApiBaseUrl: string;
    postTimeIst: string;
    defaultTargetFacebook: boolean;
    defaultTargetInstagram: boolean;
    hasAccessToken: boolean;
    maskedAccessToken: string;
    hasGeminiKey?: boolean;
    maskedGeminiKey?: string;
    aiAutoCaptions?: boolean;
    aiAutoOptimizeTime?: boolean;
    aiCommentMode?: SocialCommentMode;
    aiLastActionNote?: string;
    aiLastInsightsSyncAt?: string;
}

export interface SocialQueueMediaItem {
    id: string;
    sortOrder: number;
    mimeType: string;
}

export interface SocialQueueItemData {
    id: string;
    category: string;
    fabric: string;
    sizes: string;
    caption: string;
    postFormat?: string;
    aiHookStyle?: string | null;
    aiVisualSummary?: string | null;
    targetFacebook: boolean;
    targetInstagram: boolean;
    scheduledFor: string;
    status: 'QUEUED' | 'PUBLISHING' | 'PUBLISHED' | 'PARTIAL' | 'FAILED' | 'CANCELLED' | 'DELETED';
    fbPostId?: string | null;
    igMediaId?: string | null;
    reachCount?: number;
    likesCount?: number;
    commentsCount?: number;
    sharesCount?: number;
    savesCount?: number;
    engagementScore?: number;
    error?: string | null;
    publishedAt?: string | null;
    media: SocialQueueMediaItem[];
}

export interface SocialCommentReplyData {
    id: string;
    postId: string;
    igCommentId: string;
    username?: string | null;
    commentText: string;
    replyText?: string | null;
    category: string;
    status: string;
    createdAt: string;
    post?: { category: string; fabric: string; caption: string };
}

export interface SocialAnalyticsData {
    kpis: {
        publishedCount: number;
        totalReach: number;
        totalSaves: number;
        totalShares: number;
        currentPostTimeIst: string;
        learnedBestHourIst: string | null;
        topFabric: string | null;
        topFormat: string | null;
    };
    strategy: {
        summaryText: string;
        recommendations: string[];
        createdAt: string;
    } | null;
    lastActionNote: string;
    lastInsightsSyncAt: string;
    pendingComments: SocialCommentReplyData[];
    recentReplies: SocialCommentReplyData[];
}

export function formatIstDateTime(iso: string): string {
    try {
        return new Date(iso).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });
    } catch {
        return iso;
    }
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function toIstDateInputValue(isoOrDate: string | Date = new Date()): string {
    const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
    if (Number.isNaN(d.getTime())) return '';
    return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function toIstTimeInputValue(isoOrDate: string | Date = new Date()): string {
    const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
    if (Number.isNaN(d.getTime())) return '18:30';
    return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

export function istDateAndTimeToIso(dateStr: string, timeIst: string = '18:30'): string {
    const dateMatch = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const timeMatch = String(timeIst || '18:30').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!dateMatch) {
        return new Date().toISOString();
    }
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const hour = timeMatch ? Math.max(0, Math.min(23, Number(timeMatch[1]))) : 18;
    const minute = timeMatch ? Math.max(0, Math.min(59, Number(timeMatch[2]))) : 30;
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - IST_OFFSET_MS;
    return new Date(utcMs).toISOString();
}

export function computeClientUpcomingSlots(
    existingScheduledIsoList: string[],
    postTimeIst: string = '18:30',
    count: number = 1,
    startDateIst?: string
): string[] {
    const timeMatch = String(postTimeIst || '18:30').trim().match(/^(\d{1,2}):(\d{2})$/);
    const hour = timeMatch ? Math.max(0, Math.min(23, Number(timeMatch[1]))) : 18;
    const minute = timeMatch ? Math.max(0, Math.min(59, Number(timeMatch[2]))) : 30;

    const occupiedDays = new Set(
        existingScheduledIsoList
            .map((iso) => toIstDateInputValue(iso))
            .filter(Boolean)
    );

    const now = new Date();
    const minAnchorMs = startDateIst
        ? new Date(istDateAndTimeToIso(startDateIst, `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`)).getTime() - 1
        : now.getTime() + 120_000;

    const istBase = new Date((startDateIst ? new Date(`${startDateIst}T00:00:00Z`).getTime() : now.getTime() + IST_OFFSET_MS));
    const baseUtcMidnight = Date.UTC(istBase.getUTCFullYear(), istBase.getUTCMonth(), istBase.getUTCDate());

    const slots: string[] = [];
    for (let offsetDays = 0; offsetDays < 365 && slots.length < count; offsetDays++) {
        const candidateMs =
            baseUtcMidnight + offsetDays * 24 * 60 * 60 * 1000 + (hour * 60 + minute) * 60 * 1000 - IST_OFFSET_MS;
        if (candidateMs <= minAnchorMs) continue;
        const candidateIso = new Date(candidateMs).toISOString();
        const dayKey = toIstDateInputValue(candidateIso);
        if (!occupiedDays.has(dayKey)) {
            occupiedDays.add(dayKey);
            slots.push(candidateIso);
        }
    }
    return slots;
}

export interface DailyPostDraftItem {
    id: string;
    photo: NormalizedSocialImage;
    category: string;
    fabric: string;
    sizes: string[];
    caption: string;
    dateIst: string;
    timeIst: string;
    aiHookStyle?: string | null;
    aiVisualSummary?: string | null;
    analyzingAi?: boolean;
}

export function recalculateDailyDraftDates(
    drafts: DailyPostDraftItem[],
    occupiedScheduledIsos: string[],
    defaultTimeIst: string = '18:30',
    startDateIst?: string
): DailyPostDraftItem[] {
    if (!drafts.length) return drafts;
    const upcomingSlots = computeClientUpcomingSlots(
        occupiedScheduledIsos,
        defaultTimeIst,
        drafts.length,
        startDateIst || undefined
    );
    return drafts.map((d, idx) => {
        const slotIso = upcomingSlots[idx];
        return {
            ...d,
            dateIst: slotIso ? toIstDateInputValue(slotIso) : d.dateIst,
            timeIst: defaultTimeIst || d.timeIst || '18:30',
        };
    });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

/**
 * Generates an H.264 9:16 vertical MP4 Reel directly in the browser using WebCodecs + mp4-muxer
 * (no server FFmpeg binary needed). Returns base64 MP4 or null if WebCodecs is unsupported.
 */
export async function buildBrowserReelMp4(
    photos: Array<{ dataUrl: string }>,
    bannerLabel: string = 'ZAIN GENTS PALACE'
): Promise<string | null> {
    if (
        typeof VideoEncoder === 'undefined' ||
        typeof VideoFrame === 'undefined' ||
        !photos.length
    ) {
        return null;
    }

    const width = 720;
    const height = 1280;
    const fps = 12;
    const codecs = ['avc1.42E01F', 'avc1.4D401F', 'avc1.42001E'];

    let supportedCodec: string | null = null;
    for (const codec of codecs) {
        try {
            const check = await VideoEncoder.isConfigSupported({
                codec,
                width,
                height,
                bitrate: 2_200_000,
                framerate: fps,
            });
            if (check.supported) {
                supportedCodec = codec;
                break;
            }
        } catch {
            // Try next H.264 profile
        }
    }
    if (!supportedCodec) return null;

    const loadedImages = await Promise.all(
        photos.slice(0, 10).map(
            (p) =>
                new Promise<HTMLImageElement>((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve(img);
                    img.onerror = () => reject(new Error('Image load failed'));
                    img.src = p.dataUrl;
                })
        )
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
        target,
        video: { codec: 'avc', width, height, frameRate: fps },
        fastStart: 'in-memory',
    });

    const encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: () => {},
    });

    encoder.configure({
        codec: supportedCodec,
        width,
        height,
        bitrate: 2_200_000,
        framerate: fps,
    });

    const framesPerSlide = loadedImages.length === 1 ? 36 : 24; // ~2-3 sec total/slide
    let frameIndex = 0;

    for (let slideIdx = 0; slideIdx < loadedImages.length; slideIdx++) {
        const img = loadedImages[slideIdx];
        for (let f = 0; f < framesPerSlide; f++) {
            const progress = framesPerSlide > 1 ? f / (framesPerSlide - 1) : 0;
            const zoom = 1 + progress * 0.06;

            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, width, height);

            const baseScale = Math.min((width * 0.94) / img.width, (height * 0.72) / img.height);
            const drawW = img.width * baseScale * zoom;
            const drawH = img.height * baseScale * zoom;
            const drawX = (width - drawW) / 2;
            const drawY = (height - drawH) / 2;
            ctx.drawImage(img, drawX, drawY, drawW, drawH);

            // Subtle store header pill
            ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.fillRect(0, 0, width, 92);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 26px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(bannerLabel.toUpperCase(), width / 2, 56);

            // Bottom slide pill
            if (loadedImages.length > 1) {
                ctx.fillStyle = 'rgba(16, 185, 129, 0.92)';
                ctx.fillRect(width / 2 - 90, height - 110, 180, 44);
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 22px sans-serif';
                ctx.fillText(`COLOR ${slideIdx + 1} / ${loadedImages.length}`, width / 2, height - 80);
            }

            const timestampUs = Math.round((frameIndex * 1_000_000) / fps);
            const durationUs = Math.round(1_000_000 / fps);
            const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
            encoder.encode(frame, { keyFrame: f === 0 });
            frame.close();
            frameIndex += 1;
        }
    }

    await encoder.flush();
    encoder.close();
    muxer.finalize();

    return uint8ArrayToBase64(new Uint8Array(target.buffer));
}
