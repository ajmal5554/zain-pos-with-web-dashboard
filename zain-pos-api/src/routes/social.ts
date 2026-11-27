import express from 'express';
import { PrismaClient } from '@prisma/client';
import { isValidSyncSecret, requireSyncOrJwtAuth } from '../middleware/auth';
import {
    DEFAULT_SOCIAL_CONFIG,
    SOCIAL_CONFIG_KEY,
    computeNextSocialSlot,
    loadSocialConfig,
    maskSocialConfig,
    processDueSocialPosts,
    publishSocialQueueItem,
} from '../services/socialPublisher';

const router = express.Router();
const prisma = new PrismaClient();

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
 * Lightweight trigger endpoint for external uptime cron or manual nudge to process due posts.
 */
router.get('/tick', async (req, res) => {
    const provided = req.header('x-sync-secret') || String(req.query.secret || '');
    if (!isValidSyncSecret(provided)) {
        return res.status(401).json({ success: false, error: 'Unauthorized tick request.' });
    }
    try {
        const result = await processDueSocialPosts(prisma);
        res.json({ success: true, data: result });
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
        const fbPageId = String(req.body?.fbPageId || saved.fbPageId || DEFAULT_SOCIAL_CONFIG.fbPageId).trim();
        const igUserId = String(req.body?.igUserId || saved.igUserId || DEFAULT_SOCIAL_CONFIG.igUserId).trim();

        if (!token) {
            return res.status(400).json({ success: false, error: 'Please paste a Meta Social Access Token first.' });
        }

        const [fbRes, igRes] = await Promise.all([
            fetch(`https://graph.facebook.com/v22.0/${encodeURIComponent(fbPageId)}?fields=id,name`, {
                headers: { Authorization: `Bearer ${token}` },
            }).then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => ({}))) as any })),
            fetch(`https://graph.facebook.com/v22.0/${encodeURIComponent(igUserId)}?fields=id,username`, {
                headers: { Authorization: `Bearer ${token}` },
            }).then(async (r) => ({ ok: r.ok, data: (await r.json().catch(() => ({}))) as any })),
        ]);

        res.json({
            success: fbRes.ok && igRes.ok,
            data: {
                facebook: fbRes.ok ? { connected: true, name: fbRes.data?.name, id: fbRes.data?.id } : { connected: false, error: fbRes.data?.error?.message || 'Permission missing' },
                instagram: igRes.ok ? { connected: true, username: igRes.data?.username, id: igRes.data?.id } : { connected: false, error: igRes.data?.error?.message || 'Permission missing' },
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/queue', requireSyncOrJwtAuth, async (_req, res) => {
    try {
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

        const created = await prisma.socialQueueItem.create({
            data: {
                category: String(body.category || 'Shirt').trim(),
                fabric: String(body.fabric || 'Pure Cotton').trim(),
                sizes: String(body.sizes || '').trim(),
                caption: String(body.caption || '').trim(),
                targetFacebook: body.targetFacebook !== false,
                targetInstagram: body.targetInstagram !== false,
                scheduledFor,
                status: 'QUEUED',
                media: {
                    create: photos.map((p, idx) => ({
                        sortOrder: idx,
                        mimeType: p.mimeType || 'image/jpeg',
                        imageBase64: stripDataUrlPrefix(p.base64Data),
                    })),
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
            return res.json({ success: true, data: published });
        }

        res.json({ success: true, data: created });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/publish-now/:id', requireSyncOrJwtAuth, async (req, res) => {
    try {
        const updated = await publishSocialQueueItem(prisma, String(req.params.id));
        res.json({ success: true, data: updated });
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
        if (body.scheduledFor) data.scheduledFor = new Date(body.scheduledFor);
        if (typeof body.status === 'string') data.status = body.status;

        const updated = await prisma.socialQueueItem.update({
            where: { id },
            data,
            include: { media: { orderBy: { sortOrder: 'asc' }, select: { id: true, sortOrder: true, mimeType: true } } },
        });
        res.json({ success: true, data: updated });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.delete('/queue/:id', requireSyncOrJwtAuth, async (req, res) => {
    try {
        await prisma.socialQueueItem.delete({ where: { id: String(req.params.id) } });
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

export default router;
