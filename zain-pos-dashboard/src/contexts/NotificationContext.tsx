import type { ReactNode } from 'react';
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { toast } from 'react-hot-toast';
import { API_URL } from '../lib/config';
import { socket } from '../lib/socket';

export interface Notification {
    id: string;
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
    read: boolean;
    createdAt: string;
    referenceId?: string;
    metadata?: any;
}

export type PushStatus = 'unknown' | 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed';

export interface ServerPushStatus {
    configured: boolean;
    publicKey?: string;
    userSubscriptionCount: number;
    totalActiveSubscriptions: number;
    devices?: Array<{ id: string; endpointHint: string; updatedAt: string }>;
}

export interface TestPushResult {
    configured: boolean;
    targetSubscriptions: number;
    sent: number;
    failed: number;
    removed: number;
    errors?: Array<{ statusCode?: number; message: string; endpointHint: string }>;
}

interface NotificationContextType {
    notifications: Notification[];
    unreadCount: number;
    loading: boolean;
    pushStatus: PushStatus;
    isPushEnabled: boolean;
    needsHomeScreenInstall: boolean;
    lastPushError: string | null;
    serverPushStatus: ServerPushStatus | null;
    markAsRead: (id: string) => Promise<void>;
    markAllAsRead: () => Promise<void>;
    subscribePush: (forceRefresh?: boolean) => Promise<boolean>;
    unsubscribePush: () => Promise<boolean>;
    sendTestPush: () => Promise<TestPushResult | null>;
    refreshPushStatus: () => Promise<void>;
    refreshNotifications: () => Promise<void>;
}

const DEFAULT_VAPID_PUBLIC_KEY =
    'BDJxTZeB4JeyjNGNYEVBzMcOL2GbbeqK_zT86JaoH23gqrxVtOJMeVUuroZ_yiL8Ay2t8y1KM6Fm273kNC34XPY';

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

function detectIosNeedsInstall(): boolean {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isStandalone =
        window.matchMedia?.('(display-mode: standalone)')?.matches ||
        (window.navigator as any).standalone === true;
    return isIos && !isStandalone && !('PushManager' in window);
}

function uint8ArraysEqual(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
    if (!a) return false;
    const viewA = new Uint8Array(a);
    if (viewA.byteLength !== b.byteLength) return false;
    for (let i = 0; i < viewA.byteLength; i++) {
        if (viewA[i] !== b[i]) return false;
    }
    return true;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
    const { user, token } = useAuth();
    const navigate = useNavigate();

    const [notifications, setNotifications] = useState<Notification[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [loading, setLoading] = useState(false);
    const [pushStatus, setPushStatus] = useState<PushStatus>('unknown');
    const [lastPushError, setLastPushError] = useState<string | null>(null);
    const [serverPushStatus, setServerPushStatus] = useState<ServerPushStatus | null>(null);

    const needsHomeScreenInstall = detectIosNeedsInstall();
    const isPushEnabled = pushStatus === 'subscribed';
    const seenNotificationIds = useRef<Set<string>>(new Set());

    const getActiveVapidKey = useCallback(async (): Promise<string> => {
        try {
            const res = await fetch(`${API_URL}/api/notifications/vapid-public-key`);
            if (res.ok) {
                const json = await res.json();
                if (typeof json?.publicKey === 'string' && json.publicKey.trim()) {
                    return json.publicKey.trim();
                }
            }
        } catch {
            // Fall back to compile-time key below
        }
        return (import.meta.env.VITE_VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY).trim();
    }, []);

    const saveSubscriptionToBackend = useCallback(async (sub: PushSubscriptionJSON, authToken: string) => {
        const res = await fetch(`${API_URL}/api/notifications/subscribe`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${authToken}`
            },
            body: JSON.stringify(sub)
        });
        if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body?.error || `Backend subscribe failed (HTTP ${res.status})`);
        }
    }, []);

    const refreshPushStatus = useCallback(async () => {
        if (!token) return;
        try {
            const res = await fetch(`${API_URL}/api/notifications/push-status`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (res.ok) {
                const json = await res.json();
                setServerPushStatus(json);
            }
        } catch {
            // Non-blocking status check
        }
    }, [token]);

    const refreshNotifications = useCallback(async () => {
        if (!user || !token) return;
        try {
            const res = await fetch(`${API_URL}/api/notifications`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            const data = await res.json();
            if (Array.isArray(data)) {
                seenNotificationIds.current = new Set(data.map((n: Notification) => n.id));
                setNotifications(data);
                setUnreadCount(data.filter((n: Notification) => !n.read).length);
            }
        } catch (err) {
            console.error('[Notifications] Fetch failed:', err);
        }
    }, [user, token]);

    // Register or refresh push subscription using a live user gesture (or already-granted state)
    const subscribePush = useCallback(
        async (forceRefresh = false): Promise<boolean> => {
            if (!user || !token) return false;
            setLastPushError(null);

            if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
                setPushStatus('unsupported');
                setLastPushError(
                    needsHomeScreenInstall
                        ? 'On iPhone/iPad, tap Share -> Add to Home Screen first, then open Zain POS from your Home Screen.'
                        : 'Push notifications are not supported in this browser.'
                );
                return false;
            }

            try {
                const registration = await navigator.serviceWorker.ready;
                let permission = Notification.permission;
                if (permission === 'default') {
                    permission = await Notification.requestPermission();
                }

                if (permission !== 'granted') {
                    setPushStatus(permission === 'denied' ? 'denied' : 'unsubscribed');
                    setLastPushError(
                        permission === 'denied'
                            ? 'Notifications are blocked in browser site settings.'
                            : 'Permission prompt was dismissed.'
                    );
                    return false;
                }

                const vapidKey = await getActiveVapidKey();
                const expectedKeyBytes = urlBase64ToUint8Array(vapidKey);
                let sub = await registration.pushManager.getSubscription();

                // Recreate subscription when missing, forced, or bound to a mismatched VAPID key
                const keyMatches = sub ? uint8ArraysEqual(sub.options?.applicationServerKey, expectedKeyBytes) : false;
                if (sub && (forceRefresh || !keyMatches)) {
                    try {
                        await fetch(`${API_URL}/api/notifications/subscribe`, {
                            method: 'DELETE',
                            headers: {
                                'Content-Type': 'application/json',
                                Authorization: `Bearer ${token}`
                            },
                            body: JSON.stringify({ endpoint: sub.endpoint })
                        }).catch(() => {});
                        await sub.unsubscribe();
                    } catch {
                        // Proceed with fresh subscribe even if unsubscribe fails
                    }
                    sub = null;
                }

                if (!sub) {
                    sub = await registration.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: expectedKeyBytes as BufferSource
                    });
                }

                await saveSubscriptionToBackend(sub.toJSON(), token);
                setPushStatus('subscribed');
                setLastPushError(null);
                await refreshPushStatus();
                toast.success('Push notifications enabled on this device!');
                return true;
            } catch (error: any) {
                const msg = error?.message || 'Push setup failed';
                console.error('[Push] Subscribe failed:', error);
                setLastPushError(msg);
                setPushStatus(Notification.permission === 'denied' ? 'denied' : 'unsubscribed');
                if (error?.name !== 'NotAllowedError') {
                    toast.error(msg);
                }
                return false;
            }
        },
        [user, token, needsHomeScreenInstall, getActiveVapidKey, saveSubscriptionToBackend, refreshPushStatus]
    );

    const unsubscribePush = useCallback(async (): Promise<boolean> => {
        if (!token || !('serviceWorker' in navigator)) return false;
        try {
            const registration = await navigator.serviceWorker.ready;
            const sub = await registration.pushManager.getSubscription();
            if (sub) {
                await fetch(`${API_URL}/api/notifications/subscribe`, {
                    method: 'DELETE',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`
                    },
                    body: JSON.stringify({ endpoint: sub.endpoint })
                }).catch(() => {});
                await sub.unsubscribe();
            }
            setPushStatus('unsubscribed');
            await refreshPushStatus();
            toast.success('Push alerts turned off for this device.');
            return true;
        } catch (err: any) {
            toast.error(err?.message || 'Failed to turn off push notifications');
            return false;
        }
    }, [token, refreshPushStatus]);

    const sendTestPush = useCallback(async (): Promise<TestPushResult | null> => {
        if (!token) return null;
        try {
            let endpoint: string | undefined;
            if ('serviceWorker' in navigator) {
                const reg = await navigator.serviceWorker.ready.catch(() => null);
                const sub = await reg?.pushManager?.getSubscription().catch(() => null);
                endpoint = sub?.endpoint;
            }

            const res = await fetch(`${API_URL}/api/notifications/test`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ endpoint })
            });
            const data = await res.json();
            if (!res.ok) {
                throw new Error(data?.error || `HTTP ${res.status}`);
            }

            if (data.sent > 0) {
                toast.success(`Test push accepted by ${data.sent} device(s)!`);
            } else if (data.targetSubscriptions === 0) {
                toast.error('No push subscription saved on server yet. Tap Enable Push first.');
            } else {
                const firstErr = data.errors?.[0]?.message || 'Push gateway rejected delivery';
                setLastPushError(firstErr);
                toast.error(`Push failed (${firstErr}). Tap Refresh Push Key.`);
            }
            await refreshPushStatus();
            return data;
        } catch (err: any) {
            const msg = err?.message || 'Failed to send test push';
            setLastPushError(msg);
            toast.error(msg);
            return null;
        }
    }, [token, refreshPushStatus]);

    // Shared socket listener + initial load + wake/focus sync
    useEffect(() => {
        if (!user || !token) return;

        setLoading(true);
        void refreshNotifications().finally(() => setLoading(false));

        if (!socket.connected) {
            socket.connect();
        }

        const handleConnect = () => {
            void refreshNotifications();
        };

        const handleNotification = (notification: Notification) => {
            if (notification?.id && seenNotificationIds.current.has(notification.id)) return;
            if (notification?.id) seenNotificationIds.current.add(notification.id);

            const soundUrl = notification.type === 'sale' ? '/sounds/cash-register.wav' : '/sounds/notification.mp3';
            const audio = new Audio(soundUrl);
            audio.play().catch(() => {});

            toast(`${notification.title}: ${notification.message}`, { duration: 5000 });
            setNotifications((prev) => [notification, ...prev]);
            setUnreadCount((prev) => prev + 1);
        };

        const handleRead = ({ id }: { id?: string }) => {
            if (!id) return;
            setNotifications((prev) => {
                const next = prev.map((n) => (n.id === id ? { ...n, read: true } : n));
                setUnreadCount(next.filter((n) => !n.read).length);
                return next;
            });
        };

        const handleReadAll = () => {
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
            setUnreadCount(0);
        };

        const handleWake = () => {
            if (document.visibilityState === 'visible') {
                void refreshNotifications();
            }
        };

        socket.on('connect', handleConnect);
        socket.on('notification', handleNotification);
        socket.on('notification:read', handleRead);
        socket.on('notification:read-all', handleReadAll);
        window.addEventListener('focus', handleWake);
        document.addEventListener('visibilitychange', handleWake);

        return () => {
            socket.off('connect', handleConnect);
            socket.off('notification', handleNotification);
            socket.off('notification:read', handleRead);
            socket.off('notification:read-all', handleReadAll);
            window.removeEventListener('focus', handleWake);
            document.removeEventListener('visibilitychange', handleWake);
        };
    }, [user, token, refreshNotifications]);

    // Handle Service Worker click navigation + background subscription rotation
    useEffect(() => {
        if (!('serviceWorker' in navigator)) return;
        const handleSwMessage = (event: MessageEvent) => {
            const msg = event.data;
            if (!msg) return;
            if (msg.type === 'NAVIGATE' && typeof msg.url === 'string') {
                navigate(msg.url);
            } else if (msg.type === 'PUSH_SUBSCRIPTION_CHANGED' && msg.subscription && token) {
                void saveSubscriptionToBackend(msg.subscription, token)
                    .then(() => {
                        setPushStatus('subscribed');
                        void refreshPushStatus();
                    })
                    .catch(() => {});
            }
        };
        navigator.serviceWorker.addEventListener('message', handleSwMessage);
        return () => navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    }, [navigate, token, saveSubscriptionToBackend, refreshPushStatus]);

    // Sync push state silently on login (without firing background permission prompts!)
    useEffect(() => {
        if (!user || !token) return;
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
            setPushStatus('unsupported');
            return;
        }

        let cancelled = false;
        navigator.serviceWorker.ready
            .then(async (reg) => {
                if (cancelled) return;
                const permission = Notification.permission;
                if (permission === 'denied') {
                    setPushStatus('denied');
                    await refreshPushStatus();
                    return;
                }

                const vapidKey = await getActiveVapidKey();
                const expectedBytes = urlBase64ToUint8Array(vapidKey);
                let sub = await reg.pushManager.getSubscription();

                if (sub) {
                    const matches = uint8ArraysEqual(sub.options?.applicationServerKey, expectedBytes);
                    if (!matches && permission === 'granted') {
                        await sub.unsubscribe().catch(() => {});
                        sub = await reg.pushManager
                            .subscribe({
                                userVisibleOnly: true,
                                applicationServerKey: expectedBytes as BufferSource
                            })
                            .catch(() => null);
                    }
                    if (sub) {
                        await saveSubscriptionToBackend(sub.toJSON(), token).catch((e) => {
                            setLastPushError(e?.message || 'Could not sync subscription');
                        });
                        if (!cancelled) setPushStatus('subscribed');
                    } else if (!cancelled) {
                        setPushStatus('unsubscribed');
                    }
                } else if (permission === 'granted') {
                    // Permission is already granted — safe to auto-subscribe silently without a gesture
                    const created = await reg.pushManager
                        .subscribe({
                            userVisibleOnly: true,
                            applicationServerKey: expectedBytes as BufferSource
                        })
                        .catch((err) => {
                            setLastPushError(err?.message || 'Could not create push subscription');
                            return null;
                        });
                    if (created) {
                        await saveSubscriptionToBackend(created.toJSON(), token).catch(() => {});
                        if (!cancelled) setPushStatus('subscribed');
                    } else if (!cancelled) {
                        setPushStatus('unsubscribed');
                    }
                } else {
                    // Permission is still 'default': wait for explicit user tap so mobile browsers allow it
                    if (!cancelled) setPushStatus('unsubscribed');
                }

                await refreshPushStatus();
            })
            .catch((e) => {
                console.warn('[Push] SW ready check failed:', e);
                if (!cancelled) setPushStatus('unsupported');
            });

        return () => {
            cancelled = true;
        };
    }, [user, token, getActiveVapidKey, saveSubscriptionToBackend, refreshPushStatus]);

    const markAsRead = async (id: string) => {
        try {
            setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
            setUnreadCount((prev) => Math.max(0, prev - 1));
            await fetch(`${API_URL}/api/notifications/${id}/read`, {
                method: 'PATCH',
                headers: { Authorization: `Bearer ${token}` }
            });
        } catch (error) {
            console.error('Failed to mark as read', error);
        }
    };

    const markAllAsRead = async () => {
        try {
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
            setUnreadCount(0);
            await fetch(`${API_URL}/api/notifications/read-all`, {
                method: 'PATCH',
                headers: { Authorization: `Bearer ${token}` }
            });
        } catch (error) {
            console.error('Failed to mark all as read', error);
        }
    };

    return (
        <NotificationContext.Provider
            value={{
                notifications,
                unreadCount,
                loading,
                pushStatus,
                isPushEnabled,
                needsHomeScreenInstall,
                lastPushError,
                serverPushStatus,
                markAsRead,
                markAllAsRead,
                subscribePush,
                unsubscribePush,
                sendTestPush,
                refreshPushStatus,
                refreshNotifications
            }}
        >
            {children}
        </NotificationContext.Provider>
    );
}

export const useNotifications = () => {
    const context = useContext(NotificationContext);
    if (!context) throw new Error('useNotifications must be used within a NotificationProvider');
    return context;
};

function urlBase64ToUint8Array(base64String: string) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
}
