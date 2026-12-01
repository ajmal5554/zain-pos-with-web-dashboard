export interface ExtractedInboundContent {
    type: string;
    body: string;
    mediaId: string | null;
    mediaMimeType: string | null;
}

const MAX_INBOUND_MEDIA_BYTES = 6 * 1024 * 1024; // 6 MB cap for DB safety

function formatReferralPrefix(msg: any): string {
    const ref = msg?.referral;
    if (!ref) return '';
    const title = ref.headline || ref.body || ref.source_url || '';
    const src = ref.source_type ? String(ref.source_type).toUpperCase() : 'AD/POST';
    return title ? `[From ${src}: ${String(title).trim()}]\n` : `[From ${src}]\n`;
}

/**
 * Extracts text body and Meta media metadata from an inbound WhatsApp Cloud API message.
 */
export function extractInboundMessageContent(msg: any): ExtractedInboundContent {
    const msgType = String(msg?.type || 'text');
    const refPrefix = formatReferralPrefix(msg);

    if (msgType === 'text') {
        return {
            type: 'text',
            body: `${refPrefix}${msg.text?.body || ''}`,
            mediaId: null,
            mediaMimeType: null,
        };
    }
    if (msgType === 'button') {
        return {
            type: 'button',
            body: `${refPrefix}${msg.button?.text || '[Quick Reply]'}`,
            mediaId: null,
            mediaMimeType: null,
        };
    }
    if (msgType === 'interactive') {
        const title =
            msg.interactive?.button_reply?.title ||
            msg.interactive?.list_reply?.title ||
            '[Interactive Reply]';
        return { type: 'interactive', body: `${refPrefix}${title}`, mediaId: null, mediaMimeType: null };
    }
    if (msgType === 'image') {
        const caption = msg.image?.caption ? msg.image.caption : 'Photo attachment';
        return {
            type: 'image',
            body: `${refPrefix}${caption}`,
            mediaId: msg.image?.id ? String(msg.image.id) : null,
            mediaMimeType: msg.image?.mime_type ? String(msg.image.mime_type) : 'image/jpeg',
        };
    }
    if (msgType === 'sticker') {
        return {
            type: 'sticker',
            body: 'Sticker',
            mediaId: msg.sticker?.id ? String(msg.sticker.id) : null,
            mediaMimeType: msg.sticker?.mime_type ? String(msg.sticker.mime_type) : 'image/webp',
        };
    }
    if (msgType === 'audio') {
        return {
            type: 'audio',
            body: 'Voice / audio message',
            mediaId: msg.audio?.id ? String(msg.audio.id) : null,
            mediaMimeType: msg.audio?.mime_type ? String(msg.audio.mime_type) : 'audio/ogg',
        };
    }
    if (msgType === 'video') {
        return {
            type: 'video',
            body: `${refPrefix}${msg.video?.caption ? msg.video.caption : 'Video attachment'}`,
            mediaId: msg.video?.id ? String(msg.video.id) : null,
            mediaMimeType: msg.video?.mime_type ? String(msg.video.mime_type) : 'video/mp4',
        };
    }
    if (msgType === 'document') {
        const label = msg.document?.filename || 'Document';
        const caption = msg.document?.caption ? ` — ${msg.document.caption}` : '';
        return {
            type: 'document',
            body: `${refPrefix}${label}${caption}`,
            mediaId: msg.document?.id ? String(msg.document.id) : null,
            mediaMimeType: msg.document?.mime_type ? String(msg.document.mime_type) : 'application/pdf',
        };
    }
    if (msgType === 'location' && msg.location) {
        const lat = msg.location.latitude;
        const lng = msg.location.longitude;
        const label = [msg.location.name, msg.location.address].filter(Boolean).join(', ') || 'Shared Location';
        const mapsUrl = lat !== undefined && lng !== undefined ? `\nhttps://maps.google.com/?q=${lat},${lng}` : '';
        return {
            type: 'location',
            body: `Location: ${label}${mapsUrl}`,
            mediaId: null,
            mediaMimeType: null,
        };
    }
    if (msgType === 'contacts' && Array.isArray(msg.contacts)) {
        const lines = msg.contacts.map((c: any) => {
            const cName = c?.name?.formatted_name || 'Contact';
            const phones = Array.isArray(c?.phones)
                ? c.phones.map((p: any) => p?.phone || p?.wa_id).filter(Boolean).join(', ')
                : '';
            return phones ? `${cName}: ${phones}` : cName;
        });
        return {
            type: 'contacts',
            body: `Shared Contact — ${lines.join(' | ') || 'vCard'}`,
            mediaId: null,
            mediaMimeType: null,
        };
    }
    if (msgType === 'reaction') {
        const emoji = msg.reaction?.emoji || '';
        return {
            type: 'reaction',
            body: emoji ? `Reacted ${emoji} to a message` : 'Removed a reaction',
            mediaId: null,
            mediaMimeType: null,
        };
    }
    if (msgType === 'order' && Array.isArray(msg.order?.product_items)) {
        const summary = msg.order.product_items
            .map((p: any) => `${p.product_retailer_id || 'Item'} × ${p.quantity || 1}`)
            .join(', ');
        return {
            type: 'order',
            body: `WhatsApp Catalog Order (${msg.order.product_items.length}): ${summary}${msg.order.text ? `\nNote: ${msg.order.text}` : ''}`,
            mediaId: null,
            mediaMimeType: null,
        };
    }
    if (msgType === 'unsupported') {
        const reason = msg.errors?.[0]?.title || msg.errors?.[0]?.message || 'Unsupported WhatsApp media (e.g. poll or view-once)';
        return { type: 'unsupported', body: `[${reason}]`, mediaId: null, mediaMimeType: null };
    }
    return { type: msgType, body: `${refPrefix}[${msgType} message]`, mediaId: null, mediaMimeType: null };
}

/**
 * Fetches inbound WhatsApp media bytes from Meta Graph API v22.0 using the shop's access token.
 */
export async function downloadMetaWhatsAppMedia(
    mediaId: string,
    accessToken: string,
    fetcher: typeof fetch = fetch
): Promise<{ base64: string; mimeType: string } | null> {
    if (!mediaId || !accessToken) return null;

    const metaRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(mediaId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        ...(fetcher === fetch ? { signal: AbortSignal.timeout(10000) } : {}),
    });
    const metaJson: any = await metaRes.json().catch(() => ({}));
    if (!metaRes.ok || !metaJson?.url) {
        return null;
    }

    const fileRes = await fetcher(String(metaJson.url), {
        headers: { Authorization: `Bearer ${accessToken}` },
        ...(fetcher === fetch ? { signal: AbortSignal.timeout(15000) } : {}),
    });
    if (!fileRes.ok) return null;

    const arrBuf = await fileRes.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_INBOUND_MEDIA_BYTES) {
        return null;
    }

    const mimeType =
        String(metaJson.mime_type || fileRes.headers.get('content-type') || 'application/octet-stream')
            .split(';')[0]
            .trim();

    return {
        base64: Buffer.from(arrBuf).toString('base64'),
        mimeType,
    };
}
