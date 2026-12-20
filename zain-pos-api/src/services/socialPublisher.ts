import { PrismaClient } from '@prisma/client';
import { buildReelMp4FromJpegs } from './socialReelBuilder';
import { notificationService } from './notificationService';
import { getShopId } from '../lib/runtime';

export const SOCIAL_CONFIG_KEY = 'SOCIAL_AUTOPOST_CONFIG';

export type SocialCommentMode = 'OFF' | 'DRAFT' | 'AUTO_REPLY';

export interface SocialAutoPostConfig {
    fbPageId: string;
    igUserId: string;
    accessToken: string;
    geminiApiKey: string;
    publicApiBaseUrl: string;
    postTimeIst: string; // HH:mm in Asia/Kolkata, e.g. "18:30"
    defaultTargetFacebook: boolean;
    defaultTargetInstagram: boolean;
    aiAutoCaptions: boolean;
    aiAutoOptimizeTime: boolean;
    aiCommentMode: SocialCommentMode;
    aiLastActionNote?: string;
    aiLastInsightsSyncAt?: string;
}

export const DEFAULT_SOCIAL_CONFIG: SocialAutoPostConfig = {
    fbPageId: '1468991686301716',
    igUserId: '17841466690676911',
    accessToken: '',
    geminiApiKey: '',
    publicApiBaseUrl: 'https://zain-pos-with-web-dashboard.onrender.com',
    postTimeIst: '18:30',
    defaultTargetFacebook: true,
    defaultTargetInstagram: true,
    aiAutoCaptions: true,
    aiAutoOptimizeTime: true,
    aiCommentMode: 'DRAFT',
    aiLastActionNote: '',
    aiLastInsightsSyncAt: '',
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
    now: Date = new Date(),
    notBeforeDate?: Date
): Date {
    const { hour, minute } = parseIstTime(postTimeIst);
    const occupiedDays = new Set(existingDates.map((d) => getIstDayKey(d)));

    const anchorDate = notBeforeDate && notBeforeDate.getTime() > now.getTime() ? notBeforeDate : now;
    const istAnchor = new Date(anchorDate.getTime() + IST_OFFSET_MS);
    const baseUtcMidnight = Date.UTC(istAnchor.getUTCFullYear(), istAnchor.getUTCMonth(), istAnchor.getUTCDate());
    const minMs = Math.max(now.getTime() + 120_000, notBeforeDate ? notBeforeDate.getTime() - 60_000 : 0);

    for (let offsetDays = 0; offsetDays < 365; offsetDays++) {
        const candidateUtcMs =
            baseUtcMidnight + offsetDays * 24 * 60 * 60 * 1000 + (hour * 60 + minute) * 60 * 1000 - IST_OFFSET_MS;
        const candidate = new Date(candidateUtcMs);
        // Require at least 2 minutes lead time if scheduling for today, and respect requested start date
        if (candidate.getTime() <= minMs) {
            continue;
        }
        const dayKey = getIstDayKey(candidate);
        if (!occupiedDays.has(dayKey)) {
            return candidate;
        }
    }

    return new Date(anchorDate.getTime() + 24 * 60 * 60 * 1000);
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

export function maskSecretValue(raw: string): string {
    const clean = (raw || '').trim();
    if (clean.length > 10) return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
    return clean ? '****' : '';
}

export function maskSocialConfig(config: SocialAutoPostConfig) {
    const cleanToken = (config.accessToken || '').trim();
    const cleanGemini = (config.geminiApiKey || '').trim();
    return {
        fbPageId: config.fbPageId,
        igUserId: config.igUserId,
        publicApiBaseUrl: config.publicApiBaseUrl,
        postTimeIst: config.postTimeIst,
        defaultTargetFacebook: config.defaultTargetFacebook,
        defaultTargetInstagram: config.defaultTargetInstagram,
        hasAccessToken: Boolean(cleanToken),
        maskedAccessToken: maskSecretValue(cleanToken),
        hasGeminiKey: Boolean(cleanGemini),
        maskedGeminiKey: maskSecretValue(cleanGemini),
        aiAutoCaptions: config.aiAutoCaptions !== false,
        aiAutoOptimizeTime: config.aiAutoOptimizeTime !== false,
        aiCommentMode: config.aiCommentMode || 'DRAFT',
        aiLastActionNote: config.aiLastActionNote || '',
        aiLastInsightsSyncAt: config.aiLastInsightsSyncAt || '',
    };
}

export async function resolvePageAccessToken(pageId: string, systemOrUserToken: string): Promise<string> {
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

async function waitForIgContainerReady(containerId: string, token: string, maxAttempts: number = 12): Promise<void> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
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
        await new Promise((r) => setTimeout(r, 2000));
    }
}

export async function publishReelToFacebookPage(
    pageId: string,
    token: string,
    videoUrl: string,
    description: string,
    fetcher: typeof fetch = fetch
): Promise<string> {
    if (!pageId || !token) throw new Error('Facebook Page ID or Access Token missing.');
    const pageToken = await resolvePageAccessToken(pageId, token);
    const res = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(pageId)}/videos`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${pageToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            file_url: videoUrl,
            description,
            published: true,
        }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data?.error?.message || `Facebook Video/Reel API HTTP ${res.status}`);
    }
    return String(data?.id || data?.post_id || '');
}

export async function publishReelToInstagram(
    igUserId: string,
    token: string,
    videoUrl: string,
    caption: string,
    fetcher: typeof fetch = fetch
): Promise<string> {
    if (!igUserId || !token) throw new Error('Instagram User ID or Access Token missing.');

    const createRes = await fetcher(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}/media`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            media_type: 'REELS',
            video_url: videoUrl,
            caption,
            share_to_feed: true,
        }),
    });
    const createData: any = await createRes.json().catch(() => ({}));
    if (!createRes.ok || !createData?.id) {
        throw new Error(createData?.error?.message || `Instagram Reel container error (HTTP ${createRes.status})`);
    }
    const creationId = String(createData.id);
    if (fetcher === fetch) await waitForIgContainerReady(creationId, token, 25);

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
        throw new Error(pubData?.error?.message || `Instagram Reel publish failed (HTTP ${pubRes.status})`);
    }
    return String(pubData.id);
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

export async function ensureReelAssetForPost(prisma: PrismaClient, postId: string): Promise<boolean> {
    const existingVideo = await prisma.socialMediaAsset.findFirst({
        where: { postId, mimeType: 'video/mp4' },
        select: { id: true },
    });
    if (existingVideo) return true;

    const photoAssets = await prisma.socialMediaAsset.findMany({
        where: { postId, NOT: { mimeType: 'video/mp4' } },
        orderBy: { sortOrder: 'asc' },
        select: { imageBase64: true },
    });
    if (!photoAssets.length) return false;

    try {
        const jpegs = photoAssets.map((a) => Buffer.from(a.imageBase64, 'base64'));
        const mp4 = await buildReelMp4FromJpegs(jpegs);
        await prisma.socialMediaAsset.create({
            data: {
                postId,
                sortOrder: 999,
                mimeType: 'video/mp4',
                imageBase64: mp4.toString('base64'),
            },
        });
        return true;
    } catch (err: any) {
        console.warn(`Reel MP4 build skipped for ${postId} (falling back to carousel):`, err?.message || err);
        return false;
    }
}

export async function publishSocialQueueItem(prisma: PrismaClient, postId: string) {
    const item = await prisma.socialQueueItem.findUnique({
        where: { id: postId },
        include: { media: { orderBy: { sortOrder: 'asc' }, select: { id: true, sortOrder: true, mimeType: true } } },
    });
    if (!item) throw new Error('Scheduled social post not found.');
    const photoAssets = item.media.filter((m) => m.mimeType !== 'video/mp4');
    const hasExistingVideo = item.media.some((m) => m.mimeType === 'video/mp4');
    if (!photoAssets.length && !hasExistingVideo) throw new Error('Post has no attached photos.');

    const config = await loadSocialConfig(prisma);
    if (!config.accessToken) {
        throw new Error('Social Access Token is not configured yet.');
    }

    const baseUrl = (config.publicApiBaseUrl || DEFAULT_SOCIAL_CONFIG.publicApiBaseUrl).replace(/\/+$/, '');
    const imageUrls = photoAssets.map((m) => `${baseUrl}/api/social/media/${m.id}.jpg`);

    let useReelVideo = item.postFormat === 'REEL' && (hasExistingVideo || (await ensureReelAssetForPost(prisma, item.id)));
    const videoUrl = `${baseUrl}/api/social/reel/${item.id}.mp4`;

    await prisma.socialQueueItem.update({
        where: { id: item.id },
        data: { status: 'PUBLISHING', error: null },
    });

    let fbPostId: string | null = item.fbPostId || null;
    let igMediaId: string | null = item.igMediaId || null;
    const errors: string[] = [];

    await Promise.all([
        item.targetFacebook && !fbPostId
            ? (useReelVideo
                  ? publishReelToFacebookPage(config.fbPageId, config.accessToken, videoUrl, item.caption)
                  : publishToFacebookPage(config.fbPageId, config.accessToken, imageUrls, item.caption)
              )
                  .then((id) => {
                      fbPostId = id;
                  })
                  .catch((err: any) => {
                      errors.push(`Facebook: ${err.message}`);
                  })
            : Promise.resolve(),
        item.targetInstagram && !igMediaId
            ? (useReelVideo
                  ? publishReelToInstagram(config.igUserId, config.accessToken, videoUrl, item.caption)
                  : publishToInstagram(config.igUserId, config.accessToken, imageUrls, item.caption)
              )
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
let nextDueChecked = false;
let nextDuePostMs: number | null = null;
const SCHEDULER_ERROR_BACKOFF_MS = 15 * 60_000;

export function invalidateSocialScheduleCache(): void {
    nextDueChecked = false;
    nextDuePostMs = null;
}

export async function processDueSocialPosts(prisma: PrismaClient): Promise<{ processed: number }> {
    if (schedulerRunning) return { processed: 0 };

    const nowMs = Date.now();
    // Skip querying Postgres when we already know no post is due yet (lets serverless Postgres auto-suspend).
    if (nextDueChecked && (nextDuePostMs === null || nowMs < nextDuePostMs)) {
        return { processed: 0 };
    }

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
                const updated = await publishSocialQueueItem(prisma, due.id);
                processed++;
                const isIssue = updated.status === 'FAILED' || updated.status === 'PARTIAL';
                void notificationService
                    .send({
                        shopId: String(getShopId()),
                        type: 'social_alert',
                        title: isIssue
                            ? `Social Auto-Post ${updated.status === 'FAILED' ? 'Failed' : 'Partial'}`
                            : 'Social Auto-Post Published',
                        message: isIssue
                            ? `${updated.category} (${updated.fabric}): ${String(updated.error || 'Check Social Queue').slice(0, 140)}`
                            : `${updated.category} (${updated.fabric}) went live on social channels.`,
                        referenceId: updated.id,
                        metadata: {
                            postId: updated.id,
                            status: updated.status,
                            route: 'social',
                        },
                    })
                    .catch(() => {});
            } catch (err) {
                console.error('Failed publishing due social post:', due.id, err);
            }
        }

        const nextQueued = await prisma.socialQueueItem.findFirst({
            where: { status: 'QUEUED' },
            orderBy: { scheduledFor: 'asc' },
            select: { scheduledFor: true },
        });
        nextDuePostMs = nextQueued?.scheduledFor ? new Date(nextQueued.scheduledFor).getTime() : null;
        nextDueChecked = true;
    } catch (err) {
        // Back off for 15 min on DB errors (e.g. paused/unreachable DB) instead of hammering every minute
        nextDuePostMs = Date.now() + SCHEDULER_ERROR_BACKOFF_MS;
        nextDueChecked = true;
        throw err;
    } finally {
        schedulerRunning = false;
    }

    return { processed };
}
