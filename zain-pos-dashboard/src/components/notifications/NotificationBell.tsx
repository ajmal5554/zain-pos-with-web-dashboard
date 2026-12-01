import { useState, useRef, useEffect } from 'react';
import { Bell, Check, BellOff, BellRing, Send } from 'lucide-react';
import { useNotifications } from '@/contexts/NotificationContext';
import type { Notification } from '@/contexts/NotificationContext';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { cn } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

export function NotificationBell() {
    const {
        notifications,
        unreadCount,
        markAsRead,
        markAllAsRead,
        subscribePush,
        sendTestPush,
        pushStatus,
        needsHomeScreenInstall
    } = useNotifications();
    const [sendingTest, setSendingTest] = useState(false);

    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Close on click/touch outside or Escape
    useEffect(() => {
        function handleClickOutside(event: MouseEvent | TouchEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        }
        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === 'Escape') {
                setIsOpen(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    const handleNotificationClick = async (notification: Notification) => {
        if (!notification.read) {
            await markAsRead(notification.id);
        }
    };

    const pushLabel = () => {
        switch (pushStatus) {
            case 'subscribed': return { text: '✓ Push On', color: 'text-green-500', show: false };
            case 'denied': return { text: '🚫 Push Blocked', color: 'text-destructive', show: true };
            case 'unsupported': return { text: 'Push N/A', color: 'text-muted-foreground', show: false };
            case 'unsubscribed': return { text: 'Enable Push', color: 'text-primary', show: true };
            default: return { text: 'Enable Push', color: 'text-primary', show: true };
        }
    };

    const label = pushLabel();

    return (
        <div className="relative" ref={dropdownRef}>
            <Button
                variant="ghost"
                size="icon"
                aria-label="Notifications"
                aria-expanded={isOpen}
                className="relative text-muted-foreground"
                onClick={() => setIsOpen(!isOpen)}
            >
                {pushStatus === 'subscribed' ? (
                    <BellRing className="w-5 h-5 text-primary" />
                ) : pushStatus === 'denied' ? (
                    <BellOff className="w-5 h-5 text-destructive" />
                ) : (
                    <Bell className="w-5 h-5" />
                )}
                {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] font-medium text-destructive-foreground">
                        {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                )}
            </Button>

            {isOpen && (
                <Card className="fixed inset-x-3 top-14 z-50 flex flex-col max-h-[calc(100dvh-5.5rem)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[24rem] md:w-[25rem] sm:max-h-[75vh] shadow-lg border bg-popover text-popover-foreground">
                    <CardHeader className="p-3 sm:p-4 border-b space-y-0 flex flex-row flex-wrap items-center justify-between gap-2 shrink-0">
                        <div className="min-w-0">
                            <CardTitle className="text-sm font-semibold">Notifications</CardTitle>
                            <CardDescription className="text-xs">
                                {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
                            </CardDescription>
                        </div>
                        <div className="flex flex-wrap gap-1.5 sm:gap-2 items-center shrink-0">
                            {/* Push status badge */}
                            {label.show ? (
                                pushStatus === 'denied' ? (
                                    <span className={cn('text-xs font-medium', label.color)}>
                                        {label.text}
                                    </span>
                                ) : (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => void subscribePush()}
                                        className="h-7 px-2.5 text-xs border-primary text-primary hover:bg-primary hover:text-primary-foreground"
                                    >
                                        <BellRing className="h-3.5 w-3.5 mr-1" />
                                        Enable Push
                                    </Button>
                                )
                            ) : pushStatus === 'subscribed' ? (
                                <Button
                                    variant="ghost"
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
                                    className="h-7 px-2 text-xs text-emerald-600 hover:text-emerald-700"
                                >
                                    <Send className="h-3 w-3 mr-1" />
                                    {sendingTest ? 'Sending...' : 'Push On (Test)'}
                                </Button>
                            ) : null}

                            {unreadCount > 0 && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={markAllAsRead}
                                    className="h-7 px-2 text-xs"
                                >
                                    Mark all read
                                </Button>
                            )}
                        </div>
                    </CardHeader>

                    {/* Banner if push is denied or needs iOS Home Screen install */}
                    {pushStatus === 'denied' && (
                        <div className="px-3 sm:px-4 py-2 bg-destructive/10 border-b border-destructive/20 text-xs text-destructive shrink-0">
                            Notifications are blocked. Open browser Site Settings -&gt; Notifications -&gt; Allow for this site, then reload.
                        </div>
                    )}
                    {pushStatus === 'unsupported' && needsHomeScreenInstall && (
                        <div className="px-3 sm:px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-800 shrink-0">
                            On iPhone/iPad, tap Share -&gt; Add to Home Screen and open Zain POS from your Home Screen to enable push notifications.
                        </div>
                    )}

                    <CardContent className="p-0 flex-1 overflow-y-auto">
                        {notifications.length === 0 ? (
                            <div className="p-6 sm:p-8 text-center flex flex-col items-center">
                                <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3">
                                    <Bell className="h-5 w-5 text-muted-foreground" />
                                </div>
                                <p className="text-sm font-medium">No notifications</p>
                                <p className="text-xs text-muted-foreground mt-1">Live updates will appear here.</p>
                            </div>
                        ) : (
                            <div className="divide-y">
                                {notifications.map((notification) => (
                                    <div
                                        key={notification.id}
                                        className={cn(
                                            "flex items-start gap-3 sm:gap-4 p-3 sm:p-4 hover:bg-muted/50 cursor-default transition-colors",
                                            !notification.read && "bg-muted/30"
                                        )}
                                        onClick={() => handleNotificationClick(notification)}
                                    >
                                        <div className={cn(
                                            "mt-1.5 h-2 w-2 rounded-full shrink-0",
                                            !notification.read ? "bg-primary" : "bg-transparent"
                                        )} />
                                        <div className="flex-1 min-w-0 space-y-1">
                                            <div className="flex items-start justify-between gap-2">
                                                <p className={cn(
                                                    "text-sm font-medium min-w-0 break-words",
                                                    !notification.read ? "text-foreground" : "text-muted-foreground"
                                                )}>
                                                    {notification.title}
                                                </p>
                                                <span className="text-[11px] sm:text-xs text-muted-foreground shrink-0 whitespace-nowrap">
                                                    {formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true })}
                                                </span>
                                            </div>
                                            <p className="text-xs sm:text-sm text-muted-foreground line-clamp-2 break-words">
                                                {notification.message}
                                            </p>
                                            <div className="flex items-center justify-between pt-1.5 gap-2">
                                                {(() => {
                                                    let parsedMeta: any = notification.metadata;
                                                    if (typeof parsedMeta === 'string') {
                                                        try { parsedMeta = JSON.parse(parsedMeta); } catch { parsedMeta = null; }
                                                    }
                                                    const billNo = parsedMeta?.billNo;

                                                    if (notification.type === 'whatsapp_inbound' || notification.type === 'whatsapp_failed') {
                                                        const phone = parsedMeta?.phone ? String(parsedMeta.phone) : '';
                                                        const target = phone
                                                            ? `/whatsapp-inbox?phone=${encodeURIComponent(phone)}`
                                                            : '/whatsapp-inbox';
                                                        return (
                                                            <Link
                                                                to={target}
                                                                className="text-xs font-medium text-emerald-700 hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                {notification.type === 'whatsapp_failed' ? 'View WhatsApp' : 'Reply in Inbox'}
                                                            </Link>
                                                        );
                                                    }
                                                    if (notification.type === 'social_alert') {
                                                        return (
                                                            <Link
                                                                to="/social"
                                                                className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                View Social Queue
                                                            </Link>
                                                        );
                                                    }
                                                    if (notification.type === 'test') {
                                                        return (
                                                            <Link
                                                                to="/settings"
                                                                className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                Alert Settings
                                                            </Link>
                                                        );
                                                    }
                                                    if (notification.type === 'product_added') {
                                                        return (
                                                            <Link
                                                                to="/products"
                                                                className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                View Product
                                                            </Link>
                                                        );
                                                    }
                                                    if (notification.type === 'low_stock') {
                                                        return (
                                                            <Link
                                                                to="/inventory"
                                                                className="text-xs font-medium text-destructive hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                View Inventory
                                                            </Link>
                                                        );
                                                    }
                                                    if (notification.type === 'cash_drawer') {
                                                        return (
                                                            <Link
                                                                to="/cash-drawer"
                                                                className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                View Cash Drawer
                                                            </Link>
                                                        );
                                                    }
                                                    if (notification.type === 'audit_alert') {
                                                        return (
                                                            <Link
                                                                to="/activity"
                                                                className="text-xs font-medium text-amber-600 hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                View Logs
                                                            </Link>
                                                        );
                                                    }
                                                    if (billNo || notification.referenceId) {
                                                        const target = billNo ? `/sales?billNo=${encodeURIComponent(String(billNo))}` : '/sales';
                                                        return (
                                                            <Link
                                                                to={target}
                                                                className="text-xs font-medium text-primary hover:underline flex items-center gap-1"
                                                                onClick={() => setIsOpen(false)}
                                                            >
                                                                View Bill
                                                            </Link>
                                                        );
                                                    }
                                                    return (
                                                        <Link
                                                            to="/sales"
                                                            className="text-xs font-medium text-muted-foreground hover:underline flex items-center gap-1"
                                                            onClick={() => setIsOpen(false)}
                                                        >
                                                            Sales Activity
                                                        </Link>
                                                    );
                                                })()}
                                                {!notification.read && (
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        aria-label="Mark notification as read"
                                                        className="h-6 w-6 rounded-full shrink-0"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            markAsRead(notification.id);
                                                        }}
                                                    >
                                                        <Check className="h-3 w-3" />
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </CardContent>
                </Card>
            )}
        </div>
    );
}

export function MobileNotificationBell() {
    return <NotificationBell />;
}
