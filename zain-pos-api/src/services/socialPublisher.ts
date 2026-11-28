import { PrismaClient } from '@prisma/client';

export const SOCIAL_CONFIG_KEY = 'SOCIAL_AUTOPOST_CONFIG';

export interface SocialAutoPostConfig {
    fbPageId: string;
    igUserId: string;
    accessToken: string;
    publicApiBaseUrl: string;
    postTimeIst: string; // HH:mm in Asia/Kolkata, e.g. "18:30"
    defaultTargetFacebook: boolean;
    defaultTargetInstagram: boolean;
}

export const DEFAULT_SOCIAL_CONFIG: SocialAutoPostConfig = {
    fbPageId: '1468991686301716',
    igUserId: '17841466690676911',
    accessToken: '',
    publicApiBaseUrl: 'https://zain-pos-with-web-dashboard.onrender.com',
    postTimeIst: '18:30',
    defaultTargetFacebook: true,
    defaultTargetInstagram: true,
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function parseIstTime(postTimeIst?: string): { hour: number; minute: number } {
    const match = String(postTimeIst || '18:30').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return { hour: 18, minute: 30 };
    const hour = Math.max(0, Math.min(23, Number(match[1])));
    const minute = Math.max(0, Math.min(59, Number(match[2])));
    return { hour, minute };
}

function getIstDayKey(date: Date): string {
    const shifted = new Date(date.getTime() + IST_OFFSET_MS);
    return shifted.toISOString().slice(0, 10);
}

/**
 * Computes the next available daily slot at `postTimeIst` (Asia/Kolkata),
 * skipping any IST calendar date already occupied by an existing queued/published post.
 */
export function computeNextSocialSlot(
    existingDates: Date[],
    postTimeIst: string = '18:30',
    now: Date = new Date()
): Date {
    const { hour, minute } = parseIstTime(postTimeIst);
    const occupiedDays = new Set(existingDates.map((d) => getIstDayKey(d)));

    const istNow = new Date(now.getTime() + IST_OFFSET_MS);
    const baseUtcMidnight = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());

    for (let offsetDays = 0; offsetDays < 365; offsetDays++) {
        const candidateUtcMs =
            baseUtcMidnight + offsetDays * 24 * 60 * 60 * 1000 + (hour * 60 + minute) * 60 * 1000 - IST_OFFSET_MS;
        const candidate = new Date(candidateUtcMs);
        // Require at least 2 minutes lead time if scheduling for today
        if (candidate.getTime() <= now.getTime() + 120_000) {
            continue;
        }
        const dayKey = getIstDayKey(candidate);
        if (!occupiedDays.has(dayKey)) {
            return candidate;
        }
    }

    return new Date(now.getTime() + 24 * 60 * 60 * 1000);
}

export async function loadSocialConfig(prisma: PrismaClient): Promise<SocialAutoPostConfig> {
    try {
        const row = await prisma.setting.findUnique({ where: { key: SOCIAL_CONFIG_KEY } });
        if (row?.value) {
            return { ...DEFAULT_SOCIAL_CONFIG, ...JSON.parse(row.value) };
        }
    } catch (err) {
        console.warn('Failed to parse SOCIAL_AUTOPOST_CONFIG:', err);
    }
    return { ...DEFAULT_SOCIAL_CONFIG };
}

export function maskSocialConfig(config: SocialAutoPostConfig) {
    const cleanToken = (config.accessToken || '').trim();
    const maskedToken =
        cleanToken.length > 10
            ? `${cleanToken.slice(0, 6)}...${cleanToken.slice(-4)}`
            : cleanToken
              ? '****'
              : '';
    return {
        fbPageId: config.fbPageId,
        igUserId: config.igUserId,
        publicApiBaseUrl: config.publicApiBaseUrl,
        postTimeIst: config.postTimeIst,
        defaultTargetFacebook: config.defaultTargetFacebook,
        defaultTargetInstagram: config.defaultTargetInstagram,
        hasAccessToken: Boolean(cleanToken),
        maskedAccessToken: maskedToken,
    };
}

async function resolvePageAccessToken(pageId: string, systemOrUserToken: string): Promise<string> {
    try {
        const res = await fetch(
            `https://graph.facebook.com/v22.0/${encodeURIComponent(pageId)}?fields=access_token`,
            { headers: { Authorization: `Bearer ${systemOrUserToken}` } }
        );
        const data: any = await res.json().catch(() => ({}));
        if (res.ok && typeof data?.access_token === 'string' && data.access_token.trim()) {
            return data.access_token.trim();
        }
    } catch {
        // Fallback to provided token
    }
    return systemOrUserToken;
}

async function waitForIgContainerReady(containerId: string, token: string): Promise<void> {
    for (let attempt = 0; attempt < 12; attempt++) {
        const res = await fetch(
            `https://graph.facebook.com/v22.0/${encodeURIComponent(containerId)}?fields=status_code,status`,
            { headers: { Authorization: `Bearer ${token}` } }
        );
        const data: any = await res.json().catch(() => ({}));
        const statusCode = String(data?.status_code || '').toUpperCase();
        if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') return;
        if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
            throw new Error(`Instagram media processing failed (${data?.status || statusCode})`);
        }
        await new Promise((r) => setTimeout(r, 1500));
    }
}

export async function publishToFacebookPage(
    pageId: string,
    token: string,
    imageUrls: string[],
    caption: string,
    fetcher: typeof fetch = fetch
): Promise<string> {
    if (!pageId || !token) throw new Error('Facebook Page ID or Access Token missing.');
    if (!imageUrls.length) throw new Error('No images provided for Facebook post.');

    const pageToken = await resolvePageAccessToken(pageId, token);

    if (imageUrls.length === 1) {
        const res = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(pageId)}/photos`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${pageToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                url: imageUrls[0],
                caption,
                published: true,
            }),
        });
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data?.error?.message || `Facebook API HTTP ${res.status}`);
        }
        return String(data?.post_id || data?.id || '');
    }

    // Multi-photo Facebook post via unpublished photos + feed attached_media (parallel upload)
    const uploadedIds = await Promise.all(
        imageUrls.map(async (url) => {
            const upRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(pageId)}/photos`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${pageToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    url,
                    published: false,
                }),
            });
            const upData: any = await upRes.json().catch(() => ({}));
            if (!upRes.ok || !upData?.id) {
                throw new Error(upData?.error?.message || `Facebook multi-photo upload failed (HTTP ${upRes.status})`);
            }
            return { media_fbid: String(upData.id) };
        })
    );
    const mediaIds: Array<{ media_fbid: string }> = uploadedIds;

    const feedRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(pageId)}/feed`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${pageToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            message: caption,
            attached_media: mediaIds,
        }),
    });
    const feedData: any = await feedRes.json().catch(() => ({}));
    if (!feedRes.ok) {
        throw new Error(feedData?.error?.message || `Facebook feed publish failed (HTTP ${feedRes.status})`);
    }
    return String(feedData?.id || '');
}

export async function publishToInstagram(
    igUserId: string,
    token: string,
    imageUrls: string[],
    caption: string,
    fetcher: typeof fetch = fetch
): Promise<string> {
    if (!igUserId || !token) throw new Error('Instagram User ID or Access Token missing.');
    if (!imageUrls.length) throw new Error('No images provided for Instagram post.');

    let creationId = '';

    if (imageUrls.length === 1) {
        const res = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                image_url: imageUrls[0],
                caption,
            }),
        });
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok || !data?.id) {
            throw new Error(data?.error?.message || `Instagram container error (HTTP ${res.status})`);
        }
        creationId = String(data.id);
    } else {
        // Carousel for 2-10 color variants (parallel slide creation)
        const childIds = await Promise.all(
            imageUrls.slice(0, 10).map(async (url) => {
                const childRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media`, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        image_url: url,
                        is_carousel_item: true,
                    }),
                });
                const childData: any = await childRes.json().catch(() => ({}));
                if (!childRes.ok || !childData?.id) {
                    throw new Error(childData?.error?.message || `Instagram carousel item error (HTTP ${childRes.status})`);
                }
                const cid = String(childData.id);
                if (fetcher === fetch) await waitForIgContainerReady(cid, token);
                return cid;
            })
        );

        const parentRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                media_type: 'CAROUSEL',
                children: childIds,
                caption,
            }),
        });
        const parentData: any = await parentRes.json().catch(() => ({}));
        if (!parentRes.ok || !parentData?.id) {
            throw new Error(parentData?.error?.message || `Instagram carousel container error (HTTP ${parentRes.status})`);
        }
        creationId = String(parentData.id);
    }

    if (fetcher === fetch) await waitForIgContainerReady(creationId, token);

    const pubRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media_publish`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ creation_id: creationId }),
    });
    const pubData: any = await pubRes.json().catch(() => ({}));
    if (!pubRes.ok || !pubData?.id) {
        throw new Error(pubData?.error?.message || `Instagram publish failed (HTTP ${pubRes.status})`);
    }
    return String(pubData.id);
}

export async function publishSocialQueueItem(prisma: PrismaClient, postId: string) {
    const item = await prisma.socialQueueItem.findUnique({
        where: { id: postId },
        include: { media: { orderBy: { sortOrder: 'asc' }, select: { id: true, sortOrder: true } } },
    });
    if (!item) throw new Error('Scheduled social post not found.');
    if (!item.media.length) throw new Error('Post has no attached photos.');

    const config = await loadSocialConfig(prisma);
    if (!config.accessToken) {
        throw new Error('Social Access Token is not configured yet.');
    }

    const baseUrl = (config.publicApiBaseUrl || DEFAULT_SOCIAL_CONFIG.publicApiBaseUrl).replace(/\/+$/, '');
    const imageUrls = item.media.map((m) => `${baseUrl}/api/social/media/${m.id}.jpg`);

    await prisma.socialQueueItem.update({
        where: { id: item.id },
        data: { status: 'PUBLISHING', error: null },
    });

    let fbPostId: string | null = item.fbPostId || null;
    let igMediaId: string | null = item.igMediaId || null;
    const errors: string[] = [];

    await Promise.all([
        item.targetFacebook && !fbPostId
            ? publishToFacebookPage(config.fbPageId, config.accessToken, imageUrls, item.caption)
                  .then((id) => {
                      fbPostId = id;
                  })
                  .catch((err: any) => {
                      errors.push(`Facebook: ${err.message}`);
                  })
            : Promise.resolve(),
        item.targetInstagram && !igMediaId
            ? publishToInstagram(config.igUserId, config.accessToken, imageUrls, item.caption)
                  .then((id) => {
                      igMediaId = id;
                  })
                  .catch((err: any) => {
                      errors.push(`Instagram: ${err.message}`);
                  })
            : Promise.resolve(),
    ]);

    const needFb = item.targetFacebook;
    const needIg = item.targetInstagram;
    const okFb = !needFb || Boolean(fbPostId);
    const okIg = !needIg || Boolean(igMediaId);

    const nextStatus =
        okFb && okIg
            ? 'PUBLISHED'
            : fbPostId || igMediaId
              ? 'PARTIAL'
              : 'FAILED';

    return prisma.socialQueueItem.update({
        where: { id: item.id },
        data: {
            status: nextStatus,
            fbPostId,
            igMediaId,
            error: errors.length ? errors.join(' | ') : null,
            publishedAt: nextStatus === 'PUBLISHED' || nextStatus === 'PARTIAL' ? new Date() : item.publishedAt,
        },
        include: { media: { orderBy: { sortOrder: 'asc' }, select: { id: true, sortOrder: true, mimeType: true } } },
    });
}

let schedulerRunning = false;

export async function processDueSocialPosts(prisma: PrismaClient): Promise<{ processed: number }> {
    if (schedulerRunning) return { processed: 0 };
    schedulerRunning = true;
    let processed = 0;

    try {
        const now = new Date();
        const dueItems = await prisma.socialQueueItem.findMany({
            where: {
                status: 'QUEUED',
                scheduledFor: { lte: now },
            },
            orderBy: { scheduledFor: 'asc' },
            take: 3,
            select: { id: true },
        });

        for (const due of dueItems) {
            try {
                await publishSocialQueueItem(prisma, due.id);
                processed++;
            } catch (err) {
                console.error('Failed publishing due social post:', due.id, err);
            }
        }
    } finally {
        schedulerRunning = false;
    }

    return { processed };
}
