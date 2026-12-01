import * as React from 'react';
import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { BellRing, X } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { MobileHeader } from './MobileHeader';
import { MobileNav } from './MobileNav';
import { Button } from '@/components/ui/button';
import { useNotifications } from '@/contexts/NotificationContext';
import { navigation } from './navigation';

interface DashboardLayoutProps {
    children: React.ReactNode;
}

export function DashboardLayout({ children }: DashboardLayoutProps) {
    const [sidebarOpen] = useState(true);
    const [pushBannerDismissed, setPushBannerDismissed] = useState(() => {
        try {
            return sessionStorage.getItem('zain_push_banner_dismissed') === '1';
        } catch {
            return false;
        }
    });
    const [enablingPush, setEnablingPush] = useState(false);
    const location = useLocation();
    const { pushStatus, subscribePush, needsHomeScreenInstall } = useNotifications();

    // Ensure light theme
    useEffect(() => {
        document.documentElement.classList.remove('dark');
        localStorage.removeItem('theme');
        const metaThemeColor = document.querySelector("meta[name='theme-color']");
        const metaColorScheme = document.querySelector("meta[name='color-scheme']");
        if (metaThemeColor) metaThemeColor.setAttribute('content', '#ffffff');
        if (metaColorScheme) metaColorScheme.setAttribute('content', 'light');
    }, []);

    const getTitle = () => {
        return navigation.find((item) => item.href === location.pathname)?.name || 'Overview';
    };

    const showPushPromptBanner =
        !pushBannerDismissed &&
        (pushStatus === 'unsubscribed' || (pushStatus === 'unsupported' && needsHomeScreenInstall));

    const handleDismissBanner = () => {
        setPushBannerDismissed(true);
        try {
            sessionStorage.setItem('zain_push_banner_dismissed', '1');
        } catch {
            // ignore storage errors
        }
    };

    return (
        <div className="flex h-screen h-[100dvh] w-full flex-col bg-background overflow-hidden">
            <Sidebar isOpen={sidebarOpen} />

            <div className="flex flex-col sm:pl-52 flex-1 min-w-0 h-full overflow-hidden">
                <MobileHeader />
                <div className="hidden sm:block">
                    <Header title={getTitle()} />
                </div>

                {showPushPromptBanner && (
                    <div className="shrink-0 border-b bg-emerald-50/90 px-3 py-2 sm:px-6 flex items-center justify-between gap-2 text-xs text-emerald-950">
                        <div className="flex items-center gap-2 min-w-0">
                            <BellRing className="h-4 w-4 text-emerald-700 shrink-0" />
                            <span className="truncate sm:whitespace-normal">
                                {needsHomeScreenInstall
                                    ? 'On iPhone/iPad: tap Share -> Add to Home Screen, then open Zain POS to receive phone notifications.'
                                    : 'Tap Enable Alerts to receive WhatsApp messages, sales & void push notifications on this device.'}
                            </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            {!needsHomeScreenInstall && (
                                <Button
                                    size="sm"
                                    disabled={enablingPush}
                                    onClick={async () => {
                                        setEnablingPush(true);
                                        try {
                                            await subscribePush();
                                        } finally {
                                            setEnablingPush(false);
                                        }
                                    }}
                                    className="h-7 px-2.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
                                >
                                    {enablingPush ? 'Enabling...' : 'Enable Alerts'}
                                </Button>
                            )}
                            <button
                                type="button"
                                onClick={handleDismissBanner}
                                aria-label="Dismiss notification banner"
                                className="p-1 text-emerald-700 hover:text-emerald-950 rounded"
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    </div>
                )}

                <main
                    className={
                        location.pathname === '/whatsapp-inbox'
                            ? 'flex flex-col flex-1 min-h-0 p-2.5 pb-[68px] sm:p-6 sm:pb-6 w-full max-w-full min-w-0 overflow-hidden'
                            : 'grid grid-cols-1 content-start flex-1 items-start gap-4 p-4 pb-28 sm:p-6 sm:pb-8 md:gap-8 min-w-0 w-full max-w-full overflow-y-auto overflow-x-hidden'
                    }
                >
                    {children}
                </main>
            </div>

            <MobileNav />
        </div>
    );
}
