import React from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router-dom';
import {
    LayoutDashboard,
    ShoppingCart,
    Package,
    Users,
    FileText,
    Settings,
    LogOut,
    Menu,
    X,
    Activity,
    UserCog,
    Shield,
    TrendingUp,
    Receipt,
    Wallet,
    Calendar,
    Shirt,
    Truck,
    Banknote,
    BarChart3,
    Megaphone,
    MessageCircle,
    AlertCircle,
    Briefcase,
    RefreshCw,
    Printer,
    XCircle,
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useWhatsAppInboxStore } from '../../store/whatsappInboxStore';
import { useLabelPrintStore } from '../../store/labelPrintStore';
import { WhatsAppPopupAlert } from '../marketing/WhatsAppPopupAlert';
import { NetworkStatus } from '../NetworkStatus';
import { WindowControls } from './WindowControls';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { showToast } from '../ui/Toast';
import { clearAllPersistedPageStates, saveScrollPosition } from '../../lib/pageState';
import appIcon from '/icon.png';

type PermissionKey = 'permViewReports' | 'permViewInsights' | 'permManageProducts' | 'permViewSales' | 'permViewGstReports' | 'permManageUsers' | 'permEditSettings' | 'permManageCashDrawer' | 'permManageInventory' | 'permDeleteAudit';
type ShopBrand = {
    shopName: string;
    logo: string;
};

interface MenuItem {
    path: string;
    icon: React.ElementType;
    label: string;
    adminOnly?: boolean;
    requiredPerm?: PermissionKey;
}

const MENU_ITEMS: MenuItem[] = [
    { path: '/', icon: LayoutDashboard, label: 'Dashboard' },
    { path: '/manager', icon: Briefcase, label: 'AI Store Manager', adminOnly: true, requiredPerm: 'permViewInsights' },
    { path: '/pos', icon: ShoppingCart, label: 'Point of Sale' },
    { path: '/forecasting', icon: TrendingUp, label: 'Sales Forecasting', adminOnly: true, requiredPerm: 'permViewInsights' },
    { path: '/products', icon: Shirt, label: 'Products', adminOnly: true, requiredPerm: 'permManageProducts' },
    { path: '/purchases', icon: Truck, label: 'Purchases', adminOnly: true, requiredPerm: 'permManageInventory' },
    { path: '/stock', icon: Package, label: 'Stock', adminOnly: true, requiredPerm: 'permManageInventory' },
    { path: '/customers', icon: Users, label: 'Customers' },
    { path: '/campaigns', icon: Megaphone, label: 'Marketing', adminOnly: true, requiredPerm: 'permEditSettings' },
    { path: '/sales', icon: Receipt, label: 'Sales History', adminOnly: true, requiredPerm: 'permViewSales' },
    { path: '/profit', icon: BarChart3, label: 'Profit & Analysis', adminOnly: true },
    { path: '/expenses', icon: Banknote, label: 'Expenses', adminOnly: true, requiredPerm: 'permManageCashDrawer' },
    { path: '/cash-drawer', icon: Wallet, label: 'Cash Register', adminOnly: true, requiredPerm: 'permManageCashDrawer' },
    { path: '/reports', icon: FileText, label: 'GST Reports', adminOnly: true, requiredPerm: 'permViewGstReports' },
    { path: '/users', icon: UserCog, label: 'User Management', adminOnly: true, requiredPerm: 'permManageUsers' },
    { path: '/permissions', icon: Shield, label: 'User Permissions', adminOnly: true, requiredPerm: 'permManageUsers' },
    { path: '/activity', icon: Activity, label: 'Activity Log', adminOnly: true, requiredPerm: 'permDeleteAudit' },
    { path: '/settings', icon: Settings, label: 'Settings', adminOnly: true, requiredPerm: 'permEditSettings' },
];

const getSavedSidebarState = (userId?: string): boolean => {
    if (!userId) return true;
    try {
        const saved = localStorage.getItem(`zain_sidebar_open_${userId}`);
        return saved !== null ? saved === 'true' : true;
    } catch {
        return true;
    }
};

export const MainLayout: React.FC = () => {
    const { user, login, logout } = useAuthStore();
    const [sidebarOpen, setSidebarOpen] = React.useState<boolean>(() => {
        const currentUser = useAuthStore.getState().user;
        return getSavedSidebarState(currentUser?.id);
    });
    const [shopBrand, setShopBrand] = React.useState<ShopBrand>({
        shopName: 'Zain POS',
        logo: '',
    });
    const location = useLocation();
    const navigate = useNavigate();
    const mainScrollRef = React.useRef<HTMLElement>(null);
    const suppressScrollSaveRef = React.useRef(false);

    React.useLayoutEffect(() => {
        suppressScrollSaveRef.current = true;
        if (mainScrollRef.current) {
            mainScrollRef.current.scrollTop = 0;
        }
        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0);
        const id = raf(() => {
            suppressScrollSaveRef.current = false;
        });
        return () => {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id as number);
        };
    }, [location.pathname]);

    const handleMainScroll = (e: React.UIEvent<HTMLElement>) => {
        if (suppressScrollSaveRef.current || location.pathname === '/pos') return;
        saveScrollPosition(location.pathname, e.currentTarget.scrollTop, user?.id);
    };
    const {
        unreadCount: waUnreadCount,
        refreshInbox: refreshWhatsAppInbox,
        requestOpenThread,
    } = useWhatsAppInboxStore();
    const {
        activeJob: activeLabelJob,
        isSpooling: isSpoolingLabels,
        cancelling: cancellingLabelJob,
        cancelActiveJob: cancelActiveLabelJob,
        clearJob: clearActiveLabelJob,
    } = useLabelPrintStore();

    // Global real-time background polling for incoming WhatsApp replies (no manual Refresh needed)
    React.useEffect(() => {
        if (!user?.id) return;
        const canAccessMarketing = user.role === 'ADMIN' || Boolean(user.permEditSettings);
        if (!canAccessMarketing) return;

        void refreshWhatsAppInbox(false);
        const timer = setInterval(() => {
            void refreshWhatsAppInbox(true);
        }, 5000);

        const cleanupOpen = window.electronAPI?.messaging?.onOpenInboxThread?.((phone) => {
            requestOpenThread(phone);
            navigate('/campaigns?tab=inbox');
        });

        return () => {
            clearInterval(timer);
            cleanupOpen?.();
        };
    }, [user?.id, user?.role, user?.permEditSettings]);

    // Restore user's specific sidebar preference whenever user ID loads or switches
    React.useEffect(() => {
        if (user?.id) {
            setSidebarOpen(getSavedSidebarState(user.id));
        }
    }, [user?.id]);

    const toggleSidebar = () => {
        setSidebarOpen((prev) => {
            const next = !prev;
            if (user?.id) {
                try {
                    localStorage.setItem(`zain_sidebar_open_${user.id}`, String(next));
                } catch {
                    // Ignore storage errors
                }
            }
            return next;
        });
    };

    // Real-time Permission Sync - Enhanced version with proper error handling
    React.useEffect(() => {
        if (!user?.id) return;

        const syncPermissions = async () => {
            try {
                // Use secure query with proper permission validation
                const res = await window.electronAPI.db.secureQuery({
                    model: 'user',
                    method: 'findUnique',
                    args: {
                        where: { id: user.id },
                        select: {
                            id: true,
                            username: true,
                            name: true,
                            role: true,
                            isActive: true,
                            permPrintSticker: true,
                            permAddItem: true,
                            permDeleteProduct: true,
                            permVoidSale: true,
                            permViewReports: true,
                            permViewSales: true,
                            permViewGstReports: true,
                            permManageProducts: true,
                            permEditSettings: true,
                            permEditSales: true,
                            permManageInventory: true,
                            permManageUsers: true,
                            permViewCostPrice: true,
                            permChangePayment: true,
                            permDeleteAudit: true,
                            permBulkUpdate: true,
                            permBackDateSale: true,
                            permViewInsights: true,
                            permManageCashDrawer: true,
                            maxDiscount: true,
                        }
                    },
                    userId: user.id
                });

                if (res.success && res.data) {
                    const freshUser = res.data;

                    // Check if user account has been deactivated
                    if (!freshUser.isActive) {
                        console.warn('User account deactivated - logging out');
                        handleLogout();
                        return;
                    }

                    // Only update if permissions actually changed (prevent unnecessary re-renders)
                    const normalizePerms = (u: any) => JSON.stringify({
                        role: u?.role || '',
                        isActive: Boolean(u?.isActive),
                        permPrintSticker: Boolean(u?.permPrintSticker),
                        permAddItem: Boolean(u?.permAddItem),
                        permDeleteProduct: Boolean(u?.permDeleteProduct),
                        permVoidSale: Boolean(u?.permVoidSale),
                        permViewReports: Boolean(u?.permViewReports),
                        permViewSales: Boolean(u?.permViewSales),
                        permViewGstReports: Boolean(u?.permViewGstReports),
                        permManageProducts: Boolean(u?.permManageProducts),
                        permEditSettings: Boolean(u?.permEditSettings),
                        permEditSales: Boolean(u?.permEditSales),
                        permManageInventory: Boolean(u?.permManageInventory),
                        permManageUsers: Boolean(u?.permManageUsers),
                        permViewCostPrice: Boolean(u?.permViewCostPrice),
                        permChangePayment: Boolean(u?.permChangePayment),
                        permDeleteAudit: Boolean(u?.permDeleteAudit),
                        permBulkUpdate: Boolean(u?.permBulkUpdate),
                        permBackDateSale: Boolean(u?.permBackDateSale),
                        permViewInsights: Boolean(u?.permViewInsights),
                        permManageCashDrawer: Boolean(u?.permManageCashDrawer),
                        maxDiscount: Number(u?.maxDiscount || 0)
                    });

                    if (normalizePerms(user) !== normalizePerms(freshUser)) {
                        login(freshUser);
                    }
                } else if (res.error) {
                    console.warn('Permission sync failed:', res.error);
                    // If user not found or permission denied, log them out
                    if (res.error.includes('not found') || res.error.includes('Permission denied')) {
                        handleLogout();
                    }
                }
            } catch (error) {
                console.error('Permission sync error:', error);
            }
        };

        // Initial sync after login
        syncPermissions();

        // Set up periodic sync every 30 seconds (less aggressive to prevent UI issues)
        const interval = setInterval(syncPermissions, 30000);

        return () => clearInterval(interval);
    }, [user?.id]);

    React.useEffect(() => {
        document.documentElement.classList.remove('dark');
    }, []);

    React.useEffect(() => {
        const loadShopBrand = async () => {
            try {
                const result = await window.electronAPI.settings.get({ key: 'SHOP_SETTINGS' });
                if (result?.success && result.data) {
                    const parsed = JSON.parse(result.data as string);
                    setShopBrand({
                        shopName: parsed?.shopName || 'Zain POS',
                        logo: parsed?.logo || '',
                    });
                }
            } catch {
                // no-op
            }
        };

        const handleBrandUpdate = (event: Event) => {
            const detail = (event as CustomEvent<ShopBrand>).detail;
            setShopBrand({
                shopName: detail?.shopName || 'Zain POS',
                logo: detail?.logo || '',
            });
        };

        loadShopBrand();
        window.addEventListener('shop-brand-updated', handleBrandUpdate);

        return () => {
            window.removeEventListener('shop-brand-updated', handleBrandUpdate);
        };
    }, []);

    const handleLogout = () => {
        clearAllPersistedPageStates();
        logout();
        navigate('/login');
    };

    const canManageRegister = user?.role === 'ADMIN' || Boolean(user?.permManageCashDrawer);
    const [registerPrompt, setRegisterPrompt] = React.useState<{
        isOpen: boolean;
        intent: 'close' | 'logout';
        expectedCash: number;
        activityCount: number;
        date: string;
    }>({
        isOpen: false,
        intent: 'close',
        expectedCash: 0,
        activityCount: 0,
        date: '',
    });

    const [eveningRegisterOpen, setEveningRegisterOpen] = React.useState(false);
    const [eveningExpectedCash, setEveningExpectedCash] = React.useState(0);
    const [bgBulkSync, setBgBulkSync] = React.useState<{
        running: boolean;
        percentage: number;
        synced: number;
        total: number;
        message: string;
    }>({ running: false, percentage: 0, synced: 0, total: 0, message: '' });
    const bgSyncWasRunningRef = React.useRef(false);
    const currentPathnameRef = React.useRef(location.pathname);

    React.useEffect(() => {
        currentPathnameRef.current = location.pathname;
    }, [location.pathname]);

    React.useEffect(() => {
        if (!user) return;
        let active = true;

        const handleBulkUpdate = (status: any) => {
            if (!active || !status) return;
            if (status.running) {
                bgSyncWasRunningRef.current = true;
                setBgBulkSync({
                    running: true,
                    percentage: status.percentage || 0,
                    synced: status.synced || 0,
                    total: status.total || 0,
                    message: status.message || 'Syncing cloud data...',
                });
                return;
            }
            if (bgSyncWasRunningRef.current) {
                bgSyncWasRunningRef.current = false;
                if (currentPathnameRef.current !== '/settings') {
                    if (status.error) {
                        showToast('Background bulk sync stopped: ' + status.error, 'error');
                    } else if (status.cancelled) {
                        showToast('Bulk sync paused. Reopen Settings to resume.', 'warning');
                    } else if (status.completed) {
                        showToast(status.message || 'Bulk sync completed!', 'success');
                    }
                }
            }
            setBgBulkSync({ running: false, percentage: 0, synced: 0, total: 0, message: '' });
        };

        window.electronAPI?.db?.getBulkSyncStatus?.().then(handleBulkUpdate).catch(() => undefined);
        const unsubscribe = window.electronAPI?.db?.onBulkSyncProgress?.(handleBulkUpdate);

        return () => {
            active = false;
            if (typeof unsubscribe === 'function') unsubscribe();
        };
    }, [user?.id]);

    const checkUnreconciledRegister = React.useCallback(async () => {
        try {
            if (!window.electronAPI?.register?.getCurrent) return null;
            const res = await window.electronAPI.register.getCurrent();
            if (res?.success && res.data) {
                const summary = res.data;
                const isOpen = summary.register?.status === 'OPEN';
                const txCount = summary.transactions?.length || 0;
                const hasActivity =
                    txCount > 0 ||
                    Math.abs(summary.cashSales || 0) > 0 ||
                    Boolean(summary.isPreviousDayUnclosed);
                if (isOpen && hasActivity) {
                    return {
                        isOpen: true,
                        expectedCash: summary.expectedCashInDrawer ?? summary.register.openingFloat ?? 0,
                        activityCount: txCount,
                        date: summary.unclosedRegisterDate || summary.register.date || new Date().toISOString().slice(0, 10),
                    };
                }
            }
        } catch (e) {
            console.error('Failed to check register status:', e);
        }
        return null;
    }, []);

    // Evening reminder & register state observer (active from 18:00 / 6:00 PM onwards or past day unclosed)
    React.useEffect(() => {
        if (!canManageRegister) {
            setEveningRegisterOpen(false);
            return;
        }

        let isMounted = true;
        const updateEveningStatus = async () => {
            const hour = new Date().getHours();
            const isEveningTime = hour >= 18;
            const reg = await checkUnreconciledRegister();
            if (isMounted) {
                if (reg && (isEveningTime || reg.date !== new Date().toISOString().slice(0, 10))) {
                    setEveningRegisterOpen(true);
                    setEveningExpectedCash(reg.expectedCash);
                } else {
                    setEveningRegisterOpen(false);
                }
            }
        };

        updateEveningStatus();
        const interval = setInterval(updateEveningStatus, 60000);
        window.addEventListener('register-status-changed', updateEveningStatus);

        return () => {
            isMounted = false;
            clearInterval(interval);
            window.removeEventListener('register-status-changed', updateEveningStatus);
        };
    }, [canManageRegister, checkUnreconciledRegister, location.pathname]);

    const handleCloseWindowAttempt = async () => {
        if (!canManageRegister) {
            window.electronAPI?.app?.closeWindow?.();
            return;
        }
        const reg = await checkUnreconciledRegister();
        if (reg) {
            setRegisterPrompt({
                isOpen: true,
                intent: 'close',
                expectedCash: reg.expectedCash,
                activityCount: reg.activityCount,
                date: reg.date,
            });
        } else {
            window.electronAPI?.app?.closeWindow?.();
        }
    };

    const handleLogoutAttempt = async () => {
        if (!canManageRegister) {
            handleLogout();
            return;
        }
        const reg = await checkUnreconciledRegister();
        if (reg) {
            setRegisterPrompt({
                isOpen: true,
                intent: 'logout',
                expectedCash: reg.expectedCash,
                activityCount: reg.activityCount,
                date: reg.date,
            });
        } else {
            handleLogout();
        }
    };

    const filteredMenuItems = React.useMemo(() => {
        if (!user) return [];
        const isAdmin = user.role === 'ADMIN';
        return MENU_ITEMS.filter(
            (item) => !item.adminOnly ||
                isAdmin ||
                Boolean(item.requiredPerm && user[item.requiredPerm])
        );
    }, [user]);

    return (
        <div className="flex h-full bg-gray-50 dark:bg-dark-bg">
            {/* Sidebar */}
            <aside
                className={`${
                    sidebarOpen ? 'w-52' : 'w-16'
                } bg-white dark:bg-dark-card border-r border-gray-200 dark:border-dark-border transition-[width] duration-300 ease-in-out overflow-hidden flex flex-col flex-shrink-0 will-change-[width]`}
            >
                {/* Logo & Toggle */}
                <div
                    className={`h-12 flex items-center ${sidebarOpen ? 'justify-between px-3' : 'justify-center px-2'} border-b border-gray-200 dark:border-dark-border select-none`}
                    style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
                >
                    <div
                        className={`h-full flex items-center overflow-hidden transition-all duration-300 ease-in-out ${
                            sidebarOpen ? 'max-w-[150px] opacity-100' : 'max-w-0 opacity-0 pointer-events-none'
                        }`}
                    >
                        <div className="flex items-center gap-3 px-2.5 whitespace-nowrap">
                            <div className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                                <img
                                    src={appIcon}
                                    alt="Zain POS"
                                    className="w-7 h-7 max-w-none object-contain rounded-md shadow-xs"
                                />
                            </div>
                            <h1 className="text-base font-bold gradient-primary bg-clip-text text-transparent tracking-tight">
                                Zain POS
                            </h1>
                        </div>
                    </div>
                    <button
                        onClick={toggleSidebar}
                        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                        className="w-8 h-8 flex items-center justify-center hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg flex-shrink-0 transition-colors duration-200"
                        title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
                    >
                        {sidebarOpen ? <X className="w-4 h-4 text-gray-500 dark:text-gray-400" /> : <Menu className="w-5 h-5 text-gray-600 dark:text-gray-300" />}
                    </button>
                </div>

                {/* Navigation */}
                <nav className={`flex-1 space-y-1 overflow-y-auto ${!sidebarOpen ? 'no-scrollbar px-2.5' : 'sidebar-scroll px-3'} pt-2 pb-2`}>
                    {filteredMenuItems.map((item) => {
                        const Icon = item.icon;
                        const isActive = location.pathname === item.path;

                        return (
                            <Link
                                key={item.path}
                                to={item.path}
                                className={`${isActive ? 'sidebar-link-active' : 'sidebar-link'} relative ${
                                    !sidebarOpen ? 'justify-center !px-0' : ''
                                }`}
                                title={!sidebarOpen ? item.label : ''}
                            >
                                <Icon className="w-5 h-5 flex-shrink-0" />
                                <span
                                    className={`whitespace-nowrap overflow-hidden transition-all duration-300 ease-in-out flex-1 flex items-center justify-between ${
                                        sidebarOpen
                                            ? 'max-w-[140px] opacity-100 ml-3'
                                            : 'max-w-0 w-0 opacity-0 ml-0 pointer-events-none'
                                    }`}
                                >
                                    <span>{item.label}</span>
                                    {item.path === '/campaigns' && waUnreadCount > 0 && (
                                        <span className="bg-emerald-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center leading-none">
                                            {waUnreadCount}
                                        </span>
                                    )}
                                </span>
                                {!sidebarOpen && item.path === '/campaigns' && waUnreadCount > 0 && (
                                    <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-dark-card" />
                                )}
                            </Link>
                        );
                    })}
                </nav>

                {/* User info */}
                <div className={`border-t border-gray-200 dark:border-dark-border ${!sidebarOpen ? 'p-2.5' : 'px-3 py-2'}`}>
                    <div
                        className={`overflow-hidden transition-all duration-300 ease-in-out ${
                            sidebarOpen ? 'max-h-14 opacity-100 mb-1.5' : 'max-h-0 opacity-0 mb-0 pointer-events-none'
                        }`}
                    >
                        <div className="px-2.5 py-0.5 whitespace-nowrap">
                            <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                                {user?.name}
                            </p>
                            <p className="text-xs text-gray-600 dark:text-gray-400 truncate">
                                {user?.role}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={handleLogoutAttempt}
                        className={`w-full h-10 flex items-center ${
                            !sidebarOpen ? 'justify-center !px-0' : 'px-2.5'
                        } rounded-xl text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors duration-200`}
                        title={!sidebarOpen ? 'Logout' : ''}
                    >
                        <LogOut className="w-5 h-5 flex-shrink-0" />
                        <span
                            className={`whitespace-nowrap overflow-hidden transition-all duration-300 ease-in-out ${
                                sidebarOpen
                                    ? 'max-w-[140px] opacity-100 ml-3'
                                    : 'max-w-0 w-0 opacity-0 ml-0 pointer-events-none'
                            }`}
                        >
                            Logout
                        </span>
                    </button>
                </div>
            </aside>

            {/* Main content */}
            <div className="flex-1 flex flex-col overflow-hidden">
                {/* Header */}
                <header
                    className="h-12 bg-white dark:bg-dark-card border-b border-gray-200 dark:border-dark-border flex items-center justify-between pl-5 pr-2.5 select-none"
                    style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
                >
                    <div className="flex items-center gap-3" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
                        <h2 className="text-base font-bold text-gray-900 dark:text-white">
                            {MENU_ITEMS.find((item) => item.path === location.pathname)?.label ||
                                'Dashboard'}
                        </h2>
                        {location.pathname === '/cash-drawer' && (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-md border border-gray-200 dark:border-gray-700">
                                <Calendar className="w-3 h-3 text-indigo-500" />
                                {new Date().toLocaleDateString('en-IN', {
                                    weekday: 'short',
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                })}
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-2.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
                        {(user?.role === 'ADMIN' || user?.permEditSettings) && waUnreadCount > 0 && (
                            <button
                                onClick={() => navigate('/campaigns?tab=inbox')}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border transition-all bg-emerald-600 text-white border-emerald-700 shadow-sm shadow-emerald-500/30 animate-pulse hover:bg-emerald-700"
                                title="Open Unread WhatsApp Messages"
                            >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>{waUnreadCount} WhatsApp</span>
                            </button>
                        )}
                        {/* Evening Register Reminder Pill */}
                        {eveningRegisterOpen && canManageRegister && (
                            <button
                                type="button"
                                onClick={() => navigate('/cash-drawer')}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-700 hover:bg-amber-500/20 shadow-xs transition-all duration-150"
                                title="Daily Cash Register is still open. Click to reconcile."
                            >
                                <Wallet className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                                <span>Register Open (₹{eveningExpectedCash.toLocaleString('en-IN', { maximumFractionDigits: 0 })})</span>
                            </button>
                        )}
                        {/* Background Bulk Sync Indicator */}
                        {bgBulkSync.running && (
                            <button
                                type="button"
                                onClick={() => navigate('/settings?tab=sync')}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-700 hover:bg-blue-500/20 shadow-xs transition-all duration-150"
                                title={bgBulkSync.message || 'Bulk sync running in background. Click to view in Settings.'}
                            >
                                <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                                <span>
                                    Bulk Sync {bgBulkSync.percentage}%
                                    {bgBulkSync.total > 0 ? ` (${bgBulkSync.synced.toLocaleString()}/${bgBulkSync.total.toLocaleString()})` : ''}
                                </span>
                            </button>
                        )}
                        {/* Active Label Print Job Indicator / Cancel */}
                        {activeLabelJob && (
                            <div className="inline-flex items-center rounded-full bg-red-600 text-white border border-red-700 shadow-sm text-xs font-semibold overflow-hidden">
                                <button
                                    type="button"
                                    disabled={cancellingLabelJob}
                                    onClick={() => void cancelActiveLabelJob()}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 hover:bg-red-700 transition-colors disabled:opacity-70"
                                    title={`Stop active label print (${activeLabelJob.quantity} labels for ${activeLabelJob.productName})`}
                                >
                                    {isSpoolingLabels ? (
                                        <Printer className="w-3.5 h-3.5 animate-pulse" />
                                    ) : (
                                        <XCircle className="w-3.5 h-3.5" />
                                    )}
                                    <span>
                                        {cancellingLabelJob
                                            ? 'Stopping...'
                                            : `Stop Print (${activeLabelJob.quantity})`}
                                    </span>
                                </button>
                                {!isSpoolingLabels && !cancellingLabelJob && (
                                    <button
                                        type="button"
                                        onClick={clearActiveLabelJob}
                                        className="px-1.5 py-1 border-l border-red-500/60 hover:bg-red-700 transition-colors"
                                        title="Dismiss indicator"
                                        aria-label="Dismiss print indicator"
                                    >
                                        <X className="w-3 h-3" />
                                    </button>
                                )}
                            </div>
                        )}
                        {/* Network Status Indicator */}
                        <NetworkStatus />
                        {/* Integrated Floating Window Controls */}
                        <WindowControls onCloseClick={handleCloseWindowAttempt} />
                    </div>
                </header>

                {/* Page content */}
                <main
                    ref={mainScrollRef}
                    data-pos-scroll-container="true"
                    onScroll={handleMainScroll}
                    className={`flex-1 ${
                    location.pathname === '/pos'
                        ? 'overflow-hidden p-0'
                        : 'overflow-y-auto p-6'
                }`}>
                    <Outlet />
                </main>
            </div>
            {(user?.role === 'ADMIN' || user?.permEditSettings) && <WhatsAppPopupAlert />}

            {/* Cash Register Unreconciled Prompt Modal */}
            <Modal
                isOpen={registerPrompt.isOpen}
                onClose={() => setRegisterPrompt(prev => ({ ...prev, isOpen: false }))}
                title="Daily Cash Register Still Open"
                size="sm"
            >
                <div className="space-y-4 py-1">
                    <div className="flex items-start gap-3 p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl text-amber-900 dark:text-amber-200">
                        <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                        <div className="text-sm">
                            <p className="font-semibold text-amber-950 dark:text-amber-100">
                                Today's register has not been reconciled
                            </p>
                            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                                Closing the cash register at the end of the day records the counted cash drawer, detects discrepancies, and safely closes the register for today.
                            </p>
                        </div>
                    </div>

                    <div className="bg-gray-50 dark:bg-dark-bg p-3.5 rounded-xl border border-gray-200 dark:border-dark-border space-y-2 text-xs">
                        <div className="flex justify-between items-center">
                            <span className="text-gray-500 dark:text-gray-400">Register Date:</span>
                            <span className="font-medium text-gray-900 dark:text-white">{registerPrompt.date}</span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-gray-500 dark:text-gray-400">Drawer Activity:</span>
                            <span className="font-medium text-gray-900 dark:text-white">
                                {registerPrompt.activityCount} recorded {registerPrompt.activityCount === 1 ? 'entry' : 'entries'}
                            </span>
                        </div>
                        <div className="flex justify-between items-center pt-2 border-t border-gray-200 dark:border-dark-border text-sm font-semibold">
                            <span className="text-gray-700 dark:text-gray-300">Expected in Drawer:</span>
                            <span className="text-emerald-600 dark:text-emerald-400 font-mono">
                                ₹{registerPrompt.expectedCash.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                    </div>

                    <div className="pt-2 flex flex-col gap-2">
                        <Button
                            variant="primary"
                            className="w-full flex items-center justify-center gap-2 py-2.5 font-semibold shadow-sm"
                            onClick={() => {
                                setRegisterPrompt(prev => ({ ...prev, isOpen: false }));
                                navigate('/cash-drawer');
                            }}
                        >
                            <Wallet className="w-4 h-4" />
                            <span>Reconcile & Close Register Now</span>
                        </Button>

                        <div className="flex items-center gap-2 pt-1">
                            <Button
                                variant="ghost"
                                className="flex-1 text-xs text-gray-600 dark:text-gray-400 hover:text-gray-800"
                                onClick={() => setRegisterPrompt(prev => ({ ...prev, isOpen: false }))}
                            >
                                Stay in App
                            </Button>
                            <Button
                                variant="outline"
                                className="flex-1 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20 border-red-200 dark:border-red-800/40"
                                onClick={() => {
                                    const intent = registerPrompt.intent;
                                    setRegisterPrompt(prev => ({ ...prev, isOpen: false }));
                                    if (intent === 'close') {
                                        window.electronAPI?.app?.closeWindow?.();
                                    } else {
                                        handleLogout();
                                    }
                                }}
                            >
                                {registerPrompt.intent === 'close' ? 'Close App Anyway' : 'Logout Anyway'}
                            </Button>
                        </div>
                    </div>
                </div>
            </Modal>
        </div>
    );
};



