import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
    AlertTriangle,
    Check,
    CheckCheck,
    CheckCircle2,
    Clock,
    Copy,
    History,
    Info,
    MessageCircle,
    MessageSquare,
    Phone,
    RefreshCw,
    Search,
    Send,
    Smartphone,
} from 'lucide-react';
import api from '@/lib/api';
import { socket } from '@/lib/socket';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface CloudDispatchLog {
    id: string;
    waMessageId?: string | null;
    source: string;
    recipientPhone: string;
    customerName?: string | null;
    campaignName?: string | null;
    templateName?: string | null;
    billNo?: string | null;
    saleId?: string | null;
    channel: string;
    provider: string;
    status: string;
    fallback: boolean;
    fallbackReason?: string | null;
    messageText: string;
    errorCode?: number | null;
    errorTitle?: string | null;
    errorDetails?: string | null;
    errorSummary?: string | null;
    createdAt: string;
    updatedAt: string;
}

interface DispatchSummary {
    total: number;
    accepted: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    smsFallback: number;
    syncedPosLogs: number;
}

type StatusFilter = 'ALL' | 'DELIVERED' | 'READ' | 'PENDING' | 'FAILED' | 'FALLBACK';

const EMPTY_SUMMARY: DispatchSummary = {
    total: 0,
    accepted: 0,
    sent: 0,
    delivered: 0,
    read: 0,
    failed: 0,
    smsFallback: 0,
    syncedPosLogs: 0,
};

function formatDateTime(iso: string): string {
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        return d.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return iso;
    }
}

function getStatusBadge(status: string, fallback?: boolean) {
    const s = String(status || '').toUpperCase();
    if (s === 'READ') {
        return {
            label: 'READ',
            className: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
            Icon: CheckCheck,
        };
    }
    if (s === 'DELIVERED') {
        return {
            label: 'DELIVERED',
            className: 'bg-teal-100 text-teal-800 border border-teal-200',
            Icon: CheckCircle2,
        };
    }
    if (s === 'FAILED') {
        return {
            label: 'FAILED',
            className: 'bg-rose-100 text-rose-800 border border-rose-200',
            Icon: AlertTriangle,
        };
    }
    if (s === 'ACCEPTED') {
        return {
            label: 'ACCEPTED (Queued)',
            className: 'bg-amber-100 text-amber-800 border border-amber-200',
            Icon: Clock,
        };
    }
    if (s === 'OPENED') {
        return {
            label: fallback ? 'SMS / OPENED' : 'OPENED',
            className: 'bg-indigo-100 text-indigo-800 border border-indigo-200',
            Icon: Smartphone,
        };
    }
    return {
        label: s || 'SENT',
        className: 'bg-sky-100 text-sky-800 border border-sky-200',
        Icon: Send,
    };
}

export default function BroadcastLogsPage() {
    const [logs, setLogs] = useState<CloudDispatchLog[]>([]);
    const [summary, setSummary] = useState<DispatchSummary>(EMPTY_SUMMARY);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
    const [searchQuery, setSearchQuery] = useState('');
    const [socketLive, setSocketLive] = useState(socket.connected);
    const [copiedId, setCopiedId] = useState<string | null>(null);

    const loadDispatches = useCallback(async (silent = false) => {
        if (!silent) {
            setRefreshing(true);
        }
        try {
            const res = await api.get('/whatsapp/dispatches', { params: { limit: 250 } });
            if (res.data?.success && Array.isArray(res.data.data)) {
                setLogs(res.data.data);
                if (res.data.summary) {
                    setSummary(res.data.summary);
                }
            }
        } catch (err: any) {
            if (!silent) {
                toast.error(err?.response?.data?.error || 'Could not load broadcast logs.');
            }
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        void loadDispatches(false);
    }, [loadDispatches]);

    useEffect(() => {
        const onConnect = () => setSocketLive(true);
        const onDisconnect = () => setSocketLive(false);
        const onStatusUpdate = (ev: {
            waMessageId?: string;
            status?: string;
            errorCode?: number | null;
            errorTitle?: string | null;
            errorDetails?: string | null;
        }) => {
            if (!ev?.waMessageId || !ev?.status) {
                void loadDispatches(true);
                return;
            }
            const nextStatus = String(ev.status).toUpperCase();
            let matched = false;
            setLogs((prev) =>
                prev.map((row) => {
                    if (row.waMessageId !== ev.waMessageId) return row;
                    matched = true;
                    const errParts = [
                        ev.errorCode ? `#${ev.errorCode}` : '',
                        ev.errorTitle || '',
                        ev.errorDetails || '',
                    ].filter(Boolean);
                    const errorSummary =
                        ['SENT', 'DELIVERED', 'READ'].includes(nextStatus)
                            ? null
                            : errParts.length > 0
                              ? Array.from(new Set(errParts)).join(' — ')
                              : row.errorSummary || null;
                    return {
                        ...row,
                        status: nextStatus,
                        errorCode: ev.errorCode ?? row.errorCode ?? null,
                        errorTitle: ev.errorTitle ?? row.errorTitle ?? null,
                        errorDetails: ev.errorDetails ?? row.errorDetails ?? null,
                        errorSummary,
                        updatedAt: new Date().toISOString(),
                    };
                })
            );
            if (!matched) {
                void loadDispatches(true);
            }
        };
        const onLogSync = () => {
            void loadDispatches(true);
        };

        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        socket.on('whatsapp:status', onStatusUpdate);
        socket.on('whatsapp:log_sync', onLogSync);

        return () => {
            socket.off('connect', onConnect);
            socket.off('disconnect', onDisconnect);
            socket.off('whatsapp:status', onStatusUpdate);
            socket.off('whatsapp:log_sync', onLogSync);
        };
    }, [loadDispatches]);

    const filteredLogs = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return logs.filter((row) => {
            if (statusFilter === 'DELIVERED' && row.status !== 'DELIVERED') return false;
            if (statusFilter === 'READ' && row.status !== 'READ') return false;
            if (statusFilter === 'FAILED' && row.status !== 'FAILED') return false;
            if (statusFilter === 'PENDING' && row.status !== 'ACCEPTED' && row.status !== 'SENT') return false;
            if (statusFilter === 'FALLBACK' && !row.fallback && row.channel !== 'SMS') return false;

            if (q) {
                const haystack = [
                    row.customerName,
                    row.recipientPhone,
                    row.campaignName,
                    row.templateName,
                    row.billNo,
                    row.provider,
                    row.channel,
                    row.messageText,
                    row.errorSummary,
                    row.errorCode ? String(row.errorCode) : '',
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(q)) return false;
            }

            return true;
        });
    }, [logs, statusFilter, searchQuery]);

    const handleCopy = async (id: string, value: string, label = 'Copied') => {
        try {
            await navigator.clipboard.writeText(value);
            setCopiedId(id);
            toast.success(`${label}!`);
            setTimeout(() => setCopiedId(null), 1600);
        } catch {
            toast.error('Could not copy text.');
        }
    };

    const filterPills: Array<{ key: StatusFilter; label: string; count: number }> = [
        { key: 'ALL', label: 'All', count: summary.total },
        { key: 'DELIVERED', label: 'Delivered', count: summary.delivered },
        { key: 'READ', label: 'Read', count: summary.read },
        { key: 'PENDING', label: 'Queued / Sent', count: summary.accepted + summary.sent },
        { key: 'FAILED', label: 'Failed', count: summary.failed },
        { key: 'FALLBACK', label: 'SMS Fallback', count: summary.smsFallback },
    ];

    return (
        <div className="flex flex-1 min-h-0 flex-col w-full max-w-full min-w-0 gap-3 sm:gap-4">
            {/* Page Header */}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                    <h1 className="flex flex-wrap items-center gap-2 text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                        <History className="h-5 w-5 shrink-0 text-emerald-600" />
                        <span>Broadcast History &amp; Dispatch Logs</span>
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Live Meta WhatsApp delivery webhooks (Accepted, Sent, Delivered, Read, Failed) &amp; Store POS message logs
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                            socketLive
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                    >
                        <span
                            className={`h-1.5 w-1.5 rounded-full ${
                                socketLive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                            }`}
                        />
                        {socketLive ? 'Live Webhooks' : 'Auto-Sync'}
                    </span>

                    <Link to="/whatsapp-inbox">
                        <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                            <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                            <span>WA Inbox</span>
                        </Button>
                    </Link>

                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void loadDispatches(false)}
                        disabled={refreshing}
                        className="h-8 gap-1.5 text-xs"
                    >
                        <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                    </Button>
                </div>
            </div>

            {/* Meta Delivery Diagnostic Banner */}
            {summary.failed > 0 ? (
                <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/90 px-4 py-3 text-xs text-rose-900">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                    <div className="space-y-1">
                        <div className="font-bold">
                            {summary.failed} dispatch{summary.failed === 1 ? ' was' : 'es were'} rejected or failed by Meta
                        </div>
                        <p className="text-rose-800/90 leading-relaxed">
                            Common reasons: <strong>#131049</strong> (Meta frequency cap limits promotional marketing templates to a customer if they didn&apos;t reply recently) or{' '}
                            <strong>#131042</strong> (Meta prepaid INR balance / payment method issue in Meta Business Suite &rarr; Billing &amp; Payments). Tap any failed entry below to inspect exact error codes.
                        </p>
                    </div>
                </div>
            ) : (
                <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                    <Info className="h-4 w-4 shrink-0 text-slate-500 mt-0.5" />
                    <div>
                        Meta Cloud API webhooks update delivery status in real time from <strong>ACCEPTED (Queued)</strong> &rarr; <strong>SENT</strong> &rarr; <strong>DELIVERED</strong> &rarr; <strong>READ</strong>.
                        {summary.syncedPosLogs === 0 && (
                            <span className="ml-1 text-slate-500">
                                Local POS bill/SMS logs also appear here automatically once synced from your packaged Shop PC.
                            </span>
                        )}
                    </div>
                </div>
            )}

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <button
                    type="button"
                    onClick={() => setStatusFilter('ALL')}
                    className={`rounded-xl border p-3 text-left transition ${
                        statusFilter === 'ALL'
                            ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                >
                    <div className={`text-[11px] font-medium ${statusFilter === 'ALL' ? 'text-slate-300' : 'text-slate-500'}`}>
                        Total Dispatches
                    </div>
                    <div className="mt-1 text-xl font-bold tabular-nums">{summary.total}</div>
                </button>

                <button
                    type="button"
                    onClick={() => setStatusFilter('DELIVERED')}
                    className={`rounded-xl border p-3 text-left transition ${
                        statusFilter === 'DELIVERED'
                            ? 'border-teal-600 bg-teal-50 ring-1 ring-teal-600'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                >
                    <div className="text-[11px] font-medium text-teal-700">Delivered</div>
                    <div className="mt-1 text-xl font-bold tabular-nums text-teal-900">{summary.delivered}</div>
                </button>

                <button
                    type="button"
                    onClick={() => setStatusFilter('READ')}
                    className={`rounded-xl border p-3 text-left transition ${
                        statusFilter === 'READ'
                            ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                >
                    <div className="text-[11px] font-medium text-emerald-700">Read by Customer</div>
                    <div className="mt-1 text-xl font-bold tabular-nums text-emerald-900">{summary.read}</div>
                </button>

                <button
                    type="button"
                    onClick={() => setStatusFilter('PENDING')}
                    className={`rounded-xl border p-3 text-left transition ${
                        statusFilter === 'PENDING'
                            ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                >
                    <div className="text-[11px] font-medium text-sky-700">Queued / Sent</div>
                    <div className="mt-1 text-xl font-bold tabular-nums text-sky-900">
                        {summary.accepted + summary.sent}
                    </div>
                </button>

                <button
                    type="button"
                    onClick={() => setStatusFilter('FAILED')}
                    className={`rounded-xl border p-3 text-left transition ${
                        statusFilter === 'FAILED'
                            ? 'border-rose-600 bg-rose-50 ring-1 ring-rose-600'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                >
                    <div className="text-[11px] font-medium text-rose-700">Failed</div>
                    <div className="mt-1 text-xl font-bold tabular-nums text-rose-900">{summary.failed}</div>
                </button>

                <button
                    type="button"
                    onClick={() => setStatusFilter('FALLBACK')}
                    className={`rounded-xl border p-3 text-left transition ${
                        statusFilter === 'FALLBACK'
                            ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600'
                            : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
                    }`}
                >
                    <div className="text-[11px] font-medium text-indigo-700">SMS / Fallback</div>
                    <div className="mt-1 text-xl font-bold tabular-nums text-indigo-900">{summary.smsFallback}</div>
                </button>
            </div>

            {/* Search & Filter Toolbar */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
                <div className="relative flex-1 min-w-0 sm:max-w-sm">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search customer, phone, campaign, bill no, error..."
                        className="h-9 pl-9 text-xs"
                    />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0">
                    {filterPills.map((pill) => (
                        <button
                            key={pill.key}
                            type="button"
                            onClick={() => setStatusFilter(pill.key)}
                            className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                                statusFilter === pill.key
                                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                        >
                            {pill.label} ({pill.count})
                        </button>
                    ))}
                </div>
            </div>

            {/* Content Area */}
            <div className="flex-1 min-h-0 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden dark:border-slate-800 dark:bg-slate-900">
                {loading ? (
                    <div className="flex flex-col items-center justify-center p-12 text-xs text-slate-400">
                        <RefreshCw className="mb-2.5 h-6 w-6 animate-spin text-emerald-600" />
                        Loading broadcast &amp; delivery logs...
                    </div>
                ) : filteredLogs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center p-12 text-center">
                        <MessageSquare className="mb-2.5 h-9 w-9 text-slate-300" />
                        <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
                            No matching dispatch logs found
                        </div>
                        <p className="mt-1 max-w-md text-xs text-slate-400">
                            {logs.length === 0
                                ? 'Campaign broadcasts, bill templates, auto-replies, and Meta delivery callbacks will appear here automatically.'
                                : 'Try clearing the search query or switching the status filter above.'}
                        </p>
                    </div>
                ) : (
                    <>
                        {/* Desktop Table View */}
                        <div className="hidden md:block overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                                        <th className="px-4 py-3">Customer / Recipient</th>
                                        <th className="px-4 py-3">Campaign / Reference</th>
                                        <th className="px-4 py-3">Channel &amp; Message</th>
                                        <th className="px-4 py-3">Delivery Status</th>
                                        <th className="px-4 py-3">Time</th>
                                        <th className="px-4 py-3 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                                    {filteredLogs.map((row) => {
                                        const badge = getStatusBadge(row.status, row.fallback);
                                        const BadgeIcon = badge.Icon;
                                        return (
                                            <tr
                                                key={row.id}
                                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 align-top"
                                            >
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    <div className="font-bold text-slate-900 dark:text-white">
                                                        {row.customerName || 'Walk-in / Customer'}
                                                    </div>
                                                    <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] text-slate-500">
                                                        <Phone className="h-3 w-3 shrink-0" />
                                                        <span>{row.recipientPhone}</span>
                                                    </div>
                                                </td>

                                                <td className="px-4 py-3">
                                                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                                                        {row.campaignName || (row.billNo ? `Invoice #${row.billNo}` : 'Direct Dispatch')}
                                                    </div>
                                                    {row.templateName && (
                                                        <div className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                                            {row.templateName}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3 max-w-xs">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                                                            {row.channel}
                                                        </span>
                                                        <span className="text-[11px] text-slate-500">{row.provider}</span>
                                                        {row.fallback && (
                                                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">
                                                                Fallback
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                                                        {row.messageText}
                                                    </p>
                                                    {row.fallbackReason && (
                                                        <div className="mt-1 text-[10px] text-amber-700">
                                                            Fallback: {row.fallbackReason}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3 max-w-xs">
                                                    <span
                                                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${badge.className}`}
                                                    >
                                                        <BadgeIcon className="h-3 w-3 shrink-0" />
                                                        <span>{badge.label}</span>
                                                    </span>
                                                    {row.errorSummary && (
                                                        <div className="mt-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] text-rose-800 leading-snug">
                                                            {row.errorSummary}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-500">
                                                    {formatDateTime(row.updatedAt || row.createdAt)}
                                                </td>

                                                <td className="px-4 py-3 whitespace-nowrap text-right">
                                                    <div className="inline-flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCopy(`phone-${row.id}`, row.recipientPhone, 'Phone copied')}
                                                            title="Copy phone number"
                                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                                                        >
                                                            {copiedId === `phone-${row.id}` ? (
                                                                <Check className="h-3 w-3 text-emerald-600" />
                                                            ) : (
                                                                <Copy className="h-3 w-3" />
                                                            )}
                                                            <span>Copy</span>
                                                        </button>

                                                        <Link
                                                            to={`/whatsapp-inbox?phone=${encodeURIComponent(row.recipientPhone)}`}
                                                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                                        >
                                                            <MessageCircle className="h-3 w-3" />
                                                            <span>Inbox</span>
                                                        </Link>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile Card View */}
                        <div className="divide-y divide-slate-100 md:hidden dark:divide-slate-800">
                            {filteredLogs.map((row) => {
                                const badge = getStatusBadge(row.status, row.fallback);
                                const BadgeIcon = badge.Icon;
                                return (
                                    <div key={row.id} className="space-y-2 p-3.5 text-xs">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="truncate font-bold text-slate-900 dark:text-white">
                                                    {row.customerName || 'Walk-in / Customer'}
                                                </div>
                                                <div className="mt-0.5 flex items-center gap-1 font-mono text-[11px] text-slate-500">
                                                    <Phone className="h-3 w-3 shrink-0" />
                                                    <span>{row.recipientPhone}</span>
                                                </div>
                                            </div>

                                            <span
                                                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.className}`}
                                            >
                                                <BadgeIcon className="h-3 w-3 shrink-0" />
                                                <span>{badge.label}</span>
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                                {row.campaignName || (row.billNo ? `Invoice #${row.billNo}` : 'Direct Dispatch')}
                                            </span>
                                            {row.templateName && (
                                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                                    {row.templateName}
                                                </span>
                                            )}
                                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">
                                                {row.channel}
                                            </span>
                                        </div>

                                        {row.messageText && (
                                            <p className="line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                                                {row.messageText}
                                            </p>
                                        )}

                                        {row.errorSummary && (
                                            <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 leading-snug">
                                                {row.errorSummary}
                                            </div>
                                        )}

                                        <div className="flex items-center justify-between pt-1 text-[11px] text-slate-400">
                                            <span>{formatDateTime(row.updatedAt || row.createdAt)}</span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(`m-phone-${row.id}`, row.recipientPhone, 'Phone copied')}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600"
                                                >
                                                    {copiedId === `m-phone-${row.id}` ? (
                                                        <Check className="h-3 w-3 text-emerald-600" />
                                                    ) : (
                                                        <Copy className="h-3 w-3" />
                                                    )}
                                                    <span>Copy</span>
                                                </button>
                                                <Link
                                                    to={`/whatsapp-inbox?phone=${encodeURIComponent(row.recipientPhone)}`}
                                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700"
                                                >
                                                    <MessageCircle className="h-3 w-3" />
                                                    <span>Open Chat</span>
                                                </Link>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
