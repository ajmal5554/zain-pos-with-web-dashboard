export interface SocialCaptionInput {
    category: string;
    fabric: string;
    sizes: string[];
    styleNote?: string;
}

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

/**
 * Builds varied, zero-typing social captions centered on Fabric & Sizes for Zain Gents Palace.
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
        `Fresh off the rack — ${fabric} ${category} Collection.`,
        `New Arrival at Zain Gents Palace: ${fabric} ${category}.`,
        `Step into effortless style with our ${fabric} ${category}.`,
        `Just landed in store — crisp ${fabric} ${category} pieces.`,
        `Upgrade your wardrobe with timeless ${fabric} ${category}.`,
        `Handpicked ${fabric} ${category} — tailored for a sharp silhouette.`,
        `Elevate your everyday look in breathable ${fabric}.`,
        `Now available in store: ${fabric} ${category} editions.`,
    ];

    const idx = Math.abs(Math.floor(variantSeed)) % openers.length;
    const lines: string[] = [openers[idx], ''];
    lines.push(fabricBlurb);
    if (note) {
        lines.push(`Style: ${note}`);
    }
    lines.push(`Available Sizes: ${sizesLabel}`);
    lines.push('');
    lines.push('DM us or message on WhatsApp to check color availability & reserve yours:');
    lines.push('https://wa.me/919037106449');
    lines.push('');
    lines.push('Zain Gents Palace | Chirammal Tower, Raja Road, Nileshwar');

    const tags = [
        '#ZainGentsPalace',
        '#Nileshwar',
        '#Kasaragod',
        '#MensWear',
        '#MensFashionIndia',
        toHashtag(fabric),
        toHashtag(`${fabric}${category}`),
        toHashtag(category),
    ].filter(Boolean);

    lines.push('');
    lines.push(Array.from(new Set(tags)).join(' '));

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
