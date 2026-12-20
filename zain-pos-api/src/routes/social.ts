import express from 'express';
import { prisma } from '../lib/prisma';
import { isValidSyncSecret, requireSyncOrJwtAuth } from '../middleware/auth';
import {
    DEFAULT_SOCIAL_CONFIG,
    SOCIAL_CONFIG_KEY,
    computeNextSocialSlot,
    ensureReelAssetForPost,
    invalidateSocialScheduleCache,
    loadSocialConfig,
    maskSocialConfig,
    processDueSocialPosts,
    publishSocialQueueItem,
} from '../services/socialPublisher';
import { analyzePhotosAndWriteCaption, testGeminiConnection } from '../services/socialAiManager';
import { reconcileDeletedSocialPosts, sendCommentReply, syncAllPostInsights } from '../services/socialInsights';

const router = express.Router();

function stripDataUrlPrefix(base64OrDataUrl: string): string {
    const raw = String(base64OrDataUrl || '').trim();
    const commaIdx = raw.indexOf(',');
    return commaIdx >= 0 && raw.slice(0, commaIdx).includes('base64') ? raw.slice(commaIdx + 1) : raw;
}

/**
 * Public image endpoint fetched by Meta's Instagram / Facebook crawlers.
 */
router.get('/media/:mediaIdWithExt', async (req, res) => {
    try {
        const mediaId = String(req.params.mediaIdWithExt || '').replace(/\.(jpe?g|png)$/i, '');
        if (!mediaId) return res.status(404).send('Not found');

        const asset = await prisma.socialMediaAsset.findUnique({
            where: { id: mediaId },
            select: { imageBase64: true, mimeType: true },
        });
        if (!asset) return res.status(404).send('Media not found');

        const buffer = Buffer.from(asset.imageBase64, 'base64');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Content-Type', asset.mimeType || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=604800');
        res.send(buffer);
    } catch (err: any) {
        res.status(500).send(err.message || 'Failed to load media');
    }
});

/**
 * Public MP4 endpoint fetched by Meta's Instagram Reels / Facebook Video crawlers.
 */
router.get('/reel/:postIdWithExt', async (req, res) => {
    try {
        const postId = String(req.params.postIdWithExt || '').replace(/\.mp4$/i, '');
        if (!postId) return res.status(404).send('Not found');

        let asset = await prisma.socialMediaAsset.findFirst({
            where: { postId, mimeType: 'video/mp4' },
            select: { imageBase64: true },
        });
        if (!asset) {
            const generated = await ensureReelAssetForPost(prisma, postId);
            if (generated) {
                asset = await prisma.socialMediaAsset.findFirst({
                    where: { postId, mimeType: 'video/mp4' },
                    select: { imageBase64: true },
                });
            }
        }
        if (!asset) return res.status(404).send('Reel video not found');

        const buffer = Buffer.from(asset.imageBase64, 'base64');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', String(buffer.length));
        res.setHeader('Cache-Control', 'public, max-age=604800');
        res.send(buffer);
    } catch (err: any) {
        res.status(500).send(err.message || 'Failed to load reel video');
    }
});

let lastTickInsightsMs = 0;

/**
 * Lightweight trigger endpoint for external uptime cron or manual nudge to process due posts.
 */
router.get('/tick', async (req, res) => {
    const provided = req.header('x-sync-secret') || String(req.query.secret || '');
    if (!isValidSyncSecret(provided)) {
        return res.status(401).json({ success: false, error: 'Unauthorized tick request.' });
    }
    try {
        const result = await processDueSocialPosts(prisma);
        let insights = null;
        if (Date.now() - lastTickInsightsMs >= 30 * 60_000) {
            lastTickInsightsMs = Date.now();
            insights = await syncAllPostInsights(prisma).catch(() => null);
        }
        res.json({ success: true, data: { ...result, insights } });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/config', requireSyncOrJwtAuth, async (_req, res) => {
    try {
        const config = await loadSocialConfig(prisma);
        res.json({ success: true, data: maskSocialConfig(config) });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/config', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const current = await loadSocialConfig(prisma);
        const body = req.body || {};
        const next = {
            ...current,
            fbPageId: typeof body.fbPageId === 'string' && body.fbPageId.trim() ? body.fbPageId.trim() : current.fbPageId,
            igUserId: typeof body.igUserId === 'string' && body.igUserId.trim() ? body.igUserId.trim() : current.igUserId,
            publicApiBaseUrl:
                typeof body.publicApiBaseUrl === 'string' && body.publicApiBaseUrl.trim()
                    ? body.publicApiBaseUrl.trim().replace(/\/+$/, '')
                    : current.publicApiBaseUrl,
            postTimeIst: typeof body.postTimeIst === 'string' && body.postTimeIst.trim() ? body.postTimeIst.trim() : current.postTimeIst,
            defaultTargetFacebook:
                typeof body.defaultTargetFacebook === 'boolean' ? body.defaultTargetFacebook : current.defaultTargetFacebook,
            defaultTargetInstagram:
                typeof body.defaultTargetInstagram === 'boolean' ? body.defaultTargetInstagram : current.defaultTargetInstagram,
            accessToken:
                typeof body.accessToken === 'string' && body.accessToken.trim()
                    ? body.accessToken.trim()
                    : current.accessToken,
            geminiApiKey:
                typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim()
                    ? body.geminiApiKey.trim()
                    : current.geminiApiKey,
            aiAutoCaptions: typeof body.aiAutoCaptions === 'boolean' ? body.aiAutoCaptions : current.aiAutoCaptions,
            aiAutoOptimizeTime:
                typeof body.aiAutoOptimizeTime === 'boolean' ? body.aiAutoOptimizeTime : current.aiAutoOptimizeTime,
            aiCommentMode:
                body.aiCommentMode === 'OFF' || body.aiCommentMode === 'DRAFT' || body.aiCommentMode === 'AUTO_REPLY'
                    ? body.aiCommentMode
                    : current.aiCommentMode,
        };

        await prisma.setting.upsert({
            where: { key: SOCIAL_CONFIG_KEY },
            create: { key: SOCIAL_CONFIG_KEY, value: JSON.stringify(next) },
            update: { value: JSON.stringify(next) },
        });

        res.json({ success: true, data: maskSocialConfig(next) });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/test-connection', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const saved = await loadSocialConfig(prisma);
        const token = String(req.body?.accessToken || saved.accessToken || '').trim();
        const geminiKey = String(req.body?.geminiApiKey || saved.geminiApiKey || '').trim();
        const fbPageId = String(req.body?.fbPageId || saved.fbPageId || DEFAULT_SOCIAL_CONFIG.fbPageId).trim();
        const igUserId = String(req.body?.igUserId || saved.igUserId || DEFAULT_SOCIAL_CONFIG.igUserId).trim();

        if (!token && !geminiKey) {
            return res.status(400).json({ success: false, error: 'Please paste a Meta Access Token or Gemini API Key first.' });
        }

        const [fbRes, igRes, geminiStatus] = await Promise.all([
            token
                ? fetch(`https://graph.facebook.com/v22.0/${encodeURIComponent(fbPageId)}?fields=id,name`, {
                      headers: { Authorization: `Bearer ${token}` },
                      signal: AbortSignal.timeout(8000),
                  }).then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => ({}))) as any }))
                  .catch((err: any) => ({ ok: false, data: { error: { message: err?.message || 'Meta timeout' } } }))
                : Promise.resolve(null),
            token
                ? fetch(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}?fields=id,username`, {
                      headers: { Authorization: `Bearer ${token}` },
                      signal: AbortSignal.timeout(8000),
                  }).then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => ({}))) as any }))
                  .catch((err: any) => ({ ok: false, data: { error: { message: err?.message || 'Meta timeout' } } }))
                : Promise.resolve(null),
            geminiKey
                ? testGeminiConnection(geminiKey)
                : Promise.resolve({ connected: false, error: 'Not configured' }),
        ]);

        const metaOk = Boolean(fbRes?.ok && igRes?.ok);
        const geminiOk = !geminiKey || Boolean(geminiStatus.connected);

        res.json({
            success: (token ? metaOk : true) && geminiOk,
            data: {
                facebook: fbRes
                    ? fbRes.ok
                        ? { connected: true, name: fbRes.data?.name, id: fbRes.data?.id }
                        : { connected: false, error: fbRes.data?.error?.message || 'Permission missing' }
                    : { connected: false, error: 'Not configured' },
                instagram: igRes
                    ? igRes.ok
                        ? { connected: true, username: igRes.data?.username, id: igRes.data?.id }
                        : { connected: false, error: igRes.data?.error?.message || 'Permission missing' }
                    : { connected: false, error: 'Not configured' },
                gemini: geminiStatus,
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/queue', requireSyncOrJwtAuth, async (req, res) => {
    try {
        if (String(req.query.verify || '') === '1') {
            await reconcileDeletedSocialPosts(prisma).catch((err) =>
                console.warn('Social verify check skipped:', err?.message || err)
            );
        }
        const items = await prisma.socialQueueItem.findMany({
            orderBy: [{ status: 'asc' }, { scheduledFor: 'asc' }],
            take: 60,
            include: {
                media: {
                    orderBy: { sortOrder: 'asc' },
                    select: { id: true, sortOrder: true, mimeType: true },
                },
            },
        });
        res.json({ success: true, data: items });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/queue', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const photos: Array<{ base64Data: string; mimeType?: string }> = Array.isArray(body.photos) ? body.photos : [];
        if (!photos.length || photos.length > 10) {
            return res.status(400).json({ success: false, error: 'Please upload between 1 and 10 photos.' });
        }

        const config = await loadSocialConfig(prisma);
        const existingScheduled = await prisma.socialQueueItem.findMany({
            where: { status: { in: ['QUEUED', 'PUBLISHING', 'PUBLISHED', 'PARTIAL'] } },
            select: { scheduledFor: true },
        });

        const publishImmediately = body.publishNow === true;
        const scheduledFor = publishImmediately
            ? new Date()
            : body.scheduledFor
                ? new Date(body.scheduledFor)
                : computeNextSocialSlot(
                    existingScheduled.map((i) => i.scheduledFor),
                    config.postTimeIst
                );

        const mediaRows: Array<{ sortOrder: number; mimeType: string; imageBase64: string }> = photos.map((p, idx) => ({
            sortOrder: idx,
            mimeType: p.mimeType || 'image/jpeg',
            imageBase64: stripDataUrlPrefix(p.base64Data),
        }));
        if (typeof body.reelVideoBase64 === 'string' && body.reelVideoBase64.trim().length > 100) {
            mediaRows.push({
                sortOrder: 999,
                mimeType: 'video/mp4',
                imageBase64: stripDataUrlPrefix(body.reelVideoBase64),
            });
        }

        const rawFormat = String(body.postFormat || '').toUpperCase();
        const postFormat =
            rawFormat === 'REEL' ? 'REEL' : photos.length > 1 ? 'CAROUSEL' : 'SINGLE';

        const created = await prisma.socialQueueItem.create({
            data: {
                category: String(body.category || 'Shirt').trim(),
                fabric: String(body.fabric || 'Pure Cotton').trim(),
                sizes: String(body.sizes || '').trim(),
                caption: String(body.caption || '').trim(),
                postFormat,
                aiHookStyle: typeof body.aiHookStyle === 'string' ? body.aiHookStyle.trim() || null : null,
                aiVisualSummary: typeof body.aiVisualSummary === 'string' ? body.aiVisualSummary.trim() || null : null,
                targetFacebook: body.targetFacebook !== false,
                targetInstagram: body.targetInstagram !== false,
                scheduledFor,
                status: 'QUEUED',
                media: {
                    create: mediaRows,
                },
            },
            include: {
                media: {
                    orderBy: { sortOrder: 'asc' },
                    select: { id: true, sortOrder: true, mimeType: true },
                },
            },
        });

        if (publishImmediately) {
            const published = await publishSocialQueueItem(prisma, created.id);
            invalidateSocialScheduleCache();
            return res.json({ success: true, data: published });
        }

        invalidateSocialScheduleCache();
        res.json({ success: true, data: created });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/publish-now/:id', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const updated = await publishSocialQueueItem(prisma, String(req.params.id));
        invalidateSocialScheduleCache();
        res.json({ success: true, data: updated });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/queue-batch', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const items: any[] = Array.isArray(body.items) ? body.items : [];
        if (!items.length || items.length > 30) {
            return res.status(400).json({ success: false, error: 'Please provide between 1 and 30 posts in the batch.' });
        }

        const config = await loadSocialConfig(prisma);
        const existingScheduled = await prisma.socialQueueItem.findMany({
            where: { status: { in: ['QUEUED', 'PUBLISHING', 'PUBLISHED', 'PARTIAL'] } },
            select: { scheduledFor: true },
        });
        const occupiedDates: Date[] = existingScheduled.map((i) => i.scheduledFor);
        const createdItems: any[] = [];

        for (const item of items) {
            const photos: Array<{ base64Data: string; mimeType?: string }> = Array.isArray(item?.photos) ? item.photos : [];
            if (!photos.length || photos.length > 10) {
                return res.status(400).json({ success: false, error: 'Each scheduled day post needs 1 to 10 photos.' });
            }

            let scheduledFor: Date;
            if (item.scheduledFor) {
                const parsed = new Date(item.scheduledFor);
                scheduledFor = Number.isNaN(parsed.getTime())
                    ? computeNextSocialSlot(occupiedDates, config.postTimeIst)
                    : parsed;
            } else {
                scheduledFor = computeNextSocialSlot(occupiedDates, config.postTimeIst);
            }
            occupiedDates.push(scheduledFor);

            const mediaRows = photos.map((p, idx) => ({
                sortOrder: idx,
                mimeType: p.mimeType || 'image/jpeg',
                imageBase64: stripDataUrlPrefix(p.base64Data),
            }));

            const rawFormat = String(item.postFormat || '').toUpperCase();
            const postFormat = rawFormat === 'REEL' ? 'REEL' : photos.length > 1 ? 'CAROUSEL' : 'SINGLE';

            const created = await prisma.socialQueueItem.create({
                data: {
                    category: String(item.category || 'Shirt').trim(),
                    fabric: String(item.fabric || 'Pure Cotton').trim(),
                    sizes: String(item.sizes || '').trim(),
                    caption: String(item.caption || '').trim(),
                    postFormat,
                    aiHookStyle: typeof item.aiHookStyle === 'string' ? item.aiHookStyle.trim() || null : null,
                    aiVisualSummary: typeof item.aiVisualSummary === 'string' ? item.aiVisualSummary.trim() || null : null,
                    targetFacebook: item.targetFacebook !== false,
                    targetInstagram: item.targetInstagram !== false,
                    scheduledFor,
                    status: 'QUEUED',
                    media: { create: mediaRows },
                },
                include: {
                    media: {
                        orderBy: { sortOrder: 'asc' },
                        select: { id: true, sortOrder: true, mimeType: true },
                    },
                },
            });
            createdItems.push(created);
        }

        invalidateSocialScheduleCache();
        res.json({ success: true, count: createdItems.length, data: createdItems });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.patch('/queue/:id', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const id = String(req.params.id);
        const body = req.body || {};
        const data: any = {};
        if (typeof body.caption === 'string') data.caption = body.caption.trim();
        if (typeof body.category === 'string' && body.category.trim()) data.category = body.category.trim();
        if (typeof body.fabric === 'string' && body.fabric.trim()) data.fabric = body.fabric.trim();
        if (typeof body.sizes === 'string') data.sizes = body.sizes.trim();
        if (typeof body.targetFacebook === 'boolean') data.targetFacebook = body.targetFacebook;
        if (typeof body.targetInstagram === 'boolean') data.targetInstagram = body.targetInstagram;
        if (body.scheduledFor) data.scheduledFor = new Date(body.scheduledFor);
        if (typeof body.status === 'string') data.status = body.status;

        const updated = await prisma.socialQueueItem.update({
            where: { id },
            data,
            include: { media: { orderBy: { sortOrder: 'asc' }, select: { id: true, sortOrder: true, mimeType: true } } },
        });
        invalidateSocialScheduleCache();
        res.json({ success: true, data: updated });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.delete('/queue/:id', requireSyncOrJwtAuth, async (req, res) => {
    try {
        await prisma.socialQueueItem.delete({ where: { id: String(req.params.id) } });
        invalidateSocialScheduleCache();
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * Gemini Vision AI caption & visual analyzer
 */
router.post('/ai/generate-caption', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const photos: Array<{ base64Data: string; mimeType?: string }> = Array.isArray(body.photos) ? body.photos : [];
        if (!photos.length) {
            return res.status(400).json({ success: false, error: 'Please upload at least 1 product photo first.' });
        }

        const config = await loadSocialConfig(prisma);
        const apiKey = String(body.geminiApiKey || config.geminiApiKey || '').trim();
        if (!apiKey) {
            return res.status(400).json({
                success: false,
                error: 'Please add your free Gemini API Key in Setup to enable AI photo analysis.',
            });
        }

        const [topPerformersRaw, recentPosts] = await Promise.all([
            prisma.socialQueueItem.findMany({
                where: { status: { in: ['PUBLISHED', 'PARTIAL'] } },
                orderBy: { engagementScore: 'desc' },
                take: 4,
                select: {
                    category: true,
                    fabric: true,
                    sizes: true,
                    postFormat: true,
                    aiHookStyle: true,
                    caption: true,
                    reachCount: true,
                    likesCount: true,
                    commentsCount: true,
                    sharesCount: true,
                    savesCount: true,
                    engagementScore: true,
                    scheduledFor: true,
                },
            }),
            prisma.socialQueueItem.findMany({
                orderBy: { createdAt: 'desc' },
                take: 4,
                select: { aiHookStyle: true },
            }),
        ]);

        const topPerformers = topPerformersRaw.map((p) => {
            const istHour = new Date(p.scheduledFor.getTime() + 5.5 * 3600 * 1000).getUTCHours();
            return {
                ...p,
                postedHourIst: `${String(istHour).padStart(2, '0')}:00`,
            };
        });

        const result = await analyzePhotosAndWriteCaption({
            apiKey,
            imagesBase64: photos.map((p) => ({
                base64Data: stripDataUrlPrefix(p.base64Data),
                mimeType: p.mimeType || 'image/jpeg',
            })),
            category: String(body.category || 'Shirt').trim(),
            fabric: String(body.fabric || 'Pure Cotton').trim(),
            sizes: String(body.sizes || '').trim(),
            styleNote: typeof body.styleNote === 'string' ? body.styleNote.trim() : undefined,
            topPerformers,
            recentHookStyles: recentPosts.map((p) => p.aiHookStyle || '').filter(Boolean),
        });

        res.json({ success: true, data: result });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * Sync live Instagram & Facebook Insights, classify new comments, and update AI strategy
 */
router.post('/ai/sync-insights', requireSyncOrJwtAuth, async (_req, res) => {
    try {
        const result = await syncAllPostInsights(prisma);
        res.json({ success: true, data: result });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * Aggregated AI Manager Analytics: KPIs, hourly score breakdown, latest strategy snapshot, comment drafts
 */
router.get('/analytics', requireSyncOrJwtAuth, async (_req, res) => {
    try {
        const [config, publishedPosts, latestStrategy, pendingComments, recentReplies] = await Promise.all([
            loadSocialConfig(prisma),
            prisma.socialQueueItem.findMany({
                where: { status: { in: ['PUBLISHED', 'PARTIAL'] } },
                orderBy: { publishedAt: 'desc' },
                take: 50,
                select: {
                    id: true,
                    category: true,
                    fabric: true,
                    postFormat: true,
                    reachCount: true,
                    likesCount: true,
                    commentsCount: true,
                    sharesCount: true,
                    savesCount: true,
                    engagementScore: true,
                    scheduledFor: true,
                    publishedAt: true,
                },
            }),
            prisma.socialStrategySnapshot.findFirst({
                orderBy: { createdAt: 'desc' },
            }),
            prisma.socialCommentReply.findMany({
                where: { status: 'DRAFT' },
                orderBy: { createdAt: 'desc' },
                take: 25,
                include: {
                    post: { select: { category: true, fabric: true, caption: true } },
                },
            }),
            prisma.socialCommentReply.findMany({
                where: { status: { in: ['AUTO_REPLY', 'SENT'] } },
                orderBy: { updatedAt: 'desc' },
                take: 10,
            }),
        ]);

        const totalReach = publishedPosts.reduce((s, p) => s + (p.reachCount || 0), 0);
        const totalSaves = publishedPosts.reduce((s, p) => s + (p.savesCount || 0), 0);
        const totalShares = publishedPosts.reduce((s, p) => s + (p.sharesCount || 0), 0);

        const fabricScores = new Map<string, { total: number; count: number }>();
        const formatScores = new Map<string, { total: number; count: number }>();
        for (const p of publishedPosts) {
            const fEntry = fabricScores.get(p.fabric) || { total: 0, count: 0 };
            fEntry.total += p.engagementScore || 0;
            fEntry.count += 1;
            fabricScores.set(p.fabric, fEntry);

            const fmtEntry = formatScores.get(p.postFormat) || { total: 0, count: 0 };
            fmtEntry.total += p.engagementScore || 0;
            fmtEntry.count += 1;
            formatScores.set(p.postFormat, fmtEntry);
        }

        let topFabric: string | null = null;
        let topFabricAvg = -1;
        for (const [k, v] of fabricScores.entries()) {
            const avg = v.total / Math.max(1, v.count);
            if (avg > topFabricAvg) {
                topFabricAvg = avg;
                topFabric = k;
            }
        }

        let topFormat: string | null = null;
        let topFormatAvg = -1;
        for (const [k, v] of formatScores.entries()) {
            const avg = v.total / Math.max(1, v.count);
            if (avg > topFormatAvg) {
                topFormatAvg = avg;
                topFormat = k;
            }
        }

        let recommendations: string[] = [];
        try {
            if (latestStrategy?.recommendationsJson) {
                recommendations = JSON.parse(latestStrategy.recommendationsJson);
            }
        } catch {
            recommendations = [];
        }

        res.json({
            success: true,
            data: {
                kpis: {
                    publishedCount: publishedPosts.length,
                    totalReach,
                    totalSaves,
                    totalShares,
                    currentPostTimeIst: config.postTimeIst,
                    learnedBestHourIst: latestStrategy?.bestHourIst || null,
                    topFabric,
                    topFormat,
                },
                strategy: latestStrategy
                    ? {
                        summaryText: latestStrategy.summaryText,
                        recommendations,
                        createdAt: latestStrategy.createdAt,
                    }
                    : null,
                lastActionNote: config.aiLastActionNote || '',
                lastInsightsSyncAt: config.aiLastInsightsSyncAt || '',
                pendingComments,
                recentReplies,
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/ai/comments/:id/send', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const updated = await sendCommentReply(
            prisma,
            String(req.params.id),
            typeof req.body?.replyText === 'string' ? req.body.replyText : undefined
        );
        res.json({ success: true, data: updated });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.delete('/ai/comments/:id', requireSyncOrJwtAuth, async (req, res) => {
    try {
        await prisma.socialCommentReply.update({
            where: { id: String(req.params.id) },
            data: { status: 'SKIPPED' },
        });
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

export default router;
