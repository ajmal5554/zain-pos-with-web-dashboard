import React, { useEffect, useMemo, useState } from 'react';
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
import { format, startOfDay, endOfDay, subDays } from 'date-fns';
import { auditService } from '../services/audit.service';
import { usePersistedState, useRestoreScroll } from '../lib/pageState';
import {
    CATEGORY_MAP,
    fmtIn,
    formatActionTitle,
    getActionCategory,
    getActionSeverity,
    isRoutineLoginAction,
    isSyncNoiseAction,
    parseAuditLog,
    type AuditCategory,
    type AuditLogRecord,
    type CategoryFilter,
    type ParsedLogInfo,
    type SeverityLevel,
} from '../lib/auditContract';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { showToast } from '../components/ui/Toast';

type DatePreset = 'ALL' | 'TODAY' | 'YESTERDAY' | '7D' | '30D' | 'CUSTOM';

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

const SEVERITY_STYLES: Record<Exclude<SeverityLevel, 'ALL'>, { pill: string; border: string; iconBg: string }> = {
    CRITICAL: {
        pill: 'bg-rose-100 text-rose-800 border-rose-200',
        border: 'border-l-4 border-l-rose-500',
        iconBg: 'bg-rose-50 text-rose-600 border-rose-200',
    },
    WARNING: {
        pill: 'bg-amber-100 text-amber-800 border-amber-200',
        border: 'border-l-4 border-l-amber-500',
        iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
    },
    FINANCIAL: {
        pill: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        border: 'border-l-4 border-l-emerald-500',
        iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    },
    INFO: {
        pill: 'bg-slate-100 text-slate-700 border-slate-200',
        border: 'border-l-4 border-l-slate-300',
        iconBg: 'bg-slate-50 text-slate-600 border-slate-200',
    },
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
        style: SEVERITY_STYLES[severity],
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
            lower.includes('total') && !lower.includes('requestedtotal') && !lower.includes('count') && !lower.includes('line') ||
            lower.includes('float') ||
            lower.includes('cash') ||
            lower.includes('difference') ||
            lower.includes('discount') && !lower.includes('percent') ||
            lower.includes('due') ||
            lower.includes('paid') ||
            lower.includes('credit') && !lower.includes('code') ||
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

interface EnrichedLog {
    raw: AuditLogRecord;
    category: AuditCategory;
    severity: Exclude<SeverityLevel, 'ALL'>;
    parsed: ParsedLogInfo;
    operatorName: string;
    operatorRole: string;
    createdMs: number;
}

export const ActivityPage: React.FC = () => {
    const [logs, setLogs] = useState<AuditLogRecord[]>([]);
    const [loading, setLoading] = useState(true);
    useRestoreScroll(!loading, 'activity');
    const [refreshing, setRefreshing] = useState(false);

    const [searchTerm, setSearchTerm] = usePersistedState<string>('activity', 'searchTerm', '');
    const [category, setCategory] = usePersistedState<CategoryFilter>('activity', 'category', 'ALL');
    const [selectedAction, setSelectedAction] = usePersistedState<string>('activity', 'action', 'ALL');
    const [selectedSeverity, setSelectedSeverity] = usePersistedState<SeverityLevel>('activity', 'severity', 'ALL');
    const [selectedUserId, setSelectedUserId] = usePersistedState<string>('activity', 'userId', 'ALL');
    const [datePreset, setDatePreset] = usePersistedState<DatePreset>('activity', 'datePreset', 'ALL');
    const [customStartDate, setCustomStartDate] = usePersistedState<string>('activity', 'customStartDate', '');
    const [customEndDate, setCustomEndDate] = usePersistedState<string>('activity', 'customEndDate', '');
    const [hideLogins, setHideLogins] = usePersistedState<boolean>('activity', 'hideLogins', true);
    const [hideSyncNoise, setHideSyncNoise] = usePersistedState<boolean>('activity', 'hideSyncNoise', true);
    const [currentPage, setCurrentPage] = usePersistedState<number>('activity', 'currentPage', 1);

    const [selectedLog, setSelectedLog] = useState<EnrichedLog | null>(null);
    const [showRawJson, setShowRawJson] = useState(false);

    const fetchLogs = async (isManualRefresh = false) => {
        if (isManualRefresh) setRefreshing(true);
        else setLoading(true);
        try {
            const data = await auditService.getLogs(1000);
            setLogs(Array.isArray(data) ? data : []);
        } catch (err) {
            console.error('Failed to load audit logs:', err);
            showToast('Failed to load activity log', 'error');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    useEffect(() => {
        void fetchLogs();
    }, []);

    const enrichedLogs = useMemo<EnrichedLog[]>(() => {
        return logs.map((raw) => {
            const cat = getActionCategory(raw.action, raw.details);
            const sev = getActionSeverity(raw.action);
            const parsed = parseAuditLog(raw);
            return {
                raw,
                category: cat,
                severity: sev,
                parsed,
                operatorName: raw.user?.name || raw.user?.username || 'System',
                operatorRole: raw.user?.role || 'SYSTEM',
                createdMs: new Date(raw.createdAt).getTime(),
            };
        });
    }, [logs]);

    const staffOptions = useMemo(() => {
        const map = new Map<string, { id: string; name: string; role: string }>();
        for (const item of enrichedLogs) {
            if (item.raw.userId) {
                if (!map.has(item.raw.userId)) {
                    map.set(item.raw.userId, {
                        id: item.raw.userId,
                        name: item.operatorName,
                        role: item.operatorRole,
                    });
                }
            }
        }
        return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    }, [enrichedLogs]);

    const dateBounds = useMemo(() => {
        const now = new Date();
        if (datePreset === 'TODAY') {
            return { start: startOfDay(now).getTime(), end: endOfDay(now).getTime() };
        }
        if (datePreset === 'YESTERDAY') {
            const y = subDays(now, 1);
            return { start: startOfDay(y).getTime(), end: endOfDay(y).getTime() };
        }
        if (datePreset === '7D') {
            return { start: startOfDay(subDays(now, 6)).getTime(), end: endOfDay(now).getTime() };
        }
        if (datePreset === '30D') {
            return { start: startOfDay(subDays(now, 29)).getTime(), end: endOfDay(now).getTime() };
        }
        if (datePreset === 'CUSTOM') {
            const start = customStartDate ? new Date(`${customStartDate}T00:00:00`).getTime() : null;
            const end = customEndDate ? new Date(`${customEndDate}T23:59:59.999`).getTime() : null;
            return { start: start && !isNaN(start) ? start : null, end: end && !isNaN(end) ? end : null };
        }
        return { start: null, end: null };
    }, [datePreset, customStartDate, customEndDate]);

    // Logs matching noise toggles & date/search/staff/severity (used for category & action counts)
    const baseFilteredLogs = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return enrichedLogs.filter((item) => {
            if (hideLogins && isRoutineLoginAction(item.raw.action)) return false;
            if (hideSyncNoise && isSyncNoiseAction(item.raw.action)) return false;
            if (selectedUserId !== 'ALL') {
                if (selectedUserId === '__SYSTEM__' ? Boolean(item.raw.userId) : item.raw.userId !== selectedUserId) {
                    return false;
                }
            }
            if (selectedSeverity !== 'ALL' && item.severity !== selectedSeverity) return false;
            if (dateBounds.start !== null && item.createdMs < dateBounds.start) return false;
            if (dateBounds.end !== null && item.createdMs > dateBounds.end) return false;
            if (q) {
                const hay = [
                    item.raw.action,
                    formatActionTitle(item.raw.action),
                    item.parsed.narrative,
                    item.parsed.invoiceNo || '',
                    item.parsed.reason || '',
                    item.parsed.targetUser || '',
                    item.operatorName,
                    item.raw.details || '',
                ]
                    .join(' ')
                    .toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [enrichedLogs, hideLogins, hideSyncNoise, selectedUserId, selectedSeverity, dateBounds, searchTerm]);

    const categoryCounts = useMemo(() => {
        const counts: Record<CategoryFilter, number> = {
            ALL: baseFilteredLogs.length,
            sales: 0,
            inventory: 0,
            financial: 0,
            messaging: 0,
            auth: 0,
            system: 0,
        };
        for (const item of baseFilteredLogs) {
            counts[item.category] = (counts[item.category] || 0) + 1;
        }
        return counts;
    }, [baseFilteredLogs]);

    const actionOptions = useMemo(() => {
        const map = new Map<string, number>();
        for (const item of baseFilteredLogs) {
            if (category !== 'ALL' && item.category !== category) continue;
            const act = String(item.raw.action || '').toUpperCase();
            map.set(act, (map.get(act) || 0) + 1);
        }
        return Array.from(map.entries())
            .map(([action, count]) => ({ action, label: formatActionTitle(action), count }))
            .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    }, [baseFilteredLogs, category]);

    const filteredLogs = useMemo(() => {
        return baseFilteredLogs.filter((item) => {
            if (category !== 'ALL' && item.category !== category) return false;
            if (selectedAction !== 'ALL' && String(item.raw.action || '').toUpperCase() !== selectedAction) return false;
            return true;
        });
    }, [baseFilteredLogs, category, selectedAction]);

    const summaryStats = useMemo(() => {
        let critical = 0;
        let warnings = 0;
        let financial = 0;
        for (const item of filteredLogs) {
            if (item.severity === 'CRITICAL') critical++;
            else if (item.severity === 'WARNING') warnings++;
            else if (item.severity === 'FINANCIAL') financial++;
        }
        return { total: filteredLogs.length, critical, warnings, financial };
    }, [filteredLogs]);

    const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
    const safePage = Math.min(currentPage, totalPages);
    const paginatedLogs = useMemo(() => {
        const start = (safePage - 1) * PAGE_SIZE;
        return filteredLogs.slice(start, start + PAGE_SIZE);
    }, [filteredLogs, safePage]);

    useEffect(() => {
        if (currentPage > totalPages) setCurrentPage(1);
    }, [currentPage, totalPages, setCurrentPage]);

    const resetFilters = () => {
        setSearchTerm('');
        setCategory('ALL');
        setSelectedAction('ALL');
        setSelectedSeverity('ALL');
        setSelectedUserId('ALL');
        setDatePreset('ALL');
        setCustomStartDate('');
        setCustomEndDate('');
        setCurrentPage(1);
    };

    const handleExportCSV = () => {
        if (filteredLogs.length === 0) {
            showToast('No activity entries match current filters', 'warning');
            return;
        }
        const headers = ['Timestamp', 'Category', 'Severity', 'Action', 'Title', 'Operator', 'Role', 'Bill/Ref', 'Summary'];
        const rows = filteredLogs.map((item) => [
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
        link.download = `Zain_Activity_Log_${format(new Date(), 'yyyy-MM-dd_HHmm')}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        void window.electronAPI?.audit?.logExport?.({
            source: 'Activity Log',
            recordCount: filteredLogs.length,
            format: 'CSV',
        }).catch(() => {});
        showToast(`Exported ${filteredLogs.length} activity log entries`, 'success');
    };

    const openDetailModal = (item: EnrichedLog) => {
        setShowRawJson(false);
        setSelectedLog(item);
    };

    return (
        <div className="p-6 max-w-[1440px] mx-auto space-y-5">
            {/* Header */}
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2.5">
                        <span className="p-2 rounded-xl bg-slate-900 text-white">
                            <Activity className="w-5 h-5" />
                        </span>
                        Activity Log & Audit Trail
                    </h1>
                    <p className="text-sm text-gray-500 mt-1">
                        Immutable operational trail of billing edits, discounts, register movements, inventory, labels, messaging, and security events.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void fetchLogs(true)}
                        disabled={refreshing}
                        className="flex items-center gap-1.5"
                    >
                        <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </Button>
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={handleExportCSV}
                        className="flex items-center gap-1.5"
                    >
                        <Download className="w-4 h-4" />
                        Export CSV ({filteredLogs.length})
                    </Button>
                </div>
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <button
                    type="button"
                    onClick={() => { setSelectedSeverity('ALL'); setCurrentPage(1); }}
                    className={`text-left p-4 rounded-xl border transition-all bg-white hover:shadow-sm ${
                        selectedSeverity === 'ALL' ? 'border-slate-900 ring-1 ring-slate-900' : 'border-gray-200'
                    }`}
                >
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <span>Matching Events</span>
                        <Activity className="w-4 h-4 text-slate-500" />
                    </div>
                    <div className="text-2xl font-bold text-gray-900 mt-1">{summaryStats.total.toLocaleString('en-IN')}</div>
                    <div className="text-xs text-gray-400 mt-0.5">Loaded up to latest 1,000 events</div>
                </button>

                <button
                    type="button"
                    onClick={() => { setSelectedSeverity(selectedSeverity === 'CRITICAL' ? 'ALL' : 'CRITICAL'); setCurrentPage(1); }}
                    className={`text-left p-4 rounded-xl border transition-all bg-white hover:shadow-sm ${
                        selectedSeverity === 'CRITICAL' ? 'border-rose-600 ring-1 ring-rose-600' : 'border-gray-200'
                    }`}
                >
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-rose-600">
                        <span>Critical & Security</span>
                        <ShieldAlert className="w-4 h-4 text-rose-500" />
                    </div>
                    <div className="text-2xl font-bold text-rose-700 mt-1">{summaryStats.critical.toLocaleString('en-IN')}</div>
                    <div className="text-xs text-gray-400 mt-0.5">Voids, refunds, deletes, failed logins</div>
                </button>

                <button
                    type="button"
                    onClick={() => { setSelectedSeverity(selectedSeverity === 'WARNING' ? 'ALL' : 'WARNING'); setCurrentPage(1); }}
                    className={`text-left p-4 rounded-xl border transition-all bg-white hover:shadow-sm ${
                        selectedSeverity === 'WARNING' ? 'border-amber-600 ring-1 ring-amber-600' : 'border-gray-200'
                    }`}
                >
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-amber-700">
                        <span>Overrides & Warnings</span>
                        <AlertTriangle className="w-4 h-4 text-amber-500" />
                    </div>
                    <div className="text-2xl font-bold text-amber-700 mt-1">{summaryStats.warnings.toLocaleString('en-IN')}</div>
                    <div className="text-xs text-gray-400 mt-0.5">Discounts, rate overrides, reopens</div>
                </button>

                <button
                    type="button"
                    onClick={() => { setSelectedSeverity(selectedSeverity === 'FINANCIAL' ? 'ALL' : 'FINANCIAL'); setCurrentPage(1); }}
                    className={`text-left p-4 rounded-xl border transition-all bg-white hover:shadow-sm ${
                        selectedSeverity === 'FINANCIAL' ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-gray-200'
                    }`}
                >
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-emerald-700">
                        <span>Cash & Payables</span>
                        <Wallet className="w-4 h-4 text-emerald-500" />
                    </div>
                    <div className="text-2xl font-bold text-emerald-700 mt-1">{summaryStats.financial.toLocaleString('en-IN')}</div>
                    <div className="text-xs text-gray-400 mt-0.5">Register, expenses, exchanges, suppliers</div>
                </button>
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
                                setCurrentPage(1);
                            }}
                            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm font-medium border transition-colors ${
                                active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                            }`}
                        >
                            <Icon className="w-4 h-4" />
                            <span>{tab.label}</span>
                            <span
                                className={`text-xs px-1.5 py-0.5 rounded-full font-semibold ${
                                    active ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-600'
                                }`}
                            >
                                {categoryCounts[tab.id] || 0}
                            </span>
                        </button>
                    );
                })}
            </div>

            {/* Filter Toolbar */}
            <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
                    {/* Search */}
                    <div className="relative lg:col-span-2">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                            placeholder="Search summary, bill #, customer, product, or staff..."
                            className="w-full pl-9 pr-8 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={() => { setSearchTerm(''); setCurrentPage(1); }}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        )}
                    </div>

                    {/* Staff */}
                    <div className="relative">
                        <select
                            value={selectedUserId}
                            onChange={(e) => { setSelectedUserId(e.target.value); setCurrentPage(1); }}
                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                            aria-label="Filter by staff"
                        >
                            <option value="ALL">All Staff Operators</option>
                            <option value="__SYSTEM__">System / Automated</option>
                            {staffOptions.map((u) => (
                                <option key={u.id} value={u.id}>
                                    {u.name} ({u.role})
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Action */}
                    <div>
                        <select
                            value={selectedAction}
                            onChange={(e) => { setSelectedAction(e.target.value); setCurrentPage(1); }}
                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                            aria-label="Filter by action"
                        >
                            <option value="ALL">All Event Types</option>
                            {actionOptions.map((opt) => (
                                <option key={opt.action} value={opt.action}>
                                    {opt.label} ({opt.count})
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Severity */}
                    <div>
                        <select
                            value={selectedSeverity}
                            onChange={(e) => { setSelectedSeverity(e.target.value as SeverityLevel); setCurrentPage(1); }}
                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                            aria-label="Filter by severity"
                        >
                            <option value="ALL">All Severities</option>
                            <option value="CRITICAL">Critical / Security</option>
                            <option value="WARNING">Warnings & Overrides</option>
                            <option value="FINANCIAL">Financial & Cash</option>
                            <option value="INFO">Informational</option>
                        </select>
                    </div>
                </div>

                {/* Second Row: Dates + Noise Toggles */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-gray-100">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 mr-1">
                            <Calendar className="w-3.5 h-3.5" /> Date:
                        </span>
                        {([
                            ['ALL', 'All Time'],
                            ['TODAY', 'Today'],
                            ['YESTERDAY', 'Yesterday'],
                            ['7D', 'Last 7 Days'],
                            ['30D', 'Last 30 Days'],
                            ['CUSTOM', 'Custom'],
                        ] as const).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                onClick={() => { setDatePreset(key); setCurrentPage(1); }}
                                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                    datePreset === key
                                        ? 'bg-slate-900 text-white'
                                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                        {datePreset === 'CUSTOM' && (
                            <div className="flex items-center gap-1.5 ml-2">
                                <input
                                    type="date"
                                    value={customStartDate}
                                    onChange={(e) => { setCustomStartDate(e.target.value); setCurrentPage(1); }}
                                    className="px-2 py-1 text-xs border border-gray-300 rounded-md"
                                />
                                <span className="text-xs text-gray-400">to</span>
                                <input
                                    type="date"
                                    value={customEndDate}
                                    onChange={(e) => { setCustomEndDate(e.target.value); setCurrentPage(1); }}
                                    className="px-2 py-1 text-xs border border-gray-300 rounded-md"
                                />
                            </div>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none text-gray-700 font-medium">
                            <input
                                type="checkbox"
                                checked={hideLogins}
                                onChange={(e) => { setHideLogins(e.target.checked); setCurrentPage(1); }}
                                className="rounded border-gray-300 text-slate-900 focus:ring-slate-900"
                            />
                            Hide Routine Logins
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none text-gray-700 font-medium">
                            <input
                                type="checkbox"
                                checked={hideSyncNoise}
                                onChange={(e) => { setHideSyncNoise(e.target.checked); setCurrentPage(1); }}
                                className="rounded border-gray-300 text-slate-900 focus:ring-slate-900"
                            />
                            Hide Sync Noise
                        </label>
                        {(searchTerm || category !== 'ALL' || selectedAction !== 'ALL' || selectedSeverity !== 'ALL' || selectedUserId !== 'ALL' || datePreset !== 'ALL') && (
                            <button
                                type="button"
                                onClick={resetFilters}
                                className="text-xs font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
                            >
                                <Filter className="w-3.5 h-3.5" /> Reset Filters
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Events Table */}
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm">
                {loading ? (
                    <div className="p-12 text-center text-sm text-gray-500 flex flex-col items-center gap-2">
                        <RefreshCw className="w-6 h-6 animate-spin text-slate-400" />
                        Loading audit trail...
                    </div>
                ) : paginatedLogs.length === 0 ? (
                    <div className="p-12 text-center space-y-2">
                        <Activity className="w-10 h-10 text-gray-300 mx-auto" />
                        <div className="text-sm font-medium text-gray-700">No matching activity events</div>
                        <div className="text-xs text-gray-400">
                            Try expanding your date range, resetting filters, or unchecking Hide Routine Logins / Sync Noise.
                        </div>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-gray-50 border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-500">
                                <tr>
                                    <th className="py-3 px-4 w-40">When</th>
                                    <th className="py-3 px-4 w-56">Event</th>
                                    <th className="py-3 px-4 w-44">Operator</th>
                                    <th className="py-3 px-4">Details</th>
                                    <th className="py-3 px-4 w-28 text-right">Inspect</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {paginatedLogs.map((item) => {
                                    const { Icon, style } = getActionVisual(item.raw.action, item.category, item.severity);
                                    const title = formatActionTitle(item.raw.action);
                                    return (
                                        <tr
                                            key={item.raw.id}
                                            onClick={() => openDetailModal(item)}
                                            className={`hover:bg-slate-50/80 cursor-pointer transition-colors ${style.border}`}
                                        >
                                            <td className="py-3 px-4 align-top whitespace-nowrap">
                                                <div className="font-medium text-gray-900">
                                                    {format(new Date(item.raw.createdAt), 'dd MMM yyyy')}
                                                </div>
                                                <div className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                                                    <Clock className="w-3 h-3" />
                                                    {format(new Date(item.raw.createdAt), 'hh:mm a')}
                                                </div>
                                            </td>
                                            <td className="py-3 px-4 align-top">
                                                <div className="flex items-start gap-2.5">
                                                    <div className={`p-1.5 rounded-lg border shrink-0 mt-0.5 ${style.iconBg}`}>
                                                        <Icon className="w-4 h-4" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="font-semibold text-gray-900 truncate">{title}</div>
                                                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                                            <span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold border ${style.pill}`}>
                                                                {item.severity}
                                                            </span>
                                                            <span className="text-[11px] text-gray-400 uppercase font-medium">
                                                                {item.category}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-3 px-4 align-top">
                                                <div className="flex items-center gap-2">
                                                    <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-700 text-xs font-bold flex items-center justify-center shrink-0">
                                                        {item.operatorName.charAt(0).toUpperCase()}
                                                    </span>
                                                    <div className="min-w-0">
                                                        <div className="font-medium text-gray-900 truncate">{item.operatorName}</div>
                                                        <div className="text-[11px] text-gray-500">{item.operatorRole}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-3 px-4 align-top">
                                                <div className="text-gray-800 leading-snug line-clamp-2">
                                                    {item.parsed.narrative}
                                                </div>
                                                {(item.parsed.invoiceNo || item.parsed.reason) && (
                                                    <div className="flex flex-wrap gap-2 mt-1.5">
                                                        {item.parsed.invoiceNo && (
                                                            <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-100">
                                                                Ref #{item.parsed.invoiceNo}
                                                            </span>
                                                        )}
                                                        {item.parsed.reason && (
                                                            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                                                                Reason: {item.parsed.reason}
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="py-3 px-4 align-top text-right">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        openDetailModal(item);
                                                    }}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200"
                                                >
                                                    <Eye className="w-3.5 h-3.5" /> View
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {/* Pagination */}
                {filteredLogs.length > PAGE_SIZE && (
                    <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200 bg-gray-50 text-xs text-gray-600">
                        <div>
                            Showing {((safePage - 1) * PAGE_SIZE + 1).toLocaleString('en-IN')}–
                            {Math.min(safePage * PAGE_SIZE, filteredLogs.length).toLocaleString('en-IN')} of{' '}
                            {filteredLogs.length.toLocaleString('en-IN')} events
                        </div>
                        <div className="flex items-center gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={safePage <= 1}
                                onClick={() => setCurrentPage(Math.max(1, safePage - 1))}
                            >
                                <ChevronLeft className="w-4 h-4" />
                            </Button>
                            <span className="font-medium">
                                Page {safePage} of {totalPages}
                            </span>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={safePage >= totalPages}
                                onClick={() => setCurrentPage(Math.min(totalPages, safePage + 1))}
                            >
                                <ChevronRight className="w-4 h-4" />
                            </Button>
                        </div>
                    </div>
                )}
            </div>

            {/* Detail Inspection Modal */}
            <Modal
                isOpen={Boolean(selectedLog)}
                onClose={() => setSelectedLog(null)}
                title={selectedLog ? formatActionTitle(selectedLog.raw.action) : 'Event Details'}
                size="xl"
            >
                {selectedLog && (() => {
                    const { parsed, raw, severity, category: cat, operatorName, operatorRole } = selectedLog;
                    const { Icon, style } = getActionVisual(raw.action, cat, severity);
                    const metricsEntries = Object.entries(parsed.structured?.metrics || {}).filter(
                        ([, v]) => v !== undefined && v !== null && v !== ''
                    );
                    const metaEntries = Object.entries(parsed.structured?.metadata || {}).filter(
                        ([, v]) => v !== undefined && v !== null && v !== ''
                    );

                    return (
                        <div className="space-y-4">
                            {/* Top Badge Strip */}
                            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                                <div className="flex items-center gap-3">
                                    <div className={`p-2 rounded-xl border ${style.iconBg}`}>
                                        <Icon className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className={`text-xs px-2 py-0.5 rounded-full font-bold border ${style.pill}`}>
                                                {severity}
                                            </span>
                                            <span className="text-xs px-2 py-0.5 rounded-full bg-white border border-gray-200 text-gray-700 uppercase font-semibold">
                                                {cat}
                                            </span>
                                            <span className="text-xs font-mono text-gray-400">{raw.action}</span>
                                        </div>
                                        <div className="text-xs text-gray-600 mt-1 flex items-center gap-3 flex-wrap">
                                            <span className="inline-flex items-center gap-1 font-medium">
                                                <User className="w-3.5 h-3.5" /> {operatorName} ({operatorRole})
                                            </span>
                                            <span className="inline-flex items-center gap-1">
                                                <Clock className="w-3.5 h-3.5" /> {format(new Date(raw.createdAt), 'dd MMM yyyy, hh:mm:ss a')}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                                <div className="text-[11px] font-mono text-gray-400">ID: {raw.id.slice(0, 12)}</div>
                            </div>

                            {/* Narrative Box */}
                            <div className="p-4 rounded-xl bg-white border border-gray-200 space-y-2">
                                <div className="text-xs font-semibold uppercase tracking-wider text-gray-400">Summary</div>
                                <p className="text-sm text-gray-900 font-medium leading-relaxed">{parsed.narrative}</p>
                                {(parsed.reason || parsed.structured?.reason) && (
                                    <div className="pt-2 border-t border-gray-100 text-xs text-gray-700">
                                        <span className="font-semibold text-gray-500">Reason: </span>
                                        {parsed.reason || parsed.structured?.reason}
                                    </div>
                                )}
                                {parsed.structured?.source && (
                                    <div className="text-xs text-gray-600">
                                        <span className="font-semibold text-gray-500">Source: </span>
                                        {parsed.structured.source}
                                    </div>
                                )}
                            </div>

                            {/* Cash Register Card */}
                            {parsed.cashDetails && (
                                <div className="p-4 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                                            <Wallet className="w-4 h-4" /> Cash Drawer & Reconciliation Details
                                        </span>
                                        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                            {parsed.cashDetails.actionType}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                        {parsed.cashDetails.previousFloat !== undefined && (
                                            <div className="p-2.5 bg-white rounded-lg border border-emerald-100">
                                                <div className="text-gray-500">Previous Float</div>
                                                <div className="font-bold text-gray-900 mt-0.5">₹{fmtIn(parsed.cashDetails.previousFloat)}</div>
                                            </div>
                                        )}
                                        {parsed.cashDetails.openingFloat !== undefined && (
                                            <div className="p-2.5 bg-white rounded-lg border border-emerald-100">
                                                <div className="text-gray-500">Opening Float</div>
                                                <div className="font-bold text-gray-900 mt-0.5">₹{fmtIn(parsed.cashDetails.openingFloat)}</div>
                                            </div>
                                        )}
                                        {parsed.cashDetails.expectedCash !== undefined && (
                                            <div className="p-2.5 bg-white rounded-lg border border-emerald-100">
                                                <div className="text-gray-500">Expected Cash</div>
                                                <div className="font-bold text-gray-900 mt-0.5">₹{fmtIn(parsed.cashDetails.expectedCash)}</div>
                                            </div>
                                        )}
                                        {parsed.cashDetails.actualCashCounted !== undefined && (
                                            <div className="p-2.5 bg-white rounded-lg border border-emerald-100">
                                                <div className="text-gray-500">Counted Cash</div>
                                                <div className="font-bold text-gray-900 mt-0.5">₹{fmtIn(parsed.cashDetails.actualCashCounted)}</div>
                                            </div>
                                        )}
                                        {parsed.cashDetails.difference !== undefined && (
                                            <div className="p-2.5 bg-white rounded-lg border border-emerald-100">
                                                <div className="text-gray-500">Variance</div>
                                                <div
                                                    className={`font-bold mt-0.5 ${
                                                        parsed.cashDetails.difference === 0
                                                            ? 'text-emerald-700'
                                                            : parsed.cashDetails.difference > 0
                                                            ? 'text-blue-700'
                                                            : 'text-rose-700'
                                                    }`}
                                                >
                                                    {parsed.cashDetails.difference >= 0 ? '+' : '-'}₹{fmtIn(Math.abs(parsed.cashDetails.difference))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    {parsed.cashDetails.originalEntry && (
                                        <div className="p-3 rounded-lg bg-white border border-rose-200 text-xs space-y-1">
                                            <div className="font-semibold text-rose-700">Removed Drawer Entry</div>
                                            <div className="text-gray-700">
                                                {parsed.cashDetails.originalEntry.type} • {parsed.cashDetails.originalEntry.category || 'Entry'} •{' '}
                                                <span className="font-bold">₹{fmtIn(parsed.cashDetails.originalEntry.amount)}</span>
                                                {parsed.cashDetails.originalEntry.note ? ` — "${parsed.cashDetails.originalEntry.note}"` : ''}
                                            </div>
                                        </div>
                                    )}
                                    {parsed.cashDetails.notes && (
                                        <div className="text-xs text-gray-700 bg-white/80 p-2.5 rounded-lg border border-emerald-100">
                                            <span className="font-semibold">Notes: </span>
                                            {parsed.cashDetails.notes}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Exchange Breakdown Card */}
                            {parsed.diff?.type === 'EXCHANGE' && (
                                <div className="p-4 rounded-xl bg-blue-50/40 border border-blue-200 space-y-3">
                                    <div className="text-xs font-bold uppercase tracking-wider text-blue-800 flex items-center gap-1.5">
                                        <ArrowRightLeft className="w-4 h-4" /> Exchange Breakdown
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                        <div className="p-3 rounded-lg bg-white border border-blue-100 space-y-1.5">
                                            <div className="font-semibold text-rose-700">
                                                Returned Items (Bill #{parsed.diff.originalBillNo || 'N/A'})
                                            </div>
                                            {(parsed.diff.returnedItems || []).map((it, idx) => (
                                                <div key={idx} className="flex justify-between text-gray-700">
                                                    <span>
                                                        {it.name} {it.variant ? `(${it.variant})` : ''} × {it.qty}
                                                    </span>
                                                    <span className="font-medium">₹{fmtIn(it.total ?? (it.rate || 0) * it.qty)}</span>
                                                </div>
                                            ))}
                                        </div>
                                        <div className="p-3 rounded-lg bg-white border border-blue-100 space-y-1.5">
                                            <div className="font-semibold text-emerald-700">
                                                Replacement Items {parsed.diff.replacementBillNo ? `(Bill #${parsed.diff.replacementBillNo})` : ''}
                                            </div>
                                            {(parsed.diff.replacementItems || []).map((it, idx) => (
                                                <div key={idx} className="flex justify-between text-gray-700">
                                                    <span>
                                                        {it.name} {it.variant ? `(${it.variant})` : ''} × {it.qty}
                                                    </span>
                                                    <span className="font-medium">₹{fmtIn(it.total ?? (it.rate || 0) * it.qty)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* Refund Breakdown Card */}
                            {parsed.diff?.refundedItems && parsed.diff.refundedItems.length > 0 && (
                                <div className="p-4 rounded-xl bg-rose-50/40 border border-rose-200 space-y-3">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="font-bold uppercase tracking-wider text-rose-800 flex items-center gap-1.5">
                                            <RotateCcw className="w-4 h-4" /> Refund Items & Tender
                                        </span>
                                        {parsed.diff.refundAmount !== undefined && (
                                            <span className="font-bold text-rose-800">₹{fmtIn(parsed.diff.refundAmount)}</span>
                                        )}
                                    </div>
                                    <div className="bg-white rounded-lg border border-rose-100 p-3 space-y-1 text-xs">
                                        {parsed.diff.refundedItems.map((it, idx) => (
                                            <div key={idx} className="flex justify-between text-gray-700">
                                                <span>
                                                    {it.name} {it.variant ? `(${it.variant})` : ''} × {it.qty}
                                                </span>
                                                <span className="font-medium">₹{fmtIn(it.amount)}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Sale Modification / Payment Diff */}
                            {(parsed.diff?.itemChanges?.length || parsed.diff?.totals || parsed.diff?.payment) && (
                                <div className="p-4 rounded-xl bg-amber-50/40 border border-amber-200 space-y-3 text-xs">
                                    <div className="font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                                        <Edit3 className="w-4 h-4" /> Invoice Changes
                                    </div>
                                    {parsed.diff.totals && (
                                        <div className="grid grid-cols-2 gap-3">
                                            <div className="p-3 bg-white rounded-lg border border-amber-100">
                                                <div className="text-gray-500 font-semibold mb-1">Before</div>
                                                <div>Grand Total: <span className="font-bold">₹{fmtIn(parsed.diff.totals.before?.grandTotal)}</span></div>
                                                {parsed.diff.totals.before?.paymentMethod && (
                                                    <div>Mode: {parsed.diff.totals.before.paymentMethod}</div>
                                                )}
                                            </div>
                                            <div className="p-3 bg-white rounded-lg border border-amber-100">
                                                <div className="text-gray-500 font-semibold mb-1">After</div>
                                                <div>Grand Total: <span className="font-bold">₹{fmtIn(parsed.diff.totals.after?.grandTotal)}</span></div>
                                                {parsed.diff.totals.after?.paymentMethod && (
                                                    <div>Mode: {parsed.diff.totals.after.paymentMethod}</div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                    {parsed.diff.payment && (
                                        <div className="p-3 bg-white rounded-lg border border-amber-100 flex items-center justify-between">
                                            <span>Payment Mode: <strong>{parsed.diff.payment.before.method}</strong></span>
                                            <span>→</span>
                                            <span><strong>{parsed.diff.payment.after.method}</strong></span>
                                        </div>
                                    )}
                                    {parsed.diff.itemChanges && parsed.diff.itemChanges.length > 0 && (
                                        <div className="bg-white rounded-lg border border-amber-100 p-3 space-y-1">
                                            {parsed.diff.itemChanges.map((ch, idx) => (
                                                <div key={idx} className="flex justify-between text-gray-700">
                                                    <span>
                                                        <span className="font-semibold text-amber-800 mr-1.5">[{ch.type}]</span>
                                                        {ch.name} {ch.variant ? `(${ch.variant})` : ''}
                                                    </span>
                                                    <span className="font-medium">
                                                        {ch.type === 'QTY_CHANGED'
                                                            ? `${ch.oldQty} → ${ch.newQty}`
                                                            : ch.type === 'RATE_CHANGED'
                                                            ? `₹${ch.oldRate} → ₹${ch.newRate}`
                                                            : ch.rate !== undefined
                                                            ? `₹${fmtIn(ch.rate)}`
                                                            : ''}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Before / After Diff Card */}
                            {(parsed.structured?.before || parsed.structured?.after) && (
                                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                                    <div className="font-bold uppercase tracking-wider text-slate-700">Before vs After</div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {parsed.structured.before && (
                                            <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-1">
                                                <div className="font-semibold text-gray-500 uppercase text-[11px]">Before</div>
                                                {Object.entries(parsed.structured.before).map(([k, v]) => (
                                                    <div key={k} className="flex justify-between gap-2">
                                                        <span className="text-gray-500">{formatMetricLabel(k)}</span>
                                                        <span className="font-medium text-gray-800">{formatMetricValue(k, v)}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                        {parsed.structured.after && (
                                            <div className="p-3 bg-white rounded-lg border border-slate-200 space-y-1">
                                                <div className="font-semibold text-emerald-700 uppercase text-[11px]">After</div>
                                                {Object.entries(parsed.structured.after).map(([k, v]) => (
                                                    <div key={k} className="flex justify-between gap-2">
                                                        <span className="text-gray-500">{formatMetricLabel(k)}</span>
                                                        <span className="font-medium text-gray-900">{formatMetricValue(k, v)}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* Metrics & Structured Metadata */}
                            {(parsed.structured?.entity || metricsEntries.length > 0 || metaEntries.length > 0) && (
                                <div className="p-4 rounded-xl bg-white border border-gray-200 space-y-3 text-xs">
                                    <div className="font-bold uppercase tracking-wider text-gray-600 flex items-center gap-1.5">
                                        <CheckCircle2 className="w-4 h-4 text-slate-600" /> Event Attributes & Counts
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                                        {parsed.structured?.entity?.label && (
                                            <div className="p-2.5 rounded-lg bg-gray-50 border border-gray-100">
                                                <div className="text-gray-500">{parsed.structured.entity.kind || 'Target'}</div>
                                                <div className="font-semibold text-gray-900 mt-0.5 truncate">
                                                    {parsed.structured.entity.label}
                                                </div>
                                            </div>
                                        )}
                                        {metricsEntries.map(([k, v]) => (
                                            <div key={k} className="p-2.5 rounded-lg bg-gray-50 border border-gray-100">
                                                <div className="text-gray-500">{formatMetricLabel(k)}</div>
                                                <div className="font-semibold text-gray-900 mt-0.5 break-all">
                                                    {formatMetricValue(k, v)}
                                                </div>
                                            </div>
                                        ))}
                                        {metaEntries.map(([k, v]) => (
                                            <div key={`meta-${k}`} className="p-2.5 rounded-lg bg-gray-50 border border-gray-100">
                                                <div className="text-gray-500">{formatMetricLabel(k)}</div>
                                                <div className="font-semibold text-gray-900 mt-0.5 break-all">
                                                    {formatMetricValue(k, v)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Raw JSON Toggle */}
                            <div className="pt-1">
                                <button
                                    type="button"
                                    onClick={() => setShowRawJson((prev) => !prev)}
                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-800"
                                >
                                    <Code className="w-3.5 h-3.5" />
                                    {showRawJson ? 'Hide Raw Payload' : 'Show Raw Payload'}
                                </button>
                                {showRawJson && (
                                    <pre className="mt-2 p-3 rounded-xl bg-slate-900 text-slate-100 text-xs overflow-x-auto max-h-64 font-mono">
                                        {parsed.rawJson ? JSON.stringify(parsed.rawJson, null, 2) : raw.details || '(empty)'}
                                    </pre>
                                )}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-gray-100 text-xs text-gray-400">
                                <span>Audit entries are immutable and synced to the cloud console.</span>
                                <Button variant="secondary" size="sm" onClick={() => setSelectedLog(null)}>
                                    Close
                                </Button>
                            </div>
                        </div>
                    );
                })()}
            </Modal>
        </div>
    );
};
