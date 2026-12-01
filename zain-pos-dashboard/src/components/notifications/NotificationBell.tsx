import { Bell, BellOff, BellRing } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useNotifications } from '@/contexts/NotificationContext';
import { cn } from '@/lib/utils';

export function NotificationBell() {
    const location = useLocation();
    const { unreadCount, pushStatus } = useNotifications();
    const isActive = location.pathname === '/notifications';

    return (
        <Link
            to="/notifications"
            aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
            title="View Notifications"
            className={cn(
                'relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                isActive && 'bg-accent text-foreground'
            )}
        >
            {pushStatus === 'subscribed' ? (
                <BellRing className="h-5 w-5 text-primary" />
            ) : pushStatus === 'denied' ? (
                <BellOff className="h-5 w-5 text-destructive" />
            ) : (
                <Bell className="h-5 w-5" />
            )}
            {unreadCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
                    {unreadCount > 99 ? '99+' : unreadCount}
                </span>
            )}
        </Link>
    );
}

export function MobileNotificationBell() {
    return <NotificationBell />;
}
