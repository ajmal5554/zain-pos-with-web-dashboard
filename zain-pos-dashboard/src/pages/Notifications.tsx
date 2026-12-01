import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import {
    AlertTriangle,
    ArrowUpRight,
    Bell,
    BellOff,
    BellRing,
    Boxes,
    Check,
    CheckCheck,
    Megaphone,
    MessageCircle,
    RefreshCw,
    Send,
    ShieldAlert,
    ShoppingBag,
    Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useNotifications, type Notification } from '@/contexts/NotificationContext';
import { getNotificationTarget, type NotificationCategory } from '@/lib/notificationLinks';

const CATEGORY_TABS: Array<{ key: NotificationCategory; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'unread', label: 'Unread' },
    { key: 'sales', label: 'Sales & Bills' },
    { key: 'cash', label: 'Cash Drawer' },
    { key: 'stock', label: 'Inventory' },
    { key: 'whatsapp', label: 'WhatsApp' },
    { key: 'social', label: 'Social' },
    { key: 'audit', label: 'Security & Logs' },
];

function NotificationIcon({ type }: { type: string }) {
    switch (type) {
        case 'whatsapp_inbound':
        case 'whatsapp_failed':
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <MessageCircle className="h-4 w-4" />
                </div>
            );
        case 'cash_drawer':
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 border border-blue-200">
                    <Wallet className="h-4 w-4" />
                </div>
            );
        case 'low_stock':
        case 'product_added':
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 border border-amber-200">
                    <Boxes className="h-4 w-4" />
                </div>
            );
        case 'social_alert':
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700 border border-violet-200">
                    <Megaphone className="h-4 w-4" />
                </div>
            );
        case 'audit_alert':
        case 'invoice_deleted':
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700 border border-rose-200">
                    <ShieldAlert className="h-4 w-4" />
                </div>
            );
        case 'invoice_updated':
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-700 border border-orange-200">
                    <AlertTriangle className="h-4 w-4" />
                </div>
            );
        default:
            return (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 border border-slate-200">
                    <ShoppingBag className="h-4 w-4" />
                </div>
            );
    }
}

export default function NotificationsPage() {
    const navigate = useNavigate();
    const {
        notifications,
        unreadCount,
        loading,
        pushStatus,
        needsHomeScreenInstall,
        lastPushError,
        serverPushStatus,
        markAsRead,
        markAllAsRead,
        subscribePush,
        unsubscribePush,
        sendTestPush,
        refreshNotifications,
    } = useNotifications();

    const [activeCategory, setActiveCategory] = useState<NotificationCategory>('all');
    const [refreshing, setRefreshing] = useState(false);
    const [togglingPush, setTogglingPush] = useState(false);
    const [sendingTest, setSendingTest] = useState(false);

    const categoryCounts = useMemo(() => {
        const counts: Record<NotificationCategory, number> = {
            all: notifications.length,
            unread: 0,
            sales: 0,
            cash: 0,
            stock: 0,
            whatsapp: 0,
            social: 0,
            audit: 0,
        };
        for (const item of notifications) {
            if (!item.read) counts.unread += 1;
            const target = getNotificationTarget(item);
            counts[target.category] += 1;
        }
        return counts;
    }, [notifications]);

    const filteredNotifications = useMemo(() => {
        if (activeCategory === 'all') return notifications;
        if (activeCategory === 'unread') return notifications.filter((n) => !n.read);
        return notifications.filter((n) => getNotificationTarget(n).category === activeCategory);
    }, [notifications, activeCategory]);

    const handleRefresh = async () => {
        setRefreshing(true);
        try {
            await refreshNotifications();
        } finally {
            setRefreshing(false);
        }
    };

    const handleOpenNotification = async (notification: Notification) => {
        if (!notification.read) {
            await markAsRead(notification.id);
        }
        const target = getNotificationTarget(notification);
        navigate(target.href);
    };

    const pushBadgeInfo = () => {
        switch (pushStatus) {
            case 'subscribed':
                return {
                    label: 'Push Alerts On',
                    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                    icon: <BellRing className="h-3.5 w-3.5 text-emerald-600" />,
                };
            case 'denied':
                return {
                    label: 'Blocked in Browser',
                    className: 'bg-rose-50 text-rose-700 border-rose-200',
                    icon: <BellOff className="h-3.5 w-3.5 text-rose-600" />,
                };
            case 'unsupported':
                return {
                    label: needsHomeScreenInstall ? 'Add to Home Screen' : 'Browser Push Unavailable',
                    className: 'bg-amber-50 text-amber-800 border-amber-200',
                    icon: <BellOff className="h-3.5 w-3.5 text-amber-600" />,
                };
            default:
                return {
                    label: 'Push Not Enabled',
                    className: 'bg-slate-100 text-slate-700 border-slate-200',
                    icon: <Bell className="h-3.5 w-3.5 text-slate-600" />,
                };
        }
    };

    const badge = pushBadgeInfo();

    return (
        <div className="mx-auto w-full max-w-4xl space-y-4">
            {/* Header */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                            Notifications
                        </h1>
                        {unreadCount > 0 ? (
                            <Badge variant="destructive" className="text-xs font-semibold">
                                {unreadCount} unread
                            </Badge>
                        ) : (
                            <Badge variant="secondary" className="text-xs font-medium">
                                All caught up
                            </Badge>
                        )}
                    </div>
                    <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
                        Real-time store sales, voids, stock alerts, cash drawer events, and WhatsApp activity.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleRefresh}
                        disabled={refreshing}
                        className="h-9 gap-1.5 text-xs"
                    >
                        <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
                        Refresh
                    </Button>
                    {unreadCount > 0 && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void markAllAsRead()}
                            className="h-9 gap-1.5 text-xs"
                        >
                            <CheckCheck className="h-3.5 w-3.5 text-emerald-600" />
                            Mark all read
                        </Button>
                    )}
                </div>
            </div>

            {/* Device Push Alert Controls Card */}
            <Card className="border-slate-200 shadow-sm">
                <CardHeader className="pb-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <CardTitle className="text-sm sm:text-base font-semibold">
                                    Device Push Alerts
                                </CardTitle>
                                <span
                                    className={cn(
                                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                                        badge.className
                                    )}
                                >
                                    {badge.icon}
                                    {badge.label}
                                </span>
                            </div>
                            <CardDescription className="text-xs">
                                {needsHomeScreenInstall
                                    ? 'On iPhone/iPad, tap Share -> Add to Home Screen first, then open Zain POS from your Home Screen.'
                                    : pushStatus === 'denied'
                                        ? 'Allow notifications in your browser site permissions for this site, then refresh.'
                                        : 'Get instant alerts on this phone/browser even when the dashboard tab is closed.'}
                            </CardDescription>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {pushStatus === 'subscribed' ? (
                                <>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={sendingTest}
                                        onClick={async () => {
                                            setSendingTest(true);
                                            try {
                                                await sendTestPush();
                                            } finally {
                                                setSendingTest(false);
                                            }
                                        }}
                                        className="h-9 gap-1.5 text-xs"
                                    >
                                        <Send className="h-3.5 w-3.5" />
                                        {sendingTest ? 'Sending...' : 'Test Push'}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={togglingPush}
                                        onClick={async () => {
                                            setTogglingPush(true);
                                            try {
                                                await subscribePush(true);
                                            } finally {
                                                setTogglingPush(false);
                                            }
                                        }}
                                        className="h-9 text-xs"
                                    >
                                        Refresh Key
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={togglingPush}
                                        onClick={async () => {
                                            setTogglingPush(true);
                                            try {
                                                await unsubscribePush();
                                            } finally {
                                                setTogglingPush(false);
                                            }
                                        }}
                                        className="h-9 text-xs text-slate-600 hover:text-destructive"
                                    >
                                        Turn Off
                                    </Button>
                                </>
                            ) : (
                                !needsHomeScreenInstall &&
                                pushStatus !== 'denied' &&
                                pushStatus !== 'unsupported' && (
                                    <Button
                                        type="button"
                                        size="sm"
                                        disabled={togglingPush}
                                        onClick={async () => {
                                            setTogglingPush(true);
                                            try {
                                                await subscribePush();
                                            } finally {
                                                setTogglingPush(false);
                                            }
                                        }}
                                        className="h-9 gap-1.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
                                    >
                                        <BellRing className="h-3.5 w-3.5" />
                                        {togglingPush ? 'Enabling...' : 'Enable Push Alerts'}
                                    </Button>
                                )
                            )}
                        </div>
                    </div>

                    {(lastPushError || (serverPushStatus && serverPushStatus.totalActiveSubscriptions > 0)) && (
                        <div className="pt-2 text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1">
                            {serverPushStatus && (
                                <span>
                                    Subscribed devices: <strong>{serverPushStatus.userSubscriptionCount}</strong> (yours) /{' '}
                                    {serverPushStatus.totalActiveSubscriptions} total
                                </span>
                            )}
                            {lastPushError && <span className="text-destructive">Last error: {lastPushError}</span>}
                        </div>
                    )}
                </CardHeader>
            </Card>

            {/* Category Filters */}
            <div className="flex flex-wrap items-center gap-1.5">
                {CATEGORY_TABS.map((tab) => {
                    const count = categoryCounts[tab.key];
                    const active = activeCategory === tab.key;
                    return (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setActiveCategory(tab.key)}
                            className={cn(
                                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                                active
                                    ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            )}
                        >
                            <span>{tab.label}</span>
                            {count > 0 && (
                                <span
                                    className={cn(
                                        'rounded-full px-1.5 py-0.2 text-[10px] font-semibold',
                                        active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                                    )}
                                >
                                    {count}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Alerts List */}
            <Card className="border-slate-200 shadow-sm overflow-hidden">
                <CardContent className="p-0 divide-y divide-slate-100">
                    {loading && notifications.length === 0 ? (
                        <div className="p-10 text-center text-sm text-muted-foreground">
                            Loading notifications...
                        </div>
                    ) : filteredNotifications.length === 0 ? (
                        <div className="flex flex-col items-center justify-center p-12 text-center">
                            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 mb-3">
                                <Bell className="h-6 w-6" />
                            </div>
                            <p className="text-sm font-semibold text-slate-800">
                                {activeCategory === 'unread'
                                    ? 'No unread notifications'
                                    : 'No notifications in this category yet'}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                                Sales, refunds, stock alerts, register updates, and WhatsApp messages will show up here.
                            </p>
                        </div>
                    ) : (
                        filteredNotifications.map((notification) => {
                            const target = getNotificationTarget(notification);
                            const createdDate = new Date(notification.createdAt);
                            return (
                                <div
                                    key={notification.id}
                                    className={cn(
                                        'flex items-start gap-3 p-3.5 sm:p-4 transition-colors',
                                        !notification.read ? 'bg-emerald-50/40' : 'bg-white hover:bg-slate-50/80'
                                    )}
                                >
                                    <NotificationIcon type={notification.type} />

                                    <div className="min-w-0 flex-1 space-y-1.5">
                                        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                                            <div className="flex items-center gap-2 min-w-0">
                                                {!notification.read && (
                                                    <span
                                                        className="h-2 w-2 shrink-0 rounded-full bg-emerald-600"
                                                        aria-label="Unread"
                                                    />
                                                )}
                                                <h3
                                                    className={cn(
                                                        'text-sm leading-snug break-words',
                                                        !notification.read
                                                            ? 'font-semibold text-slate-900'
                                                            : 'font-medium text-slate-800'
                                                    )}
                                                >
                                                    {notification.title}
                                                </h3>
                                            </div>
                                            <span
                                                title={createdDate.toLocaleString('en-IN')}
                                                className="text-[11px] text-muted-foreground shrink-0 whitespace-nowrap"
                                            >
                                                {formatDistanceToNow(createdDate, { addSuffix: true })}
                                            </span>
                                        </div>

                                        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-words">
                                            {notification.message}
                                        </p>

                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                            <button
                                                type="button"
                                                onClick={() => void handleOpenNotification(notification)}
                                                className={cn(
                                                    'inline-flex items-center gap-1 text-xs font-semibold hover:underline',
                                                    target.accentClass
                                                )}
                                            >
                                                {target.actionLabel}
                                                <ArrowUpRight className="h-3.5 w-3.5" />
                                            </button>

                                            {!notification.read && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => void markAsRead(notification.id)}
                                                    className="h-7 px-2 text-xs text-slate-600 hover:text-slate-900 gap-1"
                                                >
                                                    <Check className="h-3.5 w-3.5" />
                                                    Mark read
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
