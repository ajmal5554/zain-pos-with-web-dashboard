import webPush from 'web-push';
import { prisma } from '../lib/prisma';
import { getIO } from '../socket';
import { maskPhonesInText } from './mcpHelpers';

const DEFAULT_PUBLIC_VAPID_KEY =
    'BDJxTZeB4JeyjNGNYEVBzMcOL2GbbeqK_zT86JaoH23gqrxVtOJMeVUuroZ_yiL8Ay2t8y1KM6Fm273kNC34XPY';
const DEFAULT_PRIVATE_VAPID_KEY =
    'hTqqfDXf4-8JjWFlsc84QXsa_QHh1exzE-iPbZQcDbo';

const publicVapidKey = (process.env.VAPID_PUBLIC_KEY || DEFAULT_PUBLIC_VAPID_KEY).trim();
const privateVapidKey = (process.env.VAPID_PRIVATE_KEY || DEFAULT_PRIVATE_VAPID_KEY).trim();
const vapidSubject = (process.env.VAPID_SUBJECT || 'mailto:admin@zainpos.com').trim();

let vapidConfigured = false;
try {
    if (publicVapidKey && privateVapidKey) {
        webPush.setVapidDetails(vapidSubject, publicVapidKey, privateVapidKey);
        vapidConfigured = true;
    }
} catch (err) {
    console.error('Failed to configure Web Push VAPID details:', err);
}

export function getPublicVapidKey(): string {
    return publicVapidKey;
}

export function isPushConfigured(): boolean {
    return vapidConfigured;
}

interface NotificationPayload {
    shopId: string;
    type:
    | 'sale'
    | 'invoice_deleted'
    | 'invoice_updated'
    | 'product_added'
    | 'low_stock'
    | 'cash_drawer'
    | 'audit_alert'
    | 'whatsapp_inbound'
    | 'whatsapp_failed'
    | 'social_alert'
    | 'test'
    | string;
    title: string;
    message: string;
    referenceId?: string;
    metadata?: any;
}

export interface PushDispatchResult {
    targetSubscriptions: number;
    sent: number;
    failed: number;
    removed: number;
    errors: Array<{ statusCode?: number; message: string; endpointHint: string }>;
}

function formatPushContent(input: NotificationPayload) {
    const { type, title, message, referenceId, metadata } = input;
    const billNumber = metadata?.billNo;
    const amount = metadata?.amount !== undefined ? metadata.amount : undefined;

    let finalTitle = title;
    let finalBody = message;
    let tag: string | undefined;
    let targetUrl = '/sales';
    let actionTitle = 'View Details';

    if (type === 'sale') {
        finalTitle = title || 'New Sale';
        if (!finalBody && billNumber && amount !== undefined && amount !== null) {
            const num = Number(amount);
            const formatted = isNaN(num) ? String(amount) : (num % 1 === 0 ? num.toFixed(0) : num.toFixed(2));
            finalBody = `Bill #${billNumber} • ₹${formatted}`;
        }
        tag = billNumber ? `sale-${billNumber}` : `sale-${referenceId || Date.now()}`;
        targetUrl = billNumber ? `/sales?billNo=${encodeURIComponent(billNumber)}` : '/sales';
        actionTitle = 'View Bill';
    } else if (type === 'invoice_updated') {
        finalTitle = title || 'Invoice Updated';
        if (!finalBody) {
            if (billNumber && amount !== undefined && amount !== null) {
                const num = Number(amount);
                const formatted = isNaN(num) ? String(amount) : (num % 1 === 0 ? num.toFixed(0) : num.toFixed(2));
                finalBody = `Bill #${billNumber} was updated. New Total: ₹${formatted}`;
            } else if (billNumber) {
                finalBody = `Bill #${billNumber} was updated`;
            }
        }
        tag = billNumber ? `invoice-update-${referenceId || billNumber}` : `update-${referenceId || Date.now()}`;
        targetUrl = billNumber ? `/sales?billNo=${encodeURIComponent(billNumber)}` : '/sales';
        actionTitle = 'View Bill';
    } else if (type === 'invoice_deleted') {
        finalTitle = title || 'Invoice Voided';
        if (!finalBody && billNumber) {
            finalBody = `Bill #${billNumber} was voided`;
        }
        tag = billNumber ? `invoice-void-${billNumber}` : `void-${referenceId || Date.now()}`;
        targetUrl = billNumber ? `/sales?billNo=${encodeURIComponent(billNumber)}` : '/sales';
        actionTitle = 'View Sales';
    } else if (type === 'product_added') {
        finalTitle = title || 'New Product Added';
        const pName = metadata?.name || metadata?.productName;
        const pPrice = metadata?.sellingPrice !== undefined ? metadata?.sellingPrice : metadata?.price;
        if (!finalBody) {
            if (pName && pPrice !== undefined && pPrice !== null) {
                finalBody = `${pName} • ₹${pPrice}`;
            } else if (pName) {
                finalBody = `${pName} added to inventory`;
            }
        }
        tag = `product-${referenceId || metadata?.productId || Date.now()}`;
        targetUrl = '/products';
        actionTitle = 'View Products';
    } else if (type === 'low_stock') {
        finalTitle = title || 'Low Stock Alert';
        if (!finalBody) {
            const pName = metadata?.productName || metadata?.name || 'Product';
            const vInfo = metadata?.variantInfo ? ` (${metadata.variantInfo})` : '';
            const stock = metadata?.stock ?? 0;
            const minStock = metadata?.minStock ?? 5;
            finalBody = `${pName}${vInfo}: only ${stock} left (Min: ${minStock})`;
        }
        tag = `lowstock-${referenceId || metadata?.variantId || Date.now()}`;
        targetUrl = '/inventory';
        actionTitle = 'View Inventory';
    } else if (type === 'cash_drawer') {
        finalTitle = title || 'Cash Drawer Update';
        tag = `drawer-${referenceId || Date.now()}`;
        targetUrl = '/cash-drawer';
        actionTitle = 'View Drawer';
    } else if (type === 'whatsapp_inbound') {
        const phone = metadata?.phone ? String(metadata.phone) : '';
        finalTitle = title || 'New WhatsApp Message';
        tag = phone ? `whatsapp-in-${phone}` : `whatsapp-in-${referenceId || Date.now()}`;
        targetUrl = phone ? `/whatsapp-inbox?phone=${encodeURIComponent(phone)}` : '/whatsapp-inbox';
        actionTitle = 'Reply Now';
    } else if (type === 'whatsapp_failed') {
        finalTitle = title || 'WhatsApp Delivery Failed';
        tag = `whatsapp-fail-${referenceId || Date.now()}`;
        targetUrl = '/whatsapp-inbox';
        actionTitle = 'View Inbox';
    } else if (type === 'social_alert') {
        finalTitle = title || 'Social Auto-Post Update';
        tag = `social-${referenceId || Date.now()}`;
        targetUrl = '/social';
        actionTitle = 'View Social';
    } else if (type === 'test') {
        finalTitle = title || 'Test Notification';
        tag = `test-${Date.now()}`;
        targetUrl = '/settings';
        actionTitle = 'Open Settings';
    } else {
        tag = `audit-${referenceId || Date.now()}`;
        targetUrl = '/activity';
        actionTitle = 'View Activity';
    }

    return JSON.stringify({
        title: finalTitle,
        body: finalBody,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/badge.png',
        tag,
        data: {
            type,
            referenceId,
            billNo: billNumber,
            amount,
            url: targetUrl,
            metadata
        },
        actions: [
            {
                action: 'view',
                title: actionTitle
            }
        ]
    });
}

function shouldDeleteSubscription(error: any): boolean {
    const status = Number(error?.statusCode || 0);
    if (status === 410 || status === 404) return true;
    if (status === 401 || status === 403 || status === 400) {
        const msg = `${error?.body || ''} ${error?.message || ''}`.toLowerCase();
        if (
            msg.includes('vapidpkhashmismatch') ||
            msg.includes('mismatchsenderid') ||
            msg.includes('badjwttoken') ||
            msg.includes('unsubscribed') ||
            msg.includes('invalid registration') ||
            msg.includes('notregistered')
        ) {
            return true;
        }
    }
    return false;
}

async function dispatchWebPush(
    subscriptions: Array<{ id: string; endpoint: string; keys: string }>,
    pushPayload: string
): Promise<PushDispatchResult> {
    const result: PushDispatchResult = {
        targetSubscriptions: subscriptions.length,
        sent: 0,
        failed: 0,
        removed: 0,
        errors: []
    };

    if (!vapidConfigured || subscriptions.length === 0) {
        return result;
    }

    await Promise.all(
        subscriptions.map(async (sub) => {
            const endpointHint = sub.endpoint.slice(0, 64);
            let keysObj: any;
            try {
                keysObj = typeof sub.keys === 'string' ? JSON.parse(sub.keys) : sub.keys;
                if (!keysObj?.p256dh || !keysObj?.auth) {
                    throw new Error('Subscription keys incomplete');
                }
            } catch (parseErr: any) {
                result.failed++;
                result.errors.push({
                    message: parseErr?.message || 'Corrupted push keys in database',
                    endpointHint
                });
                await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => { });
                result.removed++;
                return;
            }

            try {
                await webPush.sendNotification(
                    { endpoint: sub.endpoint, keys: keysObj },
                    pushPayload,
                    {
                        TTL: 86400,
                        urgency: 'high',
                        headers: { Urgency: 'high' }
                    }
                );
                result.sent++;
            } catch (error: any) {
                result.failed++;
                const statusCode = error?.statusCode ? Number(error.statusCode) : undefined;
                const detail = String(error?.body || error?.message || 'Push delivery error').slice(0, 200);
                result.errors.push({ statusCode, message: detail, endpointHint });

                if (shouldDeleteSubscription(error)) {
                    await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => { });
                    result.removed++;
                } else {
                    console.error('Push error:', statusCode || '', detail);
                }
            }
        })
    );

    return result;
}

const recentNotificationKeys = new Map<string, number>();

function cleanupRecentNotificationKeys(now: number) {
    if (recentNotificationKeys.size < 200) return;
    for (const [key, expiresAt] of recentNotificationKeys.entries()) {
        if (expiresAt <= now) recentNotificationKeys.delete(key);
    }
}

export const notificationService = {
    async send(payload: NotificationPayload) {
        try {
            const shopId = payload.shopId;
            const type = payload.type;
            const title = maskPhonesInText(payload.title);
            const message = maskPhonesInText(payload.message);
            const referenceId = payload.referenceId;
            const metadata = payload.metadata;

            // Deduplicate identical notifications (e.g. concurrent sync batches voiding/syncing same invoice)
            if (referenceId) {
                const isOncePerEntityType = type === 'invoice_deleted' || type === 'sale';
                const dedupeKey = isOncePerEntityType
                    ? `${shopId}:${type}:${referenceId}`
                    : `${shopId}:${type}:${referenceId}:${message}`;
                const now = Date.now();
                cleanupRecentNotificationKeys(now);

                const inFlightUntil = recentNotificationKeys.get(dedupeKey) || 0;
                if (inFlightUntil > now) {
                    const existingRecent = await prisma.notification
                        .findFirst({
                            where: { shopId, type, referenceId },
                            orderBy: { createdAt: 'desc' }
                        })
                        .catch(() => null);
                    if (existingRecent) return existingRecent;
                    return null;
                }
                recentNotificationKeys.set(dedupeKey, now + 120_000);

                try {
                    const windowStart = new Date(now - 24 * 60 * 60 * 1000);
                    const existingDb = await prisma.notification.findFirst({
                        where: isOncePerEntityType
                            ? { shopId, type, referenceId }
                            : { shopId, type, referenceId, message, createdAt: { gte: windowStart } },
                        orderBy: { createdAt: 'desc' }
                    });
                    if (existingDb) {
                        return existingDb;
                    }
                } catch {
                    // Non-fatal: continue sending if dedupe check query fails
                }
            }

            // 1. Save to Database
            const notification = await prisma.notification.create({
                data: {
                    shopId,
                    type,
                    title,
                    message,
                    referenceId,
                    metadata: metadata ? JSON.stringify(metadata) : null,
                    read: false
                }
            });

            // 2. Emit Socket Event
            try {
                const io = getIO();
                io.to(`shop_${shopId}`).emit('notification', notification);
            } catch (error) {
                console.warn('Socket.io not initialized or error emitting:', error);
            }

            // 3. Send Web Push only to active users' devices
            const subscriptions = await prisma.pushSubscription.findMany({
                where: { user: { isActive: true } },
                orderBy: { updatedAt: 'desc' }
            });

            const pushPayload = formatPushContent({ ...payload, title, message });
            await dispatchWebPush(subscriptions, pushPayload);

            return notification;
        } catch (error) {
            console.error('Error in notificationService.send:', error);
            throw error;
        }
    },

    async sendTestPush(params: { shopId: string; userId: string; endpoint?: string }) {
        const { shopId, userId, endpoint } = params;
        const payload: NotificationPayload = {
            shopId,
            type: 'test',
            title: 'Zain POS Test Alert',
            message: `Push delivery confirmed at ${new Date().toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: 'Asia/Kolkata'
            })}`,
            metadata: { route: 'settings', test: true }
        };

        const notification = await prisma.notification.create({
            data: {
                shopId,
                type: payload.type,
                title: payload.title,
                message: payload.message,
                metadata: JSON.stringify(payload.metadata),
                read: false
            }
        });

        try {
            const io = getIO();
            io.to(`shop_${shopId}`).emit('notification', notification);
        } catch {
            // Optional when no socket is connected
        }

        let subscriptions = endpoint
            ? await prisma.pushSubscription.findMany({ where: { endpoint } })
            : [];

        if (subscriptions.length === 0) {
            subscriptions = await prisma.pushSubscription.findMany({
                where: { userId },
                orderBy: { updatedAt: 'desc' }
            });
        }

        const pushPayload = formatPushContent(payload);
        const dispatch = await dispatchWebPush(subscriptions, pushPayload);

        return {
            configured: vapidConfigured,
            notification,
            ...dispatch
        };
    },

    async subscribe(userId: string, subscription: any) {
        const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint.trim() : '';
        const keysObj =
            typeof subscription?.keys === 'string'
                ? (() => {
                    try {
                        return JSON.parse(subscription.keys);
                    } catch {
                        return null;
                    }
                })()
                : subscription?.keys;

        if (!endpoint || !endpoint.startsWith('http')) {
            throw new Error('Invalid push subscription endpoint');
        }
        if (!keysObj?.p256dh || !keysObj?.auth) {
            throw new Error('Push subscription keys (p256dh, auth) are missing');
        }

        const keysJson = JSON.stringify({
            p256dh: String(keysObj.p256dh),
            auth: String(keysObj.auth)
        });

        return prisma.pushSubscription.upsert({
            where: { endpoint },
            update: {
                userId,
                keys: keysJson,
                updatedAt: new Date()
            },
            create: {
                userId,
                endpoint,
                keys: keysJson
            }
        });
    },

    async unsubscribe(endpoint: string, userId?: string) {
        const cleanEndpoint = String(endpoint || '').trim();
        if (!cleanEndpoint) return { deleted: 0 };
        const res = await prisma.pushSubscription.deleteMany({
            where: {
                endpoint: cleanEndpoint,
                ...(userId ? { userId } : {})
            }
        });
        return { deleted: res.count };
    },

    async getPushStatus(userId?: string) {
        const [totalActiveSubscriptions, userSubs] = await Promise.all([
            prisma.pushSubscription.count({ where: { user: { isActive: true } } }),
            userId
                ? prisma.pushSubscription.findMany({
                    where: { userId },
                    select: { id: true, endpoint: true, updatedAt: true },
                    orderBy: { updatedAt: 'desc' }
                })
                : Promise.resolve([])
        ]);

        return {
            configured: vapidConfigured,
            publicKey: publicVapidKey,
            userSubscriptionCount: userSubs.length,
            totalActiveSubscriptions,
            devices: userSubs.map((s) => ({
                id: s.id,
                endpointHint: s.endpoint.slice(0, 64),
                updatedAt: s.updatedAt
            }))
        };
    }
};
