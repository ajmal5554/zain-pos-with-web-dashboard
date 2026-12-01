import type { Notification } from '@/contexts/NotificationContext';

export type NotificationCategory =
    | 'all'
    | 'unread'
    | 'sales'
    | 'cash'
    | 'stock'
    | 'whatsapp'
    | 'social'
    | 'audit';

export interface NotificationTarget {
    href: string;
    actionLabel: string;
    category: Exclude<NotificationCategory, 'all' | 'unread'>;
    accentClass: string;
}

export function parseNotificationMetadata(metadata: unknown): Record<string, any> | null {
    if (!metadata) return null;
    if (typeof metadata === 'string') {
        try {
            const parsed = JSON.parse(metadata);
            return parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
            return null;
        }
    }
    return typeof metadata === 'object' ? (metadata as Record<string, any>) : null;
}

export function getNotificationTarget(notification: Notification): NotificationTarget {
    const meta = parseNotificationMetadata(notification.metadata);
    const billNo = meta?.billNo ? String(meta.billNo) : '';

    if (notification.type === 'whatsapp_inbound' || notification.type === 'whatsapp_failed') {
        const phone = meta?.phone ? String(meta.phone) : '';
        return {
            href: phone ? `/whatsapp-inbox?phone=${encodeURIComponent(phone)}` : '/whatsapp-inbox',
            actionLabel: notification.type === 'whatsapp_failed' ? 'View WhatsApp' : 'Reply in Inbox',
            category: 'whatsapp',
            accentClass: 'text-emerald-700',
        };
    }

    if (notification.type === 'social_alert') {
        return {
            href: '/social',
            actionLabel: 'View Social Queue',
            category: 'social',
            accentClass: 'text-primary',
        };
    }

    if (notification.type === 'test') {
        return {
            href: '/settings',
            actionLabel: 'Alert Settings',
            category: 'audit',
            accentClass: 'text-primary',
        };
    }

    if (notification.type === 'product_added') {
        return {
            href: '/products',
            actionLabel: 'View Product',
            category: 'stock',
            accentClass: 'text-primary',
        };
    }

    if (notification.type === 'low_stock') {
        return {
            href: '/inventory',
            actionLabel: 'View Inventory',
            category: 'stock',
            accentClass: 'text-destructive',
        };
    }

    if (notification.type === 'cash_drawer') {
        return {
            href: '/cash-drawer',
            actionLabel: 'View Cash Drawer',
            category: 'cash',
            accentClass: 'text-primary',
        };
    }

    if (notification.type === 'audit_alert') {
        return {
            href: '/activity',
            actionLabel: 'View Logs',
            category: 'audit',
            accentClass: 'text-amber-700',
        };
    }

    if (billNo || notification.referenceId) {
        return {
            href: billNo ? `/sales?billNo=${encodeURIComponent(billNo)}` : '/sales',
            actionLabel: 'View Bill',
            category: 'sales',
            accentClass: 'text-primary',
        };
    }

    return {
        href: '/sales',
        actionLabel: 'Sales Activity',
        category: 'sales',
        accentClass: 'text-slate-700',
    };
}
