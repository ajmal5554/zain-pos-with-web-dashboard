/// <reference lib="webworker" />
declare const self: ServiceWorkerGlobalScope;

import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.skipWaiting();
clientsClaim();

function getDefaultPushRoute(rawType: string, data: any, billNumber?: string): string {
    if (rawType === 'product_added') return '/products';
    if (rawType === 'low_stock') return '/inventory';
    if (rawType === 'cash_drawer') return '/cash-drawer';
    if (rawType === 'audit_alert') return '/activity';
    if (rawType === 'social_alert') return '/social';
    if (rawType === 'test') return '/settings';
    if (rawType === 'whatsapp_inbound' || rawType === 'whatsapp_failed') {
        const phone = data?.data?.metadata?.phone || data?.metadata?.phone;
        return phone ? `/whatsapp-inbox?phone=${encodeURIComponent(String(phone))}` : '/whatsapp-inbox';
    }
    return billNumber ? `/sales?billNo=${encodeURIComponent(billNumber)}` : '/sales';
}

// Handle Push Notification
self.addEventListener('push', (event) => {
    let data: any = {};
    if (event.data) {
        try {
            data = event.data.json();
        } catch {
            data = { body: event.data.text() };
        }
    }

    const rawType = data.data?.type || data.type || '';
    let title = data.title || 'Zain POS Update';
    // Strip leading emojis from title so mobile notification headers stay crisp
    title = title.replace(/^[\p{Emoji}\uFE0F\u200D\s]+/u, '').trim() || 'Zain POS Update';

    const billNumber = data.data?.billNo || data.billNo || data.data?.metadata?.billNo;
    const rawAmount = data.data?.amount ?? data.amount ?? data.data?.metadata?.amount;

    let body = data.body || '';

    const isSale = rawType === 'sale';
    const isUpdate = rawType === 'invoice_updated';
    const isVoid = rawType === 'invoice_deleted';
    const isProductAdded = rawType === 'product_added';
    const isLowStock = rawType === 'low_stock';
    const isCashDrawer = rawType === 'cash_drawer';
    const isAudit = rawType === 'audit_alert';
    const isWhatsappIn = rawType === 'whatsapp_inbound';
    const isWhatsappFail = rawType === 'whatsapp_failed';
    const isSocial = rawType === 'social_alert';
    const isTest = rawType === 'test';

    let actionTitle = 'View Details';

    if (isSale) {
        if (!data.title) title = 'New Sale';
        if (!body && billNumber) {
            if (rawAmount !== undefined && rawAmount !== null) {
                const num = Number(rawAmount);
                const formatted = isNaN(num) ? String(rawAmount) : (num % 1 === 0 ? num.toFixed(0) : num.toFixed(2));
                body = `Bill #${billNumber} • ₹${formatted}`;
            } else {
                body = `Bill #${billNumber}`;
            }
        }
        actionTitle = 'View Bill';
    } else if (isUpdate) {
        if (!data.title) title = 'Invoice Updated';
        if (!body && billNumber) {
            body = `Bill #${billNumber} was updated`;
        }
        actionTitle = 'View Bill';
    } else if (isVoid) {
        if (!data.title) title = 'Invoice Voided';
        if (!body && billNumber) {
            body = `Bill #${billNumber} was voided`;
        }
        actionTitle = 'View Sales';
    } else if (isProductAdded) {
        if (!data.title) title = 'New Product Added';
        actionTitle = 'View Products';
    } else if (isLowStock) {
        if (!data.title) title = 'Low Stock Alert';
        actionTitle = 'View Inventory';
    } else if (isCashDrawer) {
        if (!data.title) title = 'Cash Drawer Update';
        actionTitle = 'View Drawer';
    } else if (isWhatsappIn) {
        if (!data.title) title = 'New WhatsApp Message';
        actionTitle = 'Reply Now';
    } else if (isWhatsappFail) {
        if (!data.title) title = 'WhatsApp Delivery Failed';
        actionTitle = 'View Inbox';
    } else if (isSocial) {
        if (!data.title) title = 'Social Auto-Post Update';
        actionTitle = 'View Social';
    } else if (isTest) {
        if (!data.title) title = 'Zain POS Test Alert';
        actionTitle = 'Open Settings';
    } else if (isAudit) {
        actionTitle = 'View Logs';
    }

    if (!body) body = 'New activity recorded';

    const tag =
        data.tag ||
        (billNumber ? `${rawType || 'notif'}-${billNumber}` : rawType ? `${rawType}-${Date.now()}` : undefined);

    const targetUrl = data.data?.url || data.url || getDefaultPushRoute(rawType, data, billNumber);

    const options: any = {
        body,
        icon: data.icon || '/icons/icon-192x192.png',
        badge: data.badge || '/icons/badge.png',
        tag,
        renotify: true,
        vibrate: isWhatsappIn || isVoid || isAudit ? [180, 80, 180] : [120, 60, 120],
        data: {
            url: targetUrl,
            billNo: billNumber,
            ...(data.data || {})
        },
        actions: [
            {
                action: 'view',
                title: actionTitle
            }
        ]
    };

    event.waitUntil(self.registration.showNotification(title, options));
});

// Keep browser push subscription fresh when mobile OS rotates the FCM/APNs token
self.addEventListener('pushsubscriptionchange', (event: any) => {
    event.waitUntil(
        (async () => {
            const appServerKey = event.oldSubscription?.options?.applicationServerKey;
            let newSubscription = event.newSubscription || null;

            if (!newSubscription && appServerKey) {
                try {
                    newSubscription = await self.registration.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: appServerKey
                    });
                } catch {
                    newSubscription = null;
                }
            }

            if (newSubscription) {
                const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
                for (const client of clientsList) {
                    client.postMessage({
                        type: 'PUSH_SUBSCRIPTION_CHANGED',
                        subscription: newSubscription.toJSON()
                    });
                }
            }
        })()
    );
});

// Handle Notification Click
self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const targetUrl = event.notification.data?.url || '/sales';

    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients) => {
            for (const client of windowClients) {
                const windowClient = client as WindowClient;
                const clientOrigin = new URL(windowClient.url, self.location.origin).origin;
                if (clientOrigin === self.location.origin) {
                    try {
                        if (windowClient.focus) {
                            await windowClient.focus();
                        }
                        if (windowClient.navigate) {
                            await windowClient.navigate(targetUrl);
                        } else {
                            windowClient.postMessage({ type: 'NAVIGATE', url: targetUrl });
                        }
                    } catch {
                        windowClient.postMessage({ type: 'NAVIGATE', url: targetUrl });
                    }
                    return;
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(targetUrl);
            }
        })
    );
});
