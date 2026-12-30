import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Activity,
    AlertTriangle,
    ArrowRightLeft,
    Banknote,
    Ban,
    Boxes,
    Calendar,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Clock,
    Code,
    Database,
    Download,
    Edit3,
    Eye,
    FileText,
    Filter,
    Lock,
    LogIn,
    LogOut,
    MessageCircle,
    Package,
    Percent,
    PlusCircle,
    Printer,
    Receipt,
    RefreshCw,
    RotateCcw,
    Search,
    Send,
    Settings,
    Shield,
    ShieldAlert,
    ShoppingCart,
    Tag,
    Trash2,
    User,
    Wallet,
    X,
} from 'lucide-react';
import { endOfDay, format, startOfDay, subDays } from 'date-fns';
import api from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
    CATEGORY_MAP,
    fmtIn,
    formatActionTitle,
    getActionCategory,
    getActionSeverity,
    parseAuditLog,
    type AuditCategory,
    type AuditLogRecord,
    type AuditLogUser,
    type CategoryFilter,
    type ParsedLogInfo,
    type SeverityLevel,
} from '@/lib/auditContract';

type DatePreset = 'ALL' | 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'CUSTOM';

interface ActivityMetaResponse {
    users: AuditLogUser[];
    actions: Array<{ action: string; count: number; severity?: Exclude<SeverityLevel, 'ALL'> }>;
    categories: AuditCategory[];
}

const PAGE_SIZE = 50;

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'ALL', label: 'All Events', icon: Activity },
    { id: 'sales', label: 'Sales & Bills', icon: ShoppingCart },
    { id: 'inventory', label: 'Inventory & Labels', icon: Package },
    { id: 'financial', label: 'Cash & Expenses', icon: Wallet },
    { id: 'messaging', label: 'Messaging', icon: MessageCircle },
    { id: 'auth', label: 'Staff & Security', icon: Shield },
    { id: 'system', label: 'System & Sync', icon: Settings },
];

const SEVERITY_BADGE_VARIANT: Record<Exclude<SeverityLevel, 'ALL'>, 'destructive' | 'warning' | 'success' | 'secondary'> = {
    CRITICAL: 'destructive',
    WARNING: 'warning',
    FINANCIAL: 'success',
    INFO: 'secondary',
};

const SEVERITY_ICON_BG: Record<Exclude<SeverityLevel, 'ALL'>, string> = {
    CRITICAL: 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/50 dark:text-rose-400 dark:border-rose-900',
    WARNING: 'bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-950/50 dark:text-amber-400 dark:border-amber-900',
    FINANCIAL: 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-900',
    INFO: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

function getActionVisual(action: string, category: AuditCategory, severity: Exclude<SeverityLevel, 'ALL'>) {
    const act = String(action || '').toUpperCase();
    let Icon: React.ComponentType<{ className?: string }> = Activity;

    if (act === 'LABEL_PRINT' || act === 'LABEL_TEMPLATE_SAVED' || act === 'RECEIPT_REPRINT' || act === 'TEST_PRINT') {
        Icon = Printer;
    } else if (act === 'EXCHANGE') {
        Icon = ArrowRightLeft;
    } else if (act === 'REFUND' || act === 'SALE_REFUND' || act === 'SALE_RETURN' || act === 'PURCHASE_REFUND') {
        Icon = RotateCcw;
    } else if (act === 'SALE_VOID' || act === 'PURCHASE_CANCEL' || act === 'CREDIT_NOTE_CANCEL' || act === 'CASH_REGISTER_CANCEL') {
        Icon = Ban;
    } else if (act === 'DISCOUNT_APPLIED') {
        Icon = Percent;
    } else if (act === 'PRICE_OVERRIDE' || act.includes('PRICE')) {
        Icon = Tag;
    } else if (act === 'USER_LOGIN') {
        Icon = LogIn;
    } else if (act === 'USER_LOGOUT') {
        Icon = LogOut;
    } else if (act === 'LOGIN_FAILED') {
        Icon = ShieldAlert;
    } else if (act === 'PASSWORD_CHANGE' || act.includes('PASSWORD') || act.includes('PERMISSION')) {
        Icon = Lock;
    } else if (act.includes('DELETE')) {
        Icon = Trash2;
    } else if (act.includes('CREATE')) {
        Icon = PlusCircle;
    } else if (act.includes('UPDATE') || act.includes('ADJUST')) {
        Icon = Edit3;
    } else if (act.includes('BACKUP') || act.includes('SYNC') || act === 'DATA_IMPORT' || act === 'EXCEL_AUDIT_COMMIT') {
        Icon = Database;
    } else if (act === 'REPORT_GENERATED') {
        Icon = FileText;
    } else if (act.includes('CREDIT_NOTE')) {
        Icon = Receipt;
    } else if (category === 'messaging') {
        Icon = Send;
    } else if (category === 'financial') {
        Icon = act.includes('EXPENSE') ? Banknote : Wallet;
    } else if (category === 'inventory') {
        Icon = Boxes;
    } else if (category === 'sales') {
        Icon = ShoppingCart;
    } else if (category === 'auth') {
        Icon = Shield;
    } else if (category === 'system') {
        Icon = Settings;
    }

    return {
        Icon,
        iconBg: SEVERITY_ICON_BG[severity],
        badgeVariant: SEVERITY_BADGE_VARIANT[severity],
    };
}

function formatMetricLabel(key: string): string {
    return key
        .replace(/([A-Z])/g, ' $1')
        .replace(/_/g, ' ')
        .trim()
        .replace(/^\w/, (c) => c.toUpperCase());
}

function formatMetricValue(key: string, val: unknown): string {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    if (typeof val === 'number') {
        const lower = key.toLowerCase();
        if (
            lower.includes('amount') ||
            lower.includes('price') ||
            (lower.includes('total') && !lower.includes('requestedtotal') && !lower.includes('count') && !lower.includes('line')) ||
            lower.includes('float') ||
            lower.includes('cash') ||
            lower.includes('difference') ||
            (lower.includes('discount') && !lower.includes('percent')) ||
            lower.includes('due') ||
            lower.includes('paid') ||
            (lower.includes('credit') && !lower.includes('code')) ||
            lower.includes('impact')
        ) {
            return `₹${fmtIn(val)}`;
        }
        return val.toLocaleString('en-IN');
    }
    if (typeof val === 'object') {
        try {
            return JSON.stringify(val);
        } catch {
            return String(val);
        }
    }
    return String(val);
}

interface ParsedRow {
    raw: AuditLogRecord;
    category: AuditCategory;
    severity: Exclude<SeverityLevel, 'ALL'>;
    parsed: ParsedLogInfo;
    operatorName: string;
    operatorRole: string;
}

export default function ActivityPage() {
    const [logs, setLogs] = useState<AuditLogRecord[]>([]);
    const [totalCount, setTotalCount] = useState(0);
    const [totalPages, setTotalPages] = useState(1);
    const [meta, setMeta] = useState<ActivityMetaResponse>({ users: [], actions: [], categories: [] });

    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [category, setCategory] = useState<CategoryFilter>('ALL');
    const [selectedAction, setSelectedAction] = useState<string>('ALL');
    const [selectedSeverity, setSelectedSeverity] = useState<SeverityLevel>('ALL');
    const [selectedUserId, setSelectedUserId] = useState<string>('ALL');
    const [datePreset, setDatePreset] = useState<DatePreset>('ALL');
    const [customStart, setCustomStart] = useState('');
    const [customEnd, setCustomEnd] = useState('');
    const [hideLogins, setHideLogins] = useState(true);
    const [hideSyncNoise, setHideSyncNoise] = useState(true);
    const [page, setPage] = useState(1);

    const [selectedLog, setSelectedLog] = useState<ParsedRow | null>(null);
    const [showRawJson, setShowRawJson] = useState(false);

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 250);
        return () => clearTimeout(t);
    }, [searchTerm]);

    const fetchMeta = useCallback(async () => {
        try {
            const res = await api.get<ActivityMetaResponse>('/activity/meta');
            setMeta(res.data || { users: [], actions: [], categories: [] });
        } catch (err) {
            console.error('Failed to fetch activity meta:', err);
        }
    }, []);

    const dateQueryParams = useMemo(() => {
        const now = new Date();
        if (datePreset === 'TODAY') {
            return { startDate: startOfDay(now).toISOString(), endDate: endOfDay(now).toISOString() };
        }
        if (datePreset === 'YESTERDAY') {
            const y = subDays(now, 1);
            return { startDate: startOfDay(y).toISOString(), endDate: endOfDay(y).toISOString() };
        }
        if (datePreset === '7D') {
            return { startDate: startOfDay(subDays(now, 6)).toISOString(), endDate: endOfDay(now).toISOString() };
        }
        if (datePreset === '30D') {
            return { startDate: startOfDay(subDays(now, 29)).toISOString(), endDate: endOfDay(now).toISOString() };
        }
        if (datePreset === 'CUSTOM') {
            return {
                startDate: customStart ? new Date(`${customStart}T00:00:00`).toISOString() : undefined,
                endDate: customEnd ? new Date(`${customEnd}T23:59:59.999`).toISOString() : undefined,
            };
        }
        return {};
    }, [datePreset, customStart, customEnd]);

    const fetchLogs = useCallback(async (isRefresh = false) => {
        if (isRefresh) setRefreshing(true);
        else setLoading(true);
        try {
            const params: Record<string, string | number> = {
                paginate: 'true',
                page,
                limit: PAGE_SIZE,
                includeSystem: String(!hideSyncNoise),
                hideLogins: String(hideLogins),
            };
            if (category !== 'ALL') params.category = category;
            if (selectedAction !== 'ALL') params.action = selectedAction;
            if (selectedSeverity !== 'ALL') params.severity = selectedSeverity;
            if (selectedUserId !== 'ALL') params.userId = selectedUserId;
            if (debouncedSearch) params.search = debouncedSearch;
            if (dateQueryParams.startDate) params.startDate = dateQueryParams.startDate;
            if (dateQueryParams.endDate) params.endDate = dateQueryParams.endDate;

            const res = await api.get<{
                logs: AuditLogRecord[];
                total: number;
                page: number;
                totalPages: number;
            }>('/activity', { params });

            const payload = res.data;
            if (Array.isArray(payload)) {
                setLogs(payload);
                setTotalCount(payload.length);
                setTotalPages(1);
            } else {
                setLogs(payload.logs || []);
                setTotalCount(payload.total || 0);
                setTotalPages(Math.max(1, payload.totalPages || 1));
            }
        } catch (err) {
            console.error('Failed to fetch activity logs:', err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [page, category, selectedAction, selectedSeverity, selectedUserId, debouncedSearch, hideLogins, hideSyncNoise, dateQueryParams]);

    useEffect(() => {
        void fetchMeta();
    }, [fetchMeta]);

    useEffect(() => {
        void fetchLogs();
    }, [fetchLogs]);

    const parsedRows = useMemo<ParsedRow[]>(() => {
        return logs.map((raw) => ({
            raw,
            category: getActionCategory(raw.action, raw.details),
            severity: getActionSeverity(raw.action),
            parsed: parseAuditLog(raw),
            operatorName: raw.user?.name || raw.user?.username || 'System',
            operatorRole: raw.user?.role || 'SYSTEM',
        }));
    }, [logs]);

    const filteredActionOptions = useMemo(() => {
        const list = meta.actions || [];
        return list
            .filter((item) => {
                if (hideSyncNoise && (item.action.startsWith('SYNC_') || item.action === 'DATA_SYNC')) return false;
                if (hideLogins && (item.action === 'USER_LOGIN' || item.action === 'USER_LOGOUT')) return false;
                if (category !== 'ALL') {
                    const catList = CATEGORY_MAP[category];
                    if (!catList.includes(item.action) && getActionCategory(item.action) !== category) return false;
                }
                return true;
            })
            .map((item) => ({
                action: item.action,
                label: formatActionTitle(item.action),
                count: item.count,
            }));
    }, [meta.actions, category, hideLogins, hideSyncNoise]);

    const pageSummary = useMemo(() => {
        let critical = 0;
        let warnings = 0;
        let financial = 0;
        for (const r of parsedRows) {
            if (r.severity === 'CRITICAL') critical++;
            else if (r.severity === 'WARNING') warnings++;
            else if (r.severity === 'FINANCIAL') financial++;
        }
        return { critical, warnings, financial };
    }, [parsedRows]);

    const handleRefreshAll = () => {
        void fetchMeta();
        void fetchLogs(true);
    };

    const handleExportCSV = () => {
        if (parsedRows.length === 0) return;
        const headers = ['Timestamp', 'Category', 'Severity', 'Action', 'Title', 'Operator', 'Role', 'Ref', 'Summary'];
        const rows = parsedRows.map((item) => [
            format(new Date(item.raw.createdAt), 'yyyy-MM-dd HH:mm:ss'),
            item.category.toUpperCase(),
            item.severity,
            item.raw.action,
            formatActionTitle(item.raw.action),
            item.operatorName,
            item.operatorRole,
            item.parsed.invoiceNo || item.parsed.structured?.entity?.code || '',
            item.parsed.narrative,
        ]);
        const csv = [headers, ...rows]
            .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
            .join('\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Zain_Cloud_Activity_${format(new Date(), 'yyyy-MM-dd_HHmm')}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const openDetailModal = (row: ParsedRow) => {
        setShowRawJson(false);
        setSelectedLog(row);
    };

    const resetFilters = () => {
        setSearchTerm('');
        setDebouncedSearch('');
        setCategory('ALL');
        setSelectedAction('ALL');
        setSelectedSeverity('ALL');
        setSelectedUserId('ALL');
        setDatePreset('ALL');
        setCustomStart('');
        setCustomEnd('');
        setPage(1);
    };

    return (
        <div className="space-y-6 pb-10">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white flex items-center gap-2.5">
                        <Activity className="w-7 h-7 text-primary" />
                        History & Security Audit
                    </h1>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                        Synced operational timeline of billing changes, discounts, register movements, inventory, labels, messaging, and logins.
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={handleRefreshAll} disabled={refreshing}>
                        <RefreshCw className={`w-4 h-4 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </Button>
                    <Button variant="default" size="sm" onClick={handleExportCSV} disabled={parsedRows.length === 0}>
                        <Download className="w-4 h-4 mr-1.5" />
                        Export Page CSV
                    </Button>
                </div>
            </div>

            {/* Summary KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Card
                    onClick={() => { setSelectedSeverity('ALL'); setPage(1); }}
                    className={`cursor-pointer ${selectedSeverity === 'ALL' ? 'ring-2 ring-primary' : ''}`}
                >
                    <CardContent className="p-4 flex items-center justify-between">
                        <div>
                            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Total Matching</div>
                            <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                                {totalCount.toLocaleString('en-IN')}
                            </div>
                        </div>
                        <Activity className="w-6 h-6 text-slate-400" />
                    </CardContent>
                </Card>

                <Card
                    onClick={() => { setSelectedSeverity(selectedSeverity === 'CRITICAL' ? 'ALL' : 'CRITICAL'); setPage(1); }}
                    className={`cursor-pointer ${selectedSeverity === 'CRITICAL' ? 'ring-2 ring-rose-500' : ''}`}
                >
                    <CardContent className="p-4 flex items-center justify-between">
                        <div>
                            <div className="text-xs font-bold uppercase tracking-wider text-rose-600">Critical (Page)</div>
                            <div className="text-2xl font-black text-rose-600 mt-1">{pageSummary.critical}</div>
                        </div>
                        <ShieldAlert className="w-6 h-6 text-rose-500" />
                    </CardContent>
                </Card>

                <Card
                    onClick={() => { setSelectedSeverity(selectedSeverity === 'WARNING' ? 'ALL' : 'WARNING'); setPage(1); }}
                    className={`cursor-pointer ${selectedSeverity === 'WARNING' ? 'ring-2 ring-amber-500' : ''}`}
                >
                    <CardContent className="p-4 flex items-center justify-between">
                        <div>
                            <div className="text-xs font-bold uppercase tracking-wider text-amber-600">Warnings (Page)</div>
                            <div className="text-2xl font-black text-amber-600 mt-1">{pageSummary.warnings}</div>
                        </div>
                        <AlertTriangle className="w-6 h-6 text-amber-500" />
                    </CardContent>
                </Card>

                <Card
                    onClick={() => { setSelectedSeverity(selectedSeverity === 'FINANCIAL' ? 'ALL' : 'FINANCIAL'); setPage(1); }}
                    className={`cursor-pointer ${selectedSeverity === 'FINANCIAL' ? 'ring-2 ring-emerald-500' : ''}`}
                >
                    <CardContent className="p-4 flex items-center justify-between">
                        <div>
                            <div className="text-xs font-bold uppercase tracking-wider text-emerald-600">Financial (Page)</div>
                            <div className="text-2xl font-black text-emerald-600 mt-1">{pageSummary.financial}</div>
                        </div>
                        <Wallet className="w-6 h-6 text-emerald-500" />
                    </CardContent>
                </Card>
            </div>

            {/* Category Tabs */}
            <div className="flex flex-wrap gap-2">
                {CATEGORY_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const active = category === tab.id;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                                setCategory(tab.id);
                                setSelectedAction('ALL');
                                setPage(1);
                            }}
                            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs sm:text-sm font-bold border transition-all ${
                                active
                                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-800'
                            }`}
                        >
                            <Icon className="w-4 h-4" />
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            {/* Filter Toolbar */}
            <Card>
                <CardContent className="p-4 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
                        <div className="relative lg:col-span-2">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <Input
                                value={searchTerm}
                                onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                                placeholder="Search narrative, bill #, customer, product, or staff..."
                                className="pl-9 pr-8"
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    onClick={() => { setSearchTerm(''); setDebouncedSearch(''); setPage(1); }}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            )}
                        </div>

                        <select
                            value={selectedUserId}
                            onChange={(e) => { setSelectedUserId(e.target.value); setPage(1); }}
                            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            aria-label="Filter by staff"
                        >
                            <option value="ALL">All Staff Operators</option>
                            {(meta.users || []).map((u) => (
                                <option key={u.id} value={u.id}>
                                    {u.name} ({u.role})
                                </option>
                            ))}
                        </select>

                        <select
                            value={selectedAction}
                            onChange={(e) => { setSelectedAction(e.target.value); setPage(1); }}
                            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            aria-label="Filter by event action"
                        >
                            <option value="ALL">All Event Types</option>
                            {filteredActionOptions.map((opt) => (
                                <option key={opt.action} value={opt.action}>
                                    {opt.label} ({opt.count})
                                </option>
                            ))}
                        </select>

                        <select
                            value={selectedSeverity}
                            onChange={(e) => { setSelectedSeverity(e.target.value as SeverityLevel); setPage(1); }}
                            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                            aria-label="Filter by severity"
                        >
                            <option value="ALL">All Severities</option>
                            <option value="CRITICAL">Critical / Security</option>
                            <option value="WARNING">Warnings & Overrides</option>
                            <option value="FINANCIAL">Financial & Cash</option>
                            <option value="INFO">Informational</option>
                        </select>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 mr-1">
                                <Calendar className="w-3.5 h-3.5" /> Date:
                            </span>
                            {([
                                ['ALL', 'All Time'],
                                ['TODAY', 'Today'],
                                ['YESTERDAY', 'Yesterday'],
                                ['7D', '7 Days'],
                                ['30D', '30 Days'],
                                ['CUSTOM', 'Custom'],
                            ] as const).map(([key, label]) => (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => { setDatePreset(key); setPage(1); }}
                                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                                        datePreset === key
                                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                >
                                    {label}
                                </button>
                            ))}
                            {datePreset === 'CUSTOM' && (
                                <div className="flex items-center gap-1.5 ml-2">
                                    <Input
                                        type="date"
                                        value={customStart}
                                        onChange={(e) => { setCustomStart(e.target.value); setPage(1); }}
                                        className="h-7 text-xs w-36"
                                    />
                                    <span className="text-xs text-slate-400">to</span>
                                    <Input
                                        type="date"
                                        value={customEnd}
                                        onChange={(e) => { setCustomEnd(e.target.value); setPage(1); }}
                                        className="h-7 text-xs w-36"
                                    />
                                </div>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center gap-4">
                            <div className="flex items-center gap-2">
                                <Switch
                                    id="hide-logins-switch"
                                    size="sm"
                                    checked={hideLogins}
                                    onCheckedChange={(v) => { setHideLogins(v); setPage(1); }}
                                />
                                <Label htmlFor="hide-logins-switch" className="text-xs font-semibold cursor-pointer">
                                    Hide Routine Logins
                                </Label>
                            </div>
                            <div className="flex items-center gap-2">
                                <Switch
                                    id="hide-sync-switch"
                                    size="sm"
                                    checked={hideSyncNoise}
                                    onCheckedChange={(v) => { setHideSyncNoise(v); setPage(1); }}
                                />
                                <Label htmlFor="hide-sync-switch" className="text-xs font-semibold cursor-pointer">
                                    Hide Sync Noise
                                </Label>
                            </div>
                            {(searchTerm || category !== 'ALL' || selectedAction !== 'ALL' || selectedSeverity !== 'ALL' || selectedUserId !== 'ALL' || datePreset !== 'ALL') && (
                                <Button variant="ghost" size="xs" onClick={resetFilters}>
                                    <Filter className="w-3.5 h-3.5 mr-1" /> Reset
                                </Button>
                            )}
                        </div>
                    </div>
                </CardContent>
            </Card>

            {/* Activity Feed */}
            <Card className="overflow-hidden">
                {loading ? (
                    <div className="p-12 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
                        <RefreshCw className="w-6 h-6 animate-spin text-slate-400" />
                        Loading synced audit logs...
                    </div>
                ) : parsedRows.length === 0 ? (
                    <div className="p-12 text-center space-y-2">
                        <Activity className="w-10 h-10 text-slate-300 mx-auto" />
                        <div className="text-sm font-bold text-slate-700 dark:text-slate-200">No activity logs found</div>
                        <div className="text-xs text-slate-500">Adjust your filters or date range to view earlier entries.</div>
                    </div>
                ) : (
                    <>
                        {/* Desktop Table */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-sm text-left">
                                <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs font-bold uppercase tracking-wider text-slate-500">
                                    <tr>
                                        <th className="py-3 px-4 w-40">Timestamp</th>
                                        <th className="py-3 px-4 w-56">Event</th>
                                        <th className="py-3 px-4 w-44">Operator</th>
                                        <th className="py-3 px-4">Details</th>
                                        <th className="py-3 px-4 w-24 text-right">Inspect</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {parsedRows.map((row) => {
                                        const { Icon, iconBg, badgeVariant } = getActionVisual(row.raw.action, row.category, row.severity);
                                        return (
                                            <tr
                                                key={row.raw.id}
                                                onClick={() => openDetailModal(row)}
                                                className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                                            >
                                                <td className="py-3 px-4 align-top whitespace-nowrap">
                                                    <div className="font-semibold text-slate-900 dark:text-white">
                                                        {format(new Date(row.raw.createdAt), 'dd MMM yyyy')}
                                                    </div>
                                                    <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                                                        <Clock className="w-3 h-3" />
                                                        {format(new Date(row.raw.createdAt), 'hh:mm a')}
                                                    </div>
                                                </td>
                                                <td className="py-3 px-4 align-top">
                                                    <div className="flex items-start gap-2.5">
                                                        <div className={`p-1.5 rounded-xl border shrink-0 mt-0.5 ${iconBg}`}>
                                                            <Icon className="w-4 h-4" />
                                                        </div>
                                                        <div className="min-w-0">
                                                            <div className="font-bold text-slate-900 dark:text-white truncate">
                                                                {formatActionTitle(row.raw.action)}
                                                            </div>
                                                            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                                                <Badge variant={badgeVariant} className="text-[10px] px-1.5 py-0">
                                                                    {row.severity}
                                                                </Badge>
                                                                <span className="text-[10px] uppercase font-bold text-slate-400">
                                                                    {row.category}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="py-3 px-4 align-top">
                                                    <div className="font-semibold text-slate-900 dark:text-white truncate">{row.operatorName}</div>
                                                    <div className="text-[11px] text-slate-500">{row.operatorRole}</div>
                                                </td>
                                                <td className="py-3 px-4 align-top">
                                                    <div className="text-slate-700 dark:text-slate-200 line-clamp-2">
                                                        {row.parsed.narrative}
                                                    </div>
                                                    {(row.parsed.invoiceNo || row.parsed.reason) && (
                                                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                                                            {row.parsed.invoiceNo && (
                                                                <Badge variant="outline" className="text-[11px]">
                                                                    Ref #{row.parsed.invoiceNo}
                                                                </Badge>
                                                            )}
                                                            {row.parsed.reason && (
                                                                <span className="text-xs text-slate-500">
                                                                    Reason: {row.parsed.reason}
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-3 px-4 align-top text-right">
                                                    <Button
                                                        variant="secondary"
                                                        size="xs"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            openDetailModal(row);
                                                        }}
                                                    >
                                                        <Eye className="w-3.5 h-3.5 mr-1" /> View
                                                    </Button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Card Feed */}
                        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                            {parsedRows.map((row) => {
                                const { Icon, iconBg, badgeVariant } = getActionVisual(row.raw.action, row.category, row.severity);
                                return (
                                    <div
                                        key={row.raw.id}
                                        onClick={() => openDetailModal(row)}
                                        className="p-4 space-y-2 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-2.5">
                                                <div className={`p-1.5 rounded-xl border ${iconBg}`}>
                                                    <Icon className="w-4 h-4" />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-900 dark:text-white">
                                                        {formatActionTitle(row.raw.action)}
                                                    </div>
                                                    <div className="text-xs text-slate-500">
                                                        {row.operatorName} • {format(new Date(row.raw.createdAt), 'dd MMM, hh:mm a')}
                                                    </div>
                                                </div>
                                            </div>
                                            <Badge variant={badgeVariant} className="text-[10px]">
                                                {row.severity}
                                            </Badge>
                                        </div>
                                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                                            {row.parsed.narrative}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Pagination Bar */}
                        {totalPages > 1 && (
                            <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
                                <span>
                                    Page {page} of {totalPages} ({totalCount.toLocaleString('en-IN')} events)
                                </span>
                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="outline"
                                        size="xs"
                                        disabled={page <= 1}
                                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                                    >
                                        <ChevronLeft className="w-4 h-4" />
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="xs"
                                        disabled={page >= totalPages}
                                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                    >
                                        <ChevronRight className="w-4 h-4" />
                                    </Button>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </Card>

            {/* Detail Modal */}
            <Dialog open={Boolean(selectedLog)} onOpenChange={(open) => !open && setSelectedLog(null)}>
                <DialogContent className="max-w-2xl">
                    {selectedLog && (() => {
                        const { raw, parsed, category: cat, severity, operatorName, operatorRole } = selectedLog;
                        const { Icon, iconBg, badgeVariant } = getActionVisual(raw.action, cat, severity);
                        const metricsEntries = Object.entries(parsed.structured?.metrics || {}).filter(
                            ([, v]) => v !== undefined && v !== null && v !== ''
                        );
                        const metaEntries = Object.entries(parsed.structured?.metadata || {}).filter(
                            ([, v]) => v !== undefined && v !== null && v !== ''
                        );

                        return (
                            <>
                                <DialogHeader>
                                    <div className="flex items-center gap-3">
                                        <div className={`p-2 rounded-xl border ${iconBg}`}>
                                            <Icon className="w-5 h-5" />
                                        </div>
                                        <div>
                                            <DialogTitle>{formatActionTitle(raw.action)}</DialogTitle>
                                            <div className="flex items-center gap-2 mt-1 flex-wrap text-xs text-slate-500">
                                                <Badge variant={badgeVariant} className="text-[10px]">
                                                    {severity}
                                                </Badge>
                                                <span className="uppercase font-bold">{cat}</span>
                                                <span className="font-mono">{raw.action}</span>
                                            </div>
                                        </div>
                                    </div>
                                </DialogHeader>

                                <div className="space-y-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl">
                                        <span className="inline-flex items-center gap-1.5 font-semibold">
                                            <User className="w-3.5 h-3.5" /> {operatorName} ({operatorRole})
                                        </span>
                                        <span className="inline-flex items-center gap-1.5">
                                            <Clock className="w-3.5 h-3.5" /> {format(new Date(raw.createdAt), 'dd MMM yyyy, hh:mm:ss a')}
                                        </span>
                                    </div>

                                    {/* Executive Summary */}
                                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1.5">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Summary</div>
                                        <p className="text-sm font-medium text-slate-900 dark:text-white leading-relaxed">
                                            {parsed.narrative}
                                        </p>
                                        {(parsed.reason || parsed.structured?.reason) && (
                                            <div className="text-xs text-slate-600 dark:text-slate-300 pt-1">
                                                <strong>Reason:</strong> {parsed.reason || parsed.structured?.reason}
                                            </div>
                                        )}
                                    </div>

                                    {/* Cash Register Details */}
                                    {parsed.cashDetails && (
                                        <div className="p-3.5 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2.5 text-xs">
                                            <div className="font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                                                <Wallet className="w-4 h-4" /> Cash Drawer ({parsed.cashDetails.actionType})
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                                {parsed.cashDetails.previousFloat !== undefined && (
                                                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800">
                                                        <div className="text-slate-500">Previous Float</div>
                                                        <div className="font-bold">₹{fmtIn(parsed.cashDetails.previousFloat)}</div>
                                                    </div>
                                                )}
                                                {parsed.cashDetails.openingFloat !== undefined && (
                                                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800">
                                                        <div className="text-slate-500">Opening Float</div>
                                                        <div className="font-bold">₹{fmtIn(parsed.cashDetails.openingFloat)}</div>
                                                    </div>
                                                )}
                                                {parsed.cashDetails.expectedCash !== undefined && (
                                                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800">
                                                        <div className="text-slate-500">Expected</div>
                                                        <div className="font-bold">₹{fmtIn(parsed.cashDetails.expectedCash)}</div>
                                                    </div>
                                                )}
                                                {parsed.cashDetails.actualCashCounted !== undefined && (
                                                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800">
                                                        <div className="text-slate-500">Counted</div>
                                                        <div className="font-bold">₹{fmtIn(parsed.cashDetails.actualCashCounted)}</div>
                                                    </div>
                                                )}
                                                {parsed.cashDetails.difference !== undefined && (
                                                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-100 dark:border-slate-800">
                                                        <div className="text-slate-500">Variance</div>
                                                        <div className={`font-bold ${parsed.cashDetails.difference < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                                                            {parsed.cashDetails.difference >= 0 ? '+' : '-'}₹{fmtIn(Math.abs(parsed.cashDetails.difference))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                            {parsed.cashDetails.originalEntry && (
                                                <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900">
                                                    Removed: {parsed.cashDetails.originalEntry.type} • {parsed.cashDetails.originalEntry.category} •{' '}
                                                    <strong>₹{fmtIn(parsed.cashDetails.originalEntry.amount)}</strong>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Exchange / Refund / Invoice Changes */}
                                    {parsed.diff?.type === 'EXCHANGE' && (
                                        <div className="p-3.5 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900 space-y-2 text-xs">
                                            <div className="font-bold uppercase text-blue-700 dark:text-blue-400">Exchange Details</div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-blue-100 dark:border-slate-800">
                                                    <div className="font-semibold text-rose-600 mb-1">Returned</div>
                                                    {(parsed.diff.returnedItems || []).map((it, idx) => (
                                                        <div key={idx} className="flex justify-between">
                                                            <span>{it.name} × {it.qty}</span>
                                                            <span>₹{fmtIn(it.total ?? (it.rate || 0) * it.qty)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                                <div className="p-2 bg-white dark:bg-slate-900 rounded-lg border border-blue-100 dark:border-slate-800">
                                                    <div className="font-semibold text-emerald-600 mb-1">Replacement</div>
                                                    {(parsed.diff.replacementItems || []).map((it, idx) => (
                                                        <div key={idx} className="flex justify-between">
                                                            <span>{it.name} × {it.qty}</span>
                                                            <span>₹{fmtIn(it.total ?? (it.rate || 0) * it.qty)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {parsed.diff?.refundedItems && parsed.diff.refundedItems.length > 0 && (
                                        <div className="p-3.5 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900 space-y-1.5 text-xs">
                                            <div className="font-bold uppercase text-rose-700 dark:text-rose-400">Refund Items</div>
                                            {parsed.diff.refundedItems.map((it, idx) => (
                                                <div key={idx} className="flex justify-between">
                                                    <span>{it.name} × {it.qty}</span>
                                                    <span className="font-semibold">₹{fmtIn(it.amount)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {(parsed.structured?.before || parsed.structured?.after) && (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                                            {parsed.structured.before && (
                                                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                                                    <div className="font-bold uppercase text-slate-400 text-[10px]">Before</div>
                                                    {Object.entries(parsed.structured.before).map(([k, v]) => (
                                                        <div key={k} className="flex justify-between gap-2">
                                                            <span className="text-slate-500">{formatMetricLabel(k)}</span>
                                                            <span className="font-semibold">{formatMetricValue(k, v)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                            {parsed.structured.after && (
                                                <div className="p-3 rounded-xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 space-y-1">
                                                    <div className="font-bold uppercase text-emerald-600 text-[10px]">After</div>
                                                    {Object.entries(parsed.structured.after).map(([k, v]) => (
                                                        <div key={k} className="flex justify-between gap-2">
                                                            <span className="text-slate-500">{formatMetricLabel(k)}</span>
                                                            <span className="font-semibold">{formatMetricValue(k, v)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {(parsed.structured?.entity || metricsEntries.length > 0 || metaEntries.length > 0) && (
                                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                                            <div className="font-bold uppercase text-slate-500 flex items-center gap-1.5">
                                                <CheckCircle2 className="w-4 h-4" /> Event Attributes
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                                {parsed.structured?.entity?.label && (
                                                    <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                                                        <div className="text-slate-500">{parsed.structured.entity.kind || 'Target'}</div>
                                                        <div className="font-semibold truncate">{parsed.structured.entity.label}</div>
                                                    </div>
                                                )}
                                                {metricsEntries.map(([k, v]) => (
                                                    <div key={k} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                                                        <div className="text-slate-500">{formatMetricLabel(k)}</div>
                                                        <div className="font-semibold break-all">{formatMetricValue(k, v)}</div>
                                                    </div>
                                                ))}
                                                {metaEntries.map(([k, v]) => (
                                                    <div key={`m-${k}`} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800">
                                                        <div className="text-slate-500">{formatMetricLabel(k)}</div>
                                                        <div className="font-semibold break-all">{formatMetricValue(k, v)}</div>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    <div>
                                        <button
                                            type="button"
                                            onClick={() => setShowRawJson((p) => !p)}
                                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                                        >
                                            <Code className="w-3.5 h-3.5" />
                                            {showRawJson ? 'Hide Raw JSON' : 'Show Raw JSON'}
                                        </button>
                                        {showRawJson && (
                                            <pre className="mt-2 p-3 rounded-xl bg-slate-900 text-slate-100 text-xs overflow-x-auto max-h-56 font-mono">
                                                {parsed.rawJson ? JSON.stringify(parsed.rawJson, null, 2) : raw.details || '(empty)'}
                                            </pre>
                                        )}
                                    </div>
                                </div>

                                <DialogFooter>
                                    <Button variant="secondary" size="sm" onClick={() => setSelectedLog(null)}>
                                        Close
                                    </Button>
                                </DialogFooter>
                            </>
                        );
                    })()}
                </DialogContent>
            </Dialog>
        </div>
    );
}
