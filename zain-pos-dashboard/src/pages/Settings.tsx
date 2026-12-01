import { useEffect, useMemo, useState } from 'react';
import {
    Bell,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Cloud,
    CreditCard,
    Database,
    ExternalLink,
    Info,
    Printer,
    RefreshCw,
    Save,
    Send,
    Server,
    Store,
    Wifi,
    XCircle
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { adminService, type AdminSetting } from '@/features/admin/services/admin.service';
import { useNotifications } from '@/contexts/NotificationContext';
import { API_URL } from '@/lib/config';
import { cn } from '@/lib/utils';
import releases from '@/data/releases.json';

const editableKeys = [
    'SHOP_SETTINGS',
    'PAYMENT_METHODS',
    'CLOUD_SYNC_CONFIG',
    'PRINTER_CONFIG',
    'BACKUP_CONFIG',
    'CLOUD_API_URL'
] as const;

type SettingsTab = 'STORE' | 'PAYMENTS' | 'SYNC_HARDWARE' | 'ALERTS_INFO';

interface ShopFormState {
    shopName: string;
    phone: string;
    gstin: string;
    address: string;
    reviewUrl: string;
    extraFields: Record<string, unknown>;
}

const ALL_PAYMENT_MODES = [
    { id: 'CASH', label: 'Cash', desc: 'Physical cash payments at counter' },
    { id: 'UPI', label: 'UPI / QR', desc: 'GPay, PhonePe, Paytm instant UPI' },
    { id: 'CARD', label: 'Card', desc: 'Debit & credit card terminal' },
    { id: 'SPLIT', label: 'Split Payment', desc: 'Combine Cash + UPI/Card on one bill' }
] as const;

function safeParseJson(raw: string | undefined): any {
    if (!raw || !raw.trim()) return null;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export default function SettingsPage() {
    const [settings, setSettings] = useState<AdminSetting[]>([]);
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<SettingsTab>('STORE');
    const [savingKey, setSavingKey] = useState<string | null>(null);

    // Store profile state (SHOP_SETTINGS)
    const [shopForm, setShopForm] = useState<ShopFormState>({
        shopName: 'Zain Gents Palace',
        phone: '',
        gstin: '',
        address: '',
        reviewUrl: '',
        extraFields: {}
    });

    // Payment methods state (PAYMENT_METHODS)
    const [enabledMethods, setEnabledMethods] = useState<string[]>(['CASH', 'UPI', 'CARD']);
    const [defaultPaymentMethod, setDefaultPaymentMethod] = useState<string>('CASH');
    const [paymentExtra, setPaymentExtra] = useState<Record<string, unknown>>({});

    // Sync & hardware structured states
    const [apiUrlDraft, setApiUrlDraft] = useState<string>(API_URL || '');
    const [apiHealth, setApiHealth] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle');
    const [apiHealthTime, setApiHealthTime] = useState<string>('');
    const [syncConfig, setSyncConfig] = useState<Record<string, any>>({ enabled: true, intervalSeconds: 60 });
    const [printerConfig, setPrinterConfig] = useState<Record<string, any>>({});
    const [backupConfig, setBackupConfig] = useState<Record<string, any>>({});
    const [showAdvancedRaw, setShowAdvancedRaw] = useState(false);

    const {
        pushStatus,
        subscribePush,
        unsubscribePush,
        sendTestPush,
        isPushEnabled,
        unreadCount,
        needsHomeScreenInstall,
        lastPushError,
        serverPushStatus,
        refreshPushStatus
    } = useNotifications();
    const [subscribingPush, setSubscribingPush] = useState(false);
    const [testingPush, setTestingPush] = useState(false);
    const [lastTestSummary, setLastTestSummary] = useState<string | null>(null);

    useEffect(() => {
        void loadSettings();
    }, []);

    function hydrateFromSettings(list: AdminSetting[]) {
        const byKey = new Map(list.map((s) => [s.key, s.value]));

        // 1. SHOP_SETTINGS
        const parsedShop = safeParseJson(byKey.get('SHOP_SETTINGS'));
        if (parsedShop && typeof parsedShop === 'object' && !Array.isArray(parsedShop)) {
            const { shopName, name, phone, supportPhone, gstin, address, branch, reviewUrl, ...rest } = parsedShop;
            setShopForm({
                shopName: String(shopName || name || 'Zain Gents Palace'),
                phone: String(phone || supportPhone || ''),
                gstin: String(gstin || ''),
                address: String(address || branch || ''),
                reviewUrl: typeof reviewUrl === 'string' ? reviewUrl : '',
                extraFields: rest
            });
        }

        // 2. PAYMENT_METHODS (supports either string[] OR { enabled: string[], defaultMethod, ... })
        const parsedPayments = safeParseJson(byKey.get('PAYMENT_METHODS'));
        if (Array.isArray(parsedPayments)) {
            setEnabledMethods(parsedPayments.map((m) => String(m).toUpperCase()));
            setPaymentExtra({ __wasArray: true });
        } else if (parsedPayments && typeof parsedPayments === 'object') {
            const listMethods = Array.isArray(parsedPayments.enabled)
                ? parsedPayments.enabled.map((m: any) => String(m).toUpperCase())
                : ['CASH', 'UPI', 'CARD'];
            setEnabledMethods(listMethods);
            setDefaultPaymentMethod(String(parsedPayments.defaultMethod || listMethods[0] || 'CASH').toUpperCase());
            const { enabled: _e, defaultMethod: _d, ...rest } = parsedPayments;
            setPaymentExtra(rest);
        }

        // 3. CLOUD_API_URL
        const rawApiUrl = byKey.get('CLOUD_API_URL');
        if (rawApiUrl) setApiUrlDraft(rawApiUrl);

        // 4. CLOUD_SYNC_CONFIG
        const parsedSync = safeParseJson(byKey.get('CLOUD_SYNC_CONFIG'));
        if (parsedSync && typeof parsedSync === 'object') setSyncConfig(parsedSync);

        // 5. PRINTER_CONFIG
        const parsedPrinter = safeParseJson(byKey.get('PRINTER_CONFIG'));
        if (parsedPrinter && typeof parsedPrinter === 'object') setPrinterConfig(parsedPrinter);

        // 6. BACKUP_CONFIG
        const parsedBackup = safeParseJson(byKey.get('BACKUP_CONFIG'));
        if (parsedBackup && typeof parsedBackup === 'object') setBackupConfig(parsedBackup);
    }

    async function loadSettings() {
        try {
            setLoading(true);
            const data = await adminService.getSettings([...editableKeys]);
            setSettings(data);
            hydrateFromSettings(data);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to load settings');
        } finally {
            setLoading(false);
        }
    }

    const settingsMap = useMemo(() => new Map(settings.map((s) => [s.key, s])), [settings]);

    async function persistSetting(key: string, value: string, successLabel: string) {
        try {
            setSavingKey(key);
            const updated = await adminService.setSetting(key, value);
            setSettings((prev) => {
                const exists = prev.some((item) => item.key === key);
                return exists
                    ? prev.map((item) => (item.key === key ? updated : item))
                    : [...prev, updated];
            });
            toast.success(successLabel);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || `Failed to save ${successLabel}`);
        } finally {
            setSavingKey(null);
        }
    }

    async function saveStoreProfile() {
        if (!shopForm.shopName.trim()) {
            toast.error('Store name is required');
            return;
        }
        const cleanedGstin = shopForm.gstin.trim().toUpperCase();
        if (cleanedGstin && !/^[0-9A-Z]{15}$/.test(cleanedGstin)) {
            toast.error('GSTIN must be 15 alphanumeric characters (or leave blank)');
            return;
        }
        const payload = {
            ...shopForm.extraFields,
            shopName: shopForm.shopName.trim(),
            phone: shopForm.phone.trim(),
            gstin: cleanedGstin,
            address: shopForm.address.trim(),
            reviewUrl: shopForm.reviewUrl.trim()
        };
        await persistSetting('SHOP_SETTINGS', JSON.stringify(payload), 'Store profile updated');
    }

    async function savePaymentOptions() {
        if (enabledMethods.length === 0) {
            toast.error('Select at least one payment method');
            return;
        }
        const safeDefault = enabledMethods.includes(defaultPaymentMethod)
            ? defaultPaymentMethod
            : enabledMethods[0];

        const { __wasArray, ...rest } = paymentExtra;
        const payload = __wasArray && Object.keys(rest).length === 0
            ? enabledMethods
            : { ...rest, enabled: enabledMethods, defaultMethod: safeDefault };

        await persistSetting('PAYMENT_METHODS', JSON.stringify(payload), 'Payment methods updated');
    }

    function togglePaymentMethod(modeId: string) {
        setEnabledMethods((prev) => {
            if (prev.includes(modeId)) {
                if (prev.length === 1) {
                    toast.error('At least one payment mode must stay enabled');
                    return prev;
                }
                return prev.filter((m) => m !== modeId);
            }
            return [...prev, modeId];
        });
    }

    async function testApiConnection() {
        const targetBase = (apiUrlDraft || API_URL || '').replace(/\/+$/, '');
        if (!targetBase) {
            toast.error('Enter an API URL first');
            return;
        }
        setApiHealth('checking');
        try {
            const res = await fetch(`${targetBase}/health`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            setApiHealth('ok');
            setApiHealthTime(json?.timestamp ? new Date(json.timestamp).toLocaleTimeString('en-IN') : 'Connected');
            toast.success('Cloud API is online');
        } catch {
            setApiHealth('error');
            toast.error('Could not reach API /health endpoint');
        }
    }

    async function handleEnablePush(forceRefresh = false) {
        setSubscribingPush(true);
        try {
            await subscribePush(forceRefresh);
            await refreshPushStatus();
        } finally {
            setSubscribingPush(false);
        }
    }

    async function handleSendTestPush() {
        setTestingPush(true);
        setLastTestSummary(null);
        try {
            const res = await sendTestPush();
            if (res) {
                if (res.sent > 0) {
                    setLastTestSummary(`Delivered to ${res.sent}/${res.targetSubscriptions} subscribed device(s).`);
                } else if (res.targetSubscriptions === 0) {
                    setLastTestSummary('No saved device subscription found on server. Tap Enable Push Alerts first.');
                } else {
                    const detail = res.errors?.[0]?.message || 'Gateway rejected delivery';
                    setLastTestSummary(`Failed (${res.failed}/${res.targetSubscriptions}): ${detail}`);
                }
            }
        } finally {
            setTestingPush(false);
        }
    }

    const tabs: Array<{ id: SettingsTab; label: string; icon: React.ElementType }> = [
        { id: 'STORE', label: 'Store Details', icon: Store },
        { id: 'PAYMENTS', label: 'Payment Options', icon: CreditCard },
        { id: 'SYNC_HARDWARE', label: 'Sync & Hardware', icon: Cloud },
        { id: 'ALERTS_INFO', label: 'Alerts & Version', icon: Bell }
    ];

    const latestRelease = Array.isArray(releases) ? releases[0] : null;

    if (loading) {
        return (
            <div className="flex-1 space-y-4 pb-12">
                <div>
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Settings</h2>
                    <p className="text-muted-foreground text-xs sm:text-sm">Loading store & monitor configurations...</p>
                </div>
                <div className="flex justify-center p-16 text-muted-foreground animate-pulse text-sm">
                    Loading settings...
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col flex-1 space-y-4 sm:space-y-6 pb-8 max-w-6xl mx-auto w-full min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div>
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Settings</h2>
                    <p className="text-muted-foreground text-xs sm:text-sm">
                        Store profile, accepted payment modes, sync status, and browser alert preferences.
                    </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void loadSettings()}>
                    <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Refresh
                </Button>
            </div>

            <div className="flex flex-col md:flex-row gap-4 md:gap-6 items-start min-w-0">
                {/* Navigation Tabs */}
                <aside className="w-full md:w-56 shrink-0 grid grid-cols-2 sm:flex sm:flex-wrap md:flex-col gap-1.5">
                    {tabs.map((tab) => {
                        const Icon = tab.icon;
                        const isActive = activeTab === tab.id;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={cn(
                                    'md:w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors text-left',
                                    isActive
                                        ? 'bg-slate-900 text-white shadow-sm'
                                        : 'bg-white border border-slate-200 md:border-transparent text-slate-600 hover:bg-muted hover:text-foreground'
                                )}
                            >
                                <Icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-white' : 'text-muted-foreground')} />
                                <span className="truncate">{tab.label}</span>
                            </button>
                        );
                    })}
                </aside>

                {/* Tab Panels */}
                <main className="flex-1 w-full min-w-0 space-y-4">
                    {activeTab === 'STORE' && (
                        <Card>
                            <CardHeader className="bg-muted/30 border-b">
                                <div className="flex items-center gap-3">
                                    <div className="p-2 rounded-lg bg-white border shadow-sm">
                                        <Store className="h-5 w-5 text-slate-800" />
                                    </div>
                                    <div>
                                        <CardTitle className="text-base sm:text-lg">Store Details</CardTitle>
                                        <CardDescription className="text-xs">
                                            Used on GST reports, receipt previews, and WhatsApp bills.
                                        </CardDescription>
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent className="p-4 sm:p-6 space-y-5">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="shopName">Store Name</Label>
                                        <Input
                                            id="shopName"
                                            value={shopForm.shopName}
                                            onChange={(e) => setShopForm((p) => ({ ...p, shopName: e.target.value }))}
                                            placeholder="Zain Gents Palace"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="gstin">GSTIN (15 characters)</Label>
                                        <Input
                                            id="gstin"
                                            value={shopForm.gstin}
                                            onChange={(e) => setShopForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                                            placeholder="e.g. 32PVGPS0686J1ZV"
                                            maxLength={15}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="phone">Contact Phone(s)</Label>
                                        <Input
                                            id="phone"
                                            value={shopForm.phone}
                                            onChange={(e) => setShopForm((p) => ({ ...p, phone: e.target.value }))}
                                            placeholder="9037106449, 7907026827"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="reviewUrl">Google Review URL (optional)</Label>
                                        <Input
                                            id="reviewUrl"
                                            value={shopForm.reviewUrl}
                                            onChange={(e) => setShopForm((p) => ({ ...p, reviewUrl: e.target.value }))}
                                            placeholder="https://g.page/r/..."
                                        />
                                    </div>
                                    <div className="space-y-1.5 sm:col-span-2">
                                        <Label htmlFor="address">Store Address</Label>
                                        <textarea
                                            id="address"
                                            rows={3}
                                            value={shopForm.address}
                                            onChange={(e) => setShopForm((p) => ({ ...p, address: e.target.value }))}
                                            placeholder="Building, Street, City, PIN"
                                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        />
                                    </div>
                                </div>

                                {/* Live Receipt Header Preview */}
                                <div className="rounded-xl border bg-slate-50/80 p-4 space-y-1.5">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                        Receipt Header Preview
                                    </p>
                                    <p className="font-bold text-slate-900">{shopForm.shopName || 'Store Name'}</p>
                                    {shopForm.address && (
                                        <p className="text-xs text-slate-600 whitespace-pre-line">{shopForm.address}</p>
                                    )}
                                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 pt-1">
                                        {shopForm.phone && <span>Ph: {shopForm.phone}</span>}
                                        {shopForm.gstin && <span>GSTIN: {shopForm.gstin}</span>}
                                    </div>
                                </div>

                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t">
                                    <span className="text-xs text-muted-foreground">
                                        {settingsMap.get('SHOP_SETTINGS')?.updatedAt
                                            ? `Last saved ${new Date(settingsMap.get('SHOP_SETTINGS')!.updatedAt).toLocaleString('en-IN')}`
                                            : 'Not saved to cloud yet'}
                                    </span>
                                    <Button onClick={() => void saveStoreProfile()} disabled={savingKey === 'SHOP_SETTINGS'}>
                                        <Save className="mr-2 h-4 w-4" />
                                        {savingKey === 'SHOP_SETTINGS' ? 'Saving...' : 'Save Store Profile'}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    )}

                    {activeTab === 'PAYMENTS' && (
                        <Card>
                            <CardHeader className="bg-muted/30 border-b">
                                <div className="flex items-center gap-3">
                                    <div className="p-2 rounded-lg bg-white border shadow-sm">
                                        <CreditCard className="h-5 w-5 text-slate-800" />
                                    </div>
                                    <div>
                                        <CardTitle className="text-base sm:text-lg">Payment Options</CardTitle>
                                        <CardDescription className="text-xs">
                                            Configure which payment tenders appear in reports and POS configuration.
                                        </CardDescription>
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent className="p-4 sm:p-6 space-y-5">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {ALL_PAYMENT_MODES.map((mode) => {
                                        const active = enabledMethods.includes(mode.id);
                                        return (
                                            <div
                                                key={mode.id}
                                                className={cn(
                                                    'flex items-center justify-between gap-3 rounded-xl border p-3.5 transition-colors',
                                                    active ? 'border-slate-300 bg-white' : 'border-slate-200 bg-slate-50/70'
                                                )}
                                            >
                                                <div className="min-w-0">
                                                    <p className="text-sm font-semibold text-slate-900">{mode.label}</p>
                                                    <p className="text-xs text-muted-foreground mt-0.5">{mode.desc}</p>
                                                </div>
                                                <Switch
                                                    checked={active}
                                                    onCheckedChange={() => togglePaymentMethod(mode.id)}
                                                    aria-label={`Toggle ${mode.label}`}
                                                />
                                            </div>
                                        );
                                    })}
                                </div>

                                <div className="space-y-1.5 max-w-xs">
                                    <Label htmlFor="defaultPayment">Default Counter Tender</Label>
                                    <select
                                        id="defaultPayment"
                                        value={enabledMethods.includes(defaultPaymentMethod) ? defaultPaymentMethod : enabledMethods[0]}
                                        onChange={(e) => setDefaultPaymentMethod(e.target.value)}
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                        {enabledMethods.map((m) => (
                                            <option key={m} value={m}>{m}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t">
                                    <span className="text-xs text-muted-foreground">
                                        {settingsMap.get('PAYMENT_METHODS')?.updatedAt
                                            ? `Last saved ${new Date(settingsMap.get('PAYMENT_METHODS')!.updatedAt).toLocaleString('en-IN')}`
                                            : 'Active defaults loaded'}
                                    </span>
                                    <Button onClick={() => void savePaymentOptions()} disabled={savingKey === 'PAYMENT_METHODS'}>
                                        <Save className="mr-2 h-4 w-4" />
                                        {savingKey === 'PAYMENT_METHODS' ? 'Saving...' : 'Save Payment Options'}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    )}

                    {activeTab === 'SYNC_HARDWARE' && (
                        <div className="space-y-4">
                            {/* Cloud API Connection Card */}
                            <Card>
                                <CardHeader className="bg-muted/30 border-b">
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <div className="flex items-center gap-3">
                                            <div className="p-2 rounded-lg bg-white border shadow-sm">
                                                <Server className="h-5 w-5 text-slate-800" />
                                            </div>
                                            <div>
                                                <CardTitle className="text-base">API Connection & Sync Policy</CardTitle>
                                                <CardDescription className="text-xs">
                                                    Verify cloud API health and desktop background sync parameters.
                                                </CardDescription>
                                            </div>
                                        </div>
                                        {apiHealth === 'ok' && (
                                            <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-700 gap-1">
                                                <CheckCircle2 className="h-3 w-3" /> Online ({apiHealthTime})
                                            </Badge>
                                        )}
                                        {apiHealth === 'error' && (
                                            <Badge variant="destructive" className="gap-1">
                                                <XCircle className="h-3 w-3" /> Unreachable
                                            </Badge>
                                        )}
                                    </div>
                                </CardHeader>
                                <CardContent className="p-4 sm:p-6 space-y-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="cloudApiUrl">Cloud API Endpoint URL</Label>
                                        <div className="flex flex-col sm:flex-row gap-2">
                                            <Input
                                                id="cloudApiUrl"
                                                value={apiUrlDraft}
                                                onChange={(e) => setApiUrlDraft(e.target.value)}
                                                placeholder="https://your-api.onrender.com"
                                            />
                                            <div className="flex gap-2 shrink-0">
                                                <Button type="button" variant="outline" onClick={() => void testApiConnection()} disabled={apiHealth === 'checking'}>
                                                    <Wifi className="h-4 w-4 mr-1.5" />
                                                    {apiHealth === 'checking' ? 'Checking...' : 'Test Health'}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    disabled={savingKey === 'CLOUD_API_URL'}
                                                    onClick={() => void persistSetting('CLOUD_API_URL', apiUrlDraft.trim(), 'Cloud API URL updated')}
                                                >
                                                    Save URL
                                                </Button>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t">
                                        <div className="flex items-center justify-between gap-3 rounded-lg border p-3 bg-slate-50/60">
                                            <div>
                                                <p className="text-sm font-medium">Background Sync Enabled</p>
                                                <p className="text-xs text-muted-foreground">Auto-sync sales, stock & cash drawer</p>
                                            </div>
                                            <Switch
                                                checked={Boolean(syncConfig.enabled ?? true)}
                                                onCheckedChange={(checked) => setSyncConfig((p) => ({ ...p, enabled: checked }))}
                                            />
                                        </div>
                                        <div className="rounded-lg border p-3 bg-slate-50/60 flex items-center justify-between gap-3">
                                            <div>
                                                <p className="text-sm font-medium">Sync Interval (sec)</p>
                                                <p className="text-xs text-muted-foreground">Min 15 seconds</p>
                                            </div>
                                            <Input
                                                type="number"
                                                min={15}
                                                max={3600}
                                                className="w-24 text-right h-8"
                                                value={Number(syncConfig.intervalSeconds ?? 60)}
                                                onChange={(e) => {
                                                    const parsed = parseInt(e.target.value, 10);
                                                    setSyncConfig((p) => ({
                                                        ...p,
                                                        intervalSeconds: Number.isNaN(parsed) ? 60 : Math.max(15, Math.min(3600, parsed))
                                                    }));
                                                }}
                                            />
                                        </div>
                                    </div>

                                    <div className="flex justify-end">
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            disabled={savingKey === 'CLOUD_SYNC_CONFIG'}
                                            onClick={() => void persistSetting('CLOUD_SYNC_CONFIG', JSON.stringify(syncConfig), 'Cloud sync config saved')}
                                        >
                                            <Save className="h-3.5 w-3.5 mr-1.5" />
                                            Save Sync Settings
                                        </Button>
                                    </div>
                                </CardContent>
                            </Card>

                            {/* Read-Only Hardware & Backup Summary */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <Card>
                                    <CardHeader className="pb-2">
                                        <div className="flex items-center gap-2">
                                            <Printer className="h-4 w-4 text-muted-foreground" />
                                            <CardTitle className="text-sm font-semibold">Receipt Printer (Synced from POS)</CardTitle>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="text-xs space-y-1.5 text-muted-foreground">
                                        {Object.keys(printerConfig).length === 0 ? (
                                            <p>No printer configuration synced from Desktop POS yet.</p>
                                        ) : (
                                            Object.entries(printerConfig).slice(0, 6).map(([k, v]) => (
                                                <div key={k} className="flex justify-between gap-2 border-b py-1 last:border-b-0">
                                                    <span className="font-medium text-slate-700">{k}</span>
                                                    <span className="truncate">{String(v)}</span>
                                                </div>
                                            ))
                                        )}
                                    </CardContent>
                                </Card>
                                <Card>
                                    <CardHeader className="pb-2">
                                        <div className="flex items-center gap-2">
                                            <Database className="h-4 w-4 text-muted-foreground" />
                                            <CardTitle className="text-sm font-semibold">Backup Status (Synced from POS)</CardTitle>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="text-xs space-y-1.5 text-muted-foreground">
                                        {Object.keys(backupConfig).length === 0 ? (
                                            <p>No backup status synced from Desktop POS yet.</p>
                                        ) : (
                                            Object.entries(backupConfig).slice(0, 6).map(([k, v]) => (
                                                <div key={k} className="flex justify-between gap-2 border-b py-1 last:border-b-0">
                                                    <span className="font-medium text-slate-700">{k}</span>
                                                    <span className="truncate">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
                                                </div>
                                            ))
                                        )}
                                    </CardContent>
                                </Card>
                            </div>

                            {/* Collapsible Raw Settings Inspector */}
                            <Card>
                                <button
                                    type="button"
                                    onClick={() => setShowAdvancedRaw((v) => !v)}
                                    className="w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-muted-foreground hover:text-foreground"
                                >
                                    <span>View Synced Configuration Keys (Read-Only Inspector)</span>
                                    {showAdvancedRaw ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                </button>
                                {showAdvancedRaw && (
                                    <CardContent className="pt-0 pb-4 space-y-2 border-t">
                                        {settings.map((s) => (
                                            <div key={s.key} className="rounded-lg bg-slate-50 border p-2.5 text-xs">
                                                <div className="flex items-center justify-between font-semibold text-slate-800 mb-1">
                                                    <span>{s.key}</span>
                                                    <span className="text-[11px] font-normal text-muted-foreground">
                                                        {new Date(s.updatedAt).toLocaleString('en-IN')}
                                                    </span>
                                                </div>
                                                <pre className="text-[11px] text-slate-600 overflow-x-auto whitespace-pre-wrap break-all font-mono">
                                                    {s.value}
                                                </pre>
                                            </div>
                                        ))}
                                    </CardContent>
                                )}
                            </Card>
                        </div>
                    )}

                    {activeTab === 'ALERTS_INFO' && (
                        <div className="space-y-4">
                            <Card>
                                <CardHeader className="bg-muted/30 border-b">
                                    <div className="flex items-center gap-3">
                                        <div className="p-2 rounded-lg bg-white border shadow-sm">
                                            <Bell className="h-5 w-5 text-slate-800" />
                                        </div>
                                        <div>
                                            <CardTitle className="text-base sm:text-lg">Push Notifications & Alerts</CardTitle>
                                            <CardDescription className="text-xs">
                                                Manage Web Push delivery on this phone/browser for voids, refunds, low stock, and shift closings.
                                            </CardDescription>
                                        </div>
                                    </div>
                                </CardHeader>
                                <CardContent className="p-4 sm:p-6 space-y-4">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-4 bg-slate-50/70">
                                        <div className="space-y-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <p className="text-sm font-semibold">This Device Push Status</p>
                                                <Badge
                                                    variant={isPushEnabled ? 'outline' : pushStatus === 'denied' ? 'destructive' : 'secondary'}
                                                    className={cn(isPushEnabled && 'border-emerald-300 bg-emerald-50 text-emerald-700')}
                                                >
                                                    {isPushEnabled
                                                        ? 'Subscribed'
                                                        : pushStatus === 'denied'
                                                            ? 'Blocked in Browser'
                                                            : pushStatus === 'unsupported'
                                                                ? 'Unsupported Browser'
                                                                : 'Not Subscribed'}
                                                </Badge>
                                                {serverPushStatus && (
                                                    <Badge variant="outline" className="text-[11px]">
                                                        {serverPushStatus.userSubscriptionCount} saved for you • {serverPushStatus.totalActiveSubscriptions} shop total
                                                    </Badge>
                                                )}
                                            </div>
                                            <p className="text-xs text-muted-foreground">
                                                Covers WhatsApp customer replies, new bills, voids, refunds, low stock, cash drawer &amp; social alerts ({unreadCount} unread in bell).
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                            <Button
                                                size="sm"
                                                onClick={() => void handleEnablePush(isPushEnabled)}
                                                disabled={subscribingPush || pushStatus === 'unsupported' || pushStatus === 'denied'}
                                            >
                                                {subscribingPush
                                                    ? 'Checking...'
                                                    : isPushEnabled
                                                        ? 'Refresh Push Key'
                                                        : 'Enable Push Alerts'}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                onClick={() => void handleSendTestPush()}
                                                disabled={testingPush || !isPushEnabled}
                                            >
                                                <Send className="h-3.5 w-3.5 mr-1.5" />
                                                {testingPush ? 'Sending...' : 'Send Test Alert'}
                                            </Button>
                                            {isPushEnabled && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => void unsubscribePush()}
                                                    className="text-muted-foreground hover:text-destructive"
                                                >
                                                    Turn Off
                                                </Button>
                                            )}
                                        </div>
                                    </div>

                                    {needsHomeScreenInstall && (
                                        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                                            iPhone/iPad requires installing this dashboard first: open in Safari, tap Share -&gt; Add to Home Screen, then launch Zain POS from your Home Screen and tap Enable Push Alerts.
                                        </p>
                                    )}

                                    {pushStatus === 'denied' && (
                                        <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
                                            Notifications are blocked in your browser site settings. Tap the lock/site-info icon next to the address bar, set Notifications to Allow, then reload.
                                        </p>
                                    )}

                                    {(lastTestSummary || lastPushError) && (
                                        <div className="rounded-lg border bg-white p-3 text-xs space-y-1">
                                            {lastTestSummary && (
                                                <p className="font-medium text-slate-800">{lastTestSummary}</p>
                                            )}
                                            {lastPushError && (
                                                <p className="text-rose-700">Last error: {lastPushError}</p>
                                            )}
                                        </div>
                                    )}
                                </CardContent>
                            </Card>

                            {latestRelease && (
                                <Card>
                                    <CardHeader className="pb-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <Info className="h-4 w-4 text-muted-foreground" />
                                                <CardTitle className="text-sm font-semibold">
                                                    Zain POS Platform v{latestRelease.version}
                                                </CardTitle>
                                            </div>
                                            <Badge variant="outline" className="text-xs">
                                                {latestRelease.date}
                                            </Badge>
                                        </div>
                                    </CardHeader>
                                    <CardContent className="space-y-2 text-xs text-muted-foreground">
                                        {(latestRelease.changes || []).slice(0, 5).map((item: any, idx: number) => (
                                            <div key={idx} className="rounded-lg border p-2.5 bg-slate-50/50">
                                                <p className="font-semibold text-slate-800">{item.title}</p>
                                                <p className="mt-0.5">{item.description}</p>
                                            </div>
                                        ))}
                                        {shopForm.reviewUrl && (
                                            <a
                                                href={shopForm.reviewUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="inline-flex items-center gap-1 text-primary font-medium hover:underline pt-1"
                                            >
                                                Open Store Review Link <ExternalLink className="h-3 w-3" />
                                            </a>
                                        )}
                                    </CardContent>
                                </Card>
                            )}
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}
