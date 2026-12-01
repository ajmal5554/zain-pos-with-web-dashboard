import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { notificationService, getPublicVapidKey, isPushConfigured } from '../services/notificationService';
import { getShopId } from '../lib/runtime';
import { getIO } from '../socket';

const router = Router();
const prisma = new PrismaClient();

// Public non-secret VAPID public key so frontend & service worker always match the backend
router.get('/vapid-public-key', (_req, res) => {
    res.json({
        configured: isPushConfigured(),
        publicKey: getPublicVapidKey()
    });
});

// Get recent notifications for the authenticated user's shop
router.get('/', authMiddleware, async (_req: AuthRequest, res) => {
    try {
        const shopId = getShopId();

        const notifications = await prisma.notification.findMany({
            where: { shopId: String(shopId) },
            orderBy: { createdAt: 'desc' },
            take: 50
        });

        res.json(notifications);
    } catch (error) {
        console.error('Error fetching notifications:', error);
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
});

// Inspect Web Push configuration and device subscriptions for the logged-in user
router.get('/push-status', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const status = await notificationService.getPushStatus(req.userId);
        res.json(status);
    } catch (error) {
        console.error('Error fetching push status:', error);
        res.status(500).json({ error: 'Failed to load push status' });
    }
});

// Subscribe for Web Push
router.post('/subscribe', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const subscription = req.body;
        if (!req.userId) {
            return res.status(401).json({ error: 'User ID missing' });
        }
        await notificationService.subscribe(req.userId, subscription);
        res.status(201).json({ message: 'Subscribed successfully' });
    } catch (error: any) {
        const msg = String(error?.message || '');
        if (msg.includes('Invalid push subscription') || msg.includes('keys')) {
            return res.status(400).json({ error: msg });
        }
        console.error('Error subscribing:', error);
        res.status(500).json({ error: 'Failed to subscribe' });
    }
});

// Remove a Web Push subscription (on logout or device disable)
router.delete('/subscribe', authMiddleware, async (req: AuthRequest, res) => {
    try {
        const endpoint = typeof req.body?.endpoint === 'string'
            ? req.body.endpoint
            : (typeof req.query.endpoint === 'string' ? req.query.endpoint : '');

        if (!endpoint) {
            return res.status(400).json({ error: 'endpoint is required' });
        }

        const result = await notificationService.unsubscribe(endpoint, req.userId);
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Error unsubscribing:', error);
        res.status(500).json({ error: 'Failed to unsubscribe' });
    }
});

// Send an immediate test push notification to verify mobile delivery end-to-end
router.post('/test', authMiddleware, async (req: AuthRequest, res) => {
    try {
        if (!req.userId) {
            return res.status(401).json({ error: 'User ID missing' });
        }
        const shopId = String(getShopId());
        const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : undefined;
        const result = await notificationService.sendTestPush({
            shopId,
            userId: req.userId,
            endpoint
        });
        res.json(result);
    } catch (error: any) {
        console.error('Error sending test push:', error);
        res.status(500).json({ error: error?.message || 'Failed to send test push' });
    }
});

// Mark single notification as read
router.patch('/:id/read', authMiddleware, async (req, res) => {
    try {
        const id = req.params.id;
        const shopId = getShopId();
        await prisma.notification.updateMany({
            where: { id: String(id), shopId: String(shopId) },
            data: { read: true }
        });
        try {
            getIO().to(`shop_${shopId}`).emit('notification:read', { id: String(id) });
        } catch {
            // Optional when no socket connected
        }
        res.json({ message: 'Marked as read' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to update notification' });
    }
});

// Mark all as read
router.patch('/read-all', authMiddleware, async (_req: AuthRequest, res) => {
    try {
        const shopId = getShopId();
        await prisma.notification.updateMany({
            where: {
                shopId,
                read: false
            },
            data: { read: true }
        });
        try {
            getIO().to(`shop_${shopId}`).emit('notification:read-all');
        } catch {
            // Optional when no socket connected
        }
        res.json({ message: 'All marked as read' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to mark all read' });
    }
});

export default router;
