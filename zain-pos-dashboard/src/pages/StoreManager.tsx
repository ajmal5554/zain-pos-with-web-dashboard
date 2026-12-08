import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    AlertTriangle,
    ArrowRight,
    Ban,
    Bot,
    Briefcase,
    CheckCircle2,
    Clock,
    Compass,
    Copy,
    Lightbulb,
    Package,
    Percent,
    RefreshCw,
    Search,
    Send,
    ShieldCheck,
    SlidersHorizontal,
    Smartphone,
    TrendingUp,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatDistanceToNow } from 'date-fns';
import { useAuth } from '@/contexts/AuthContext';
import { StatCard } from '@/components/shared/StatCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
    mobileManagerService,
    type MobileManagerDirective,
} from '@/features/manager/services/manager.service';
import { cn } from '@/lib/utils';

type TabId = 'plan' | 'restock' | 'discounts' | 'fixes' | 'ideas' | 'chat';

const fmtRs = (paise: number | null | undefined) =>
    paise === null || paise === undefined
        ? 'Unavailable'
        : `₹${Math.round(Number(paise) / 100).toLocaleString('en-IN')}`;

const QUICK_QUESTIONS = [
    'What should I do today?',
    'What should I restock first?',
    'How much discount is safe?',
    'Give me 3 new items we never stocked',
];

export default function StoreManagerPage() {
    const { user } = useAuth();
    const canManageProducts = user?.role === 'ADMIN' || Boolean(user?.permManageProducts);
    const canEditSettings = user?.role === 'ADMIN' || Boolean(user?.permEditSettings);

    const [report, setReport] = useState<any | null>(null);
    const [syncedAt, setSyncedAt] = useState<string | null>(null);
    const [directives, setDirectives] = useState<MobileManagerDirective[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<TabId>('plan');
    const [search, setSearch] = useState('');

    // Confirmation dialog state (no native dialogs!)
    const [confirmTarget, setConfirmTarget] = useState<{
        title: string;
        description: string;
        confirmLabel: string;
        variant?: 'default' | 'destructive';
        payload: Record<string, any>;
    } | null>(null);
    const [submittingAction, setSubmittingAction] = useState(false);

    // Discount simulator dialog
    const [simItem, setSimItem] = useState<any | null>(null);
    const [simPct, setSimPct] = useState<number>(10);

    // Guardrails dialog
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [cfgForm, setCfgForm] = useState({
        minGrossMarginPercent: 15,
        deadStockDays: 60,
        leadTimeDays: 7,
        bufferDays: 21,
        geminiApiKey: '',
    });
    const [savingCfg, setSavingCfg] = useState(false);

    // Chat & Ideas
    const [messages, setMessages] = useState<Array<{ id: string; role: 'user' | 'manager'; text: string; mode?: string }>>([]);
    const [question, setQuestion] = useState('');
    const [asking, setAsking] = useState(false);
    const [refreshingIdeas, setRefreshingIdeas] = useState(false);

    // Phone MCP Connector modal
    const [mcpOpen, setMcpOpen] = useState(false);
    const [mcpInfo, setMcpInfo] = useState<{ mcpUrl: string; sseUrl: string } | null>(null);
    const [mcpToken, setMcpToken] = useState('');
    const [mintingToken, setMintingToken] = useState(false);
    const [revokingSessions, setRevokingSessions] = useState(false);
    const [confirmRevokeOpen, setConfirmRevokeOpen] = useState(false);

    const openMcpDialog = async () => {
        setMcpOpen(true);
        try {
            const info = await mobileManagerService.getMcpInfo();
            setMcpInfo({ mcpUrl: info.mcpUrl, sseUrl: info.sseUrl });
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not load MCP connection info');
        }
    };

    const generateToken = async () => {
        setMintingToken(true);
        try {
            const res = await mobileManagerService.createMcpToken(true);
            setMcpToken(res.token);
            setMcpInfo({ mcpUrl: res.mcpUrl, sseUrl: res.sseUrl });
            toast.success('Personal MCP Bearer token created (valid 30 days)');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not generate MCP token');
        } finally {
            setMintingToken(false);
        }
    };

    const handleRevokeAiSessions = async () => {
        setRevokingSessions(true);
        try {
            const res = await mobileManagerService.revokeAiSessions();
            if (res.token) {
                localStorage.setItem('token', res.token);
            }
            setMcpToken('');
            setConfirmRevokeOpen(false);
            toast.success(res.message || 'All previous Phone AI / MCP sessions revoked.');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not revoke AI sessions');
        } finally {
            setRevokingSessions(false);
        }
    };

    const copyVal = async (val: string, label: string) => {
        try {
            await navigator.clipboard.writeText(val);
            toast.success(`${label} copied`);
        } catch {
            toast.error('Copy failed — please copy manually');
        }
    };

    const loadOverview = async () => {
        try {
            setLoading(true);
            setError(null);
            const data = await mobileManagerService.getOverview();
            setReport(data.report);
            setSyncedAt(data.syncedAt);
            setDirectives(Array.isArray(data.directives) ? data.directives : []);
            if (data.report?.config) {
                setCfgForm((prev) => ({
                    ...prev,
                    minGrossMarginPercent: data.report.config.minGrossMarginPercent ?? 15,
                    deadStockDays: data.report.config.deadStockDays ?? 60,
                    leadTimeDays: data.report.config.leadTimeDays ?? 7,
                    bufferDays: data.report.config.bufferDays ?? 21,
                }));
            }
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load AI Store Manager');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void loadOverview();
    }, []);

    const filteredRestock = useMemo(() => {
        const list: any[] = report?.restockPlan || [];
        const q = search.trim().toLowerCase();
        return !q
            ? list
            : list.filter((r) => `${r.name} ${r.category} ${r.barcode} ${r.size || ''}`.toLowerCase().includes(q));
    }, [report, search]);

    const filteredStop = useMemo(() => {
        const list: any[] = report?.stopAndClearance || [];
        const q = search.trim().toLowerCase();
        return !q
            ? list
            : list.filter((s) => `${s.name} ${s.category} ${s.barcode} ${s.size || ''}`.toLowerCase().includes(q));
    }, [report, search]);

    const runConfirmedAction = async () => {
        if (!confirmTarget) return;
        setSubmittingAction(true);
        try {
            const res = await mobileManagerService.submitAction(confirmTarget.payload);
            toast.success(res.message || 'Approved and queued for Shop PC');
            setConfirmTarget(null);
            setSimItem(null);
            await loadOverview();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not apply action');
        } finally {
            setSubmittingAction(false);
        }
    };

    const handleAsk = async (qOverride?: string) => {
        const q = (qOverride ?? question).trim();
        if (!q || asking) return;
        if (!qOverride) setQuestion('');
        const nextHistory = [...messages, { id: `u-${Date.now()}`, role: 'user' as const, text: q }];
        setMessages(nextHistory);
        setAsking(true);
        try {
            const res = await mobileManagerService.ask(q, nextHistory);
            setMessages((prev) => [
                ...prev,
                { id: `m-${Date.now()}`, role: 'manager', text: res.text, mode: res.mode },
            ]);
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Manager could not respond');
        } finally {
            setAsking(false);
        }
    };

    const handleRefreshIdeas = async () => {
        setRefreshingIdeas(true);
        try {
            const res = await mobileManagerService.refreshIdeas();
            if (res?.overview?.report) {
                setReport(res.overview.report);
            } else {
                await loadOverview();
            }
            toast.success('Fresh store ideas ready');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not refresh ideas');
        } finally {
            setRefreshingIdeas(false);
        }
    };

    const handleSaveSettings = async () => {
        setSavingCfg(true);
        try {
            await mobileManagerService.saveConfig({
                minGrossMarginPercent: cfgForm.minGrossMarginPercent,
                deadStockDays: cfgForm.deadStockDays,
                leadTimeDays: cfgForm.leadTimeDays,
                bufferDays: cfgForm.bufferDays,
                ...(cfgForm.geminiApiKey.trim() ? { geminiApiKey: cfgForm.geminiApiKey.trim() } : {}),
            });
            toast.success('Guardrails updated');
            setSettingsOpen(false);
            await loadOverview();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to save guardrails');
        } finally {
            setSavingCfg(false);
        }
    };

    const simPriceRupees = simItem
        ? Math.max(1, Math.round((simItem.currentSellingPaise * (1 - simPct / 100)) / 100))
        : 0;
    const simSafe =
        simItem?.floorPricePaise != null
            ? simPriceRupees * 100 >= simItem.floorPricePaise
            : false;

    if (loading && !report) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-center">
                <Briefcase className="h-8 w-8 text-muted-foreground mb-3 animate-pulse" />
                <p className="text-sm text-muted-foreground">Loading AI Store Manager...</p>
            </div>
        );
    }

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl sm:text-2xl font-bold tracking-tight">AI Store Manager</h2>
                        <Badge variant={report?.sourceBasis === 'DESKTOP_FULL' ? 'default' : 'secondary'} className="text-[11px]">
                            {report?.sourceBasis === 'DESKTOP_FULL'
                                ? `Synced ${syncedAt ? formatDistanceToNow(new Date(syncedAt), { addSuffix: true }) : 'from PC'}`
                                : 'Cloud Live Estimate'}
                        </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {report?.sourceNote || 'Clear daily direction for restocking, discounts, leaks, and new ideas.'}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => void openMcpDialog()}>
                        <Smartphone className="h-3.5 w-3.5 mr-1.5" />
                        Phone AI (MCP)
                    </Button>
                    {canEditSettings && (
                        <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
                            <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
                            Guardrails
                        </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => void loadOverview()} disabled={loading}>
                        <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', loading && 'animate-spin')} />
                        Refresh
                    </Button>
                </div>
            </div>

            {error && (
                <div className="p-3 rounded-md bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center justify-between">
                    <span>{error}</span>
                    <button className="underline font-semibold text-xs" onClick={() => void loadOverview()}>
                        Retry
                    </button>
                </div>
            )}

            {report && (
                <>
                    {/* Daily Direction Banner */}
                    <Card className="border-primary/20 bg-primary/5">
                        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-start gap-3">
                                <Compass className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                                <div>
                                    <p className="text-xs font-bold uppercase tracking-wider text-primary">
                                        Today’s Direction
                                    </p>
                                    <p className="text-sm font-semibold text-slate-900 mt-0.5">
                                        {report.headlineBrief}
                                    </p>
                                </div>
                            </div>
                            <Link to="/forecasting" className="text-xs font-semibold text-primary flex items-center gap-1 shrink-0">
                                <span>6M Forecast</span>
                                <ArrowRight className="h-3.5 w-3.5" />
                            </Link>
                        </CardContent>
                    </Card>

                    {/* 4 Stat Cards */}
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <StatCard
                            title="Restock Needed"
                            value={String(report.kpis?.totalRestockItems ?? 0)}
                            subtitle={report.costAccessGranted ? `Est. ${fmtRs(report.kpis?.estimatedRestockBudgetPaise)}` : 'Fast movers low'}
                            icon={<Package className="h-4 w-4" />}
                        />
                        <StatCard
                            title="Slow / Dead Stock"
                            value={String(report.kpis?.deadOrSlowCount ?? 0)}
                            subtitle={report.costAccessGranted ? `Locked: ${fmtRs(report.kpis?.cashLockedInSlowStockPaise)}` : 'Review clearance'}
                            icon={<AlertTriangle className="h-4 w-4" />}
                            variant={(report.kpis?.deadOrSlowCount || 0) > 0 ? 'warning' : 'default'}
                        />
                        <StatCard
                            title="Cash Unlock Potential"
                            value={fmtRs(report.kpis?.cashUnlockPotentialPaise)}
                            subtitle={`${report.kpis?.safeDiscountCandidates ?? 0} safe discount SKUs`}
                            icon={<Percent className="h-4 w-4" />}
                            variant="success"
                        />
                        <StatCard
                            title="Fixes & New Ideas"
                            value={`${report.storeHealth?.length ?? 0} · ${report.kpis?.proactiveIdeasCount ?? 0}`}
                            subtitle={`${report.kpis?.highSeverityLeaks ?? 0} urgent store fixes`}
                            icon={<Lightbulb className="h-4 w-4" />}
                        />
                    </div>

                    {/* Mobile Phone Approval Queue Status */}
                    {directives.length > 0 && (
                        <Card>
                            <CardHeader className="pb-2">
                                <CardTitle className="text-sm">Phone Approvals Sent to Shop PC</CardTitle>
                                <CardDescription className="text-xs">
                                    Approved actions apply on the Shop PC at the next sync.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-2">
                                {directives.slice(0, 4).map((d) => (
                                    <div key={d.id} className="flex items-center justify-between gap-2 text-xs border rounded-lg p-2.5">
                                        <span className="font-medium truncate">{d.summary}</span>
                                        <Badge
                                            variant={
                                                d.status === 'APPLIED'
                                                    ? 'default'
                                                    : d.status === 'FAILED'
                                                        ? 'destructive'
                                                        : 'secondary'
                                            }
                                            className="shrink-0 text-[10px]"
                                        >
                                            {d.status === 'PENDING_DESKTOP' ? 'Waiting for PC Sync' : d.status}
                                        </Badge>
                                    </div>
                                ))}
                            </CardContent>
                        </Card>
                    )}

                    {/* Pill Tab Bar */}
                    <div className="flex flex-wrap gap-1.5">
                        {([
                            { id: 'plan', label: 'Today Plan', icon: Compass },
                            { id: 'restock', label: `Restock (${report.restockPlan?.length || 0})`, icon: Package },
                            { id: 'discounts', label: `Stop & Discounts (${report.stopAndClearance?.length || 0})`, icon: Percent },
                            { id: 'fixes', label: `Fixes (${report.storeHealth?.length || 0})`, icon: ShieldCheck },
                            { id: 'ideas', label: `New Ideas (${report.kpis?.proactiveIdeasCount || 0})`, icon: Lightbulb },
                            { id: 'chat', label: 'Ask AI', icon: Bot },
                        ] as const).map((t) => {
                            const Icon = t.icon;
                            const active = tab === t.id;
                            return (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setTab(t.id)}
                                    className={cn(
                                        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border shrink-0 transition-colors',
                                        active
                                            ? 'bg-primary text-primary-foreground border-primary'
                                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                    )}
                                >
                                    <Icon className="h-3.5 w-3.5" />
                                    {t.label}
                                </button>
                            );
                        })}
                    </div>

                    {/* TAB: TODAY PLAN */}
                    {tab === 'plan' && (
                        <div className="space-y-3">
                            {(report.topActions || []).map((act: any) => (
                                <Card key={act.id}>
                                    <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div className="space-y-1">
                                            <div className="flex items-center gap-2">
                                                <Badge variant="secondary" className="text-[10px]">#{act.rank} · {act.urgency.replace('_', ' ')}</Badge>
                                                <span className="text-xs font-semibold text-primary">{act.impactLabel}</span>
                                            </div>
                                            <p className="text-sm font-bold">{act.title}</p>
                                            <p className="text-xs text-muted-foreground">{act.whyItMatters}</p>
                                        </div>
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="shrink-0"
                                            onClick={() => {
                                                if (act.kind === 'RESTOCK_BATCH') setTab('restock');
                                                else if (act.kind === 'APPLY_CLEARANCE_DISCOUNT' || act.kind === 'STOP_DEAD_ITEM') setTab('discounts');
                                                else if (act.kind === 'TRY_NEW_IDEA') setTab('ideas');
                                                else setTab('fixes');
                                            }}
                                        >
                                            Open
                                        </Button>
                                    </CardContent>
                                </Card>
                            ))}

                            {report.peakTiming && (
                                <Card>
                                    <CardHeader className="pb-2">
                                        <CardTitle className="text-sm flex items-center gap-2">
                                            <Clock className="h-4 w-4 text-primary" />
                                            Shop Timing & Rhythm
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                        <div className="p-2.5 rounded-lg bg-slate-50">
                                            <span className="text-muted-foreground block">Busiest Day</span>
                                            <strong>{report.peakTiming.bestWeekday || 'N/A'}</strong>
                                        </div>
                                        <div className="p-2.5 rounded-lg bg-slate-50">
                                            <span className="text-muted-foreground block">Peak Hour</span>
                                            <strong>{report.peakTiming.peakHourWindow || 'N/A'}</strong>
                                        </div>
                                        <div className="p-2.5 rounded-lg bg-slate-50">
                                            <span className="text-muted-foreground block">Average Bill</span>
                                            <strong>{fmtRs(report.peakTiming.avgBillPaise)}</strong>
                                        </div>
                                        <div className="p-2.5 rounded-lg bg-slate-50">
                                            <span className="text-muted-foreground block">UPI / Cash</span>
                                            <strong>
                                                {report.peakTiming.upiSharePercent !== null
                                                    ? `${report.peakTiming.upiSharePercent}% / ${report.peakTiming.cashSharePercent}%`
                                                    : 'N/A'}
                                            </strong>
                                        </div>
                                    </CardContent>
                                </Card>
                            )}
                        </div>
                    )}

                    {/* TAB: RESTOCK */}
                    {tab === 'restock' && (
                        <Card>
                            <CardHeader className="pb-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <CardTitle className="text-base">Items to Restock</CardTitle>
                                        <CardDescription className="text-xs">
                                            Suggested quantities cover lead time + buffer days.
                                        </CardDescription>
                                    </div>
                                    <div className="relative w-full sm:w-56">
                                        <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                                        <Input
                                            value={search}
                                            onChange={(e) => setSearch(e.target.value)}
                                            placeholder="Search item or size..."
                                            className="pl-8 h-8 text-xs"
                                        />
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-2.5">
                                {filteredRestock.slice(0, 40).map((r) => (
                                    <div key={r.variantId} className="border rounded-xl p-3 flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                                <Badge variant={r.urgency === 'CRITICAL' ? 'destructive' : 'secondary'} className="text-[10px]">
                                                    {r.urgency}
                                                </Badge>
                                                <p className="text-sm font-semibold truncate">
                                                    {r.name} {r.size ? `(${r.size})` : ''}
                                                </p>
                                            </div>
                                            <p className="text-xs text-muted-foreground mt-0.5">
                                                Stock: {r.currentStock} · Sold 28d: {r.netUnits28} · {r.daysCover !== null ? `${r.daysCover}d left` : 'Low cover'}
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className="text-sm font-bold text-primary">Order {r.suggestedQty} pcs</p>
                                            {report.costAccessGranted && (
                                                <p className="text-[11px] text-muted-foreground">{fmtRs(r.estimatedBudgetPaise)}</p>
                                            )}
                                        </div>
                                    </div>
                                ))}
                                {filteredRestock.length === 0 && (
                                    <p className="text-sm text-muted-foreground text-center py-6">No restock shortages found.</p>
                                )}
                            </CardContent>
                        </Card>
                    )}

                    {/* TAB: STOP & SAFE DISCOUNTS */}
                    {tab === 'discounts' && (
                        <Card>
                            <CardHeader className="pb-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <CardTitle className="text-base">Stop Buying & Safe Discount Limits</CardTitle>
                                        <CardDescription className="text-xs">
                                            Approve safe discounts or stop slow SKUs from your phone — synced to Shop PC on next sync.
                                        </CardDescription>
                                    </div>
                                    <div className="relative w-full sm:w-56">
                                        <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                                        <Input
                                            value={search}
                                            onChange={(e) => setSearch(e.target.value)}
                                            placeholder="Search slow item..."
                                            className="pl-8 h-8 text-xs"
                                        />
                                    </div>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                {filteredStop.slice(0, 35).map((item) => {
                                    const sd = item.safeDiscount;
                                    return (
                                        <div key={item.variantId} className="border rounded-xl p-3.5 space-y-2.5">
                                            <div className="flex flex-wrap items-start justify-between gap-2">
                                                <div>
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <Badge variant="secondary" className="text-[10px]">
                                                            {item.issueType.replace(/_/g, ' ')}
                                                        </Badge>
                                                        <strong className="text-sm">
                                                            {item.name} {item.size ? `(${item.size})` : ''}
                                                        </strong>
                                                    </div>
                                                    <p className="text-xs text-muted-foreground mt-1">{item.reason}</p>
                                                    <p className="text-xs mt-1">
                                                        Stock: <strong>{item.stock} pcs</strong> · Sell: <strong>{fmtRs(item.sellingPricePaise)}</strong>
                                                        {report.costAccessGranted && sd?.canDiscountSafely && (
                                                            <span className="text-emerald-700 font-semibold ml-2">
                                                                Safe rec: {sd.recommendedDiscountPercent}% off ({fmtRs(sd.recommendedPricePaise)}, floor {fmtRs(sd.floorPricePaise)})
                                                            </span>
                                                        )}
                                                    </p>
                                                </div>
                                            </div>
                                            {canManageProducts && (
                                                <div className="flex flex-wrap gap-2">
                                                    {sd && (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => {
                                                                setSimItem(sd);
                                                                setSimPct(sd.recommendedDiscountPercent || 10);
                                                            }}
                                                        >
                                                            <Percent className="h-3.5 w-3.5 mr-1" />
                                                            Test / Approve Discount
                                                        </Button>
                                                    )}
                                                    <Button
                                                        size="sm"
                                                        variant="destructive"
                                                        onClick={() =>
                                                            setConfirmTarget({
                                                                title: 'Stop & Deactivate Slow Item',
                                                                description: `Queue Shop PC to deactivate "${item.name}${item.size ? ` (${item.size})` : ''}" so staff stop reordering or billing it?`,
                                                                confirmLabel: 'Approve Stop Item',
                                                                variant: 'destructive',
                                                                payload: {
                                                                    type: 'DEACTIVATE_VARIANT',
                                                                    variantId: item.variantId,
                                                                    reason: item.reason,
                                                                },
                                                            })
                                                        }
                                                    >
                                                        <Ban className="h-3.5 w-3.5 mr-1" />
                                                        Stop Item
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                                {filteredStop.length === 0 && (
                                    <p className="text-sm text-muted-foreground text-center py-6">No slow or dead items flagged.</p>
                                )}
                            </CardContent>
                        </Card>
                    )}

                    {/* TAB: STORE FIXES */}
                    {tab === 'fixes' && (
                        <div className="space-y-3">
                            {(report.storeHealth || []).map((leak: any) => (
                                <Card key={leak.id}>
                                    <CardContent className="p-4 space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <Badge variant={leak.severity === 'HIGH' ? 'destructive' : 'secondary'} className="text-[10px]">
                                                    {leak.severity}
                                                </Badge>
                                                <p className="text-sm font-bold">{leak.title}</p>
                                            </div>
                                            {leak.impactPaise != null && (
                                                <span className="text-xs font-bold text-amber-700">{fmtRs(leak.impactPaise)}</span>
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground">{leak.plainEnglishSummary}</p>
                                        <p className="text-xs font-medium">Fix: {leak.suggestedFix}</p>
                                    </CardContent>
                                </Card>
                            ))}
                            {(report.storeHealth || []).length === 0 && (
                                <Card>
                                    <CardContent className="p-6 text-center text-sm text-emerald-700">
                                        No store leaks or register mismatches detected.
                                    </CardContent>
                                </Card>
                            )}
                        </div>
                    )}

                    {/* TAB: PROACTIVE IDEAS */}
                    {tab === 'ideas' && (
                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <p className="text-xs text-muted-foreground">
                                    Brand-new items & ideas your shop has never stocked before.
                                </p>
                                <Button size="sm" onClick={() => void handleRefreshIdeas()} disabled={refreshingIdeas}>
                                    <TrendingUp className="h-3.5 w-3.5 mr-1.5" />
                                    {refreshingIdeas ? 'Thinking...' : 'Fresh Ideas'}
                                </Button>
                            </div>
                            {(report.proactiveIdeas || []).map((idea: any) => (
                                <Card key={idea.id} className={cn(idea.status === 'DISMISSED' && 'opacity-60')}>
                                    <CardContent className="p-4 space-y-2.5">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Badge variant="secondary" className="text-[10px]">{idea.source.replace(/_/g, ' ')}</Badge>
                                            {idea.neverStockedBefore && (
                                                <Badge className="text-[10px] bg-emerald-600">NEVER STOCKED</Badge>
                                            )}
                                            {idea.status !== 'NEW' && (
                                                <Badge variant="outline" className="text-[10px]">{idea.status}</Badge>
                                            )}
                                        </div>
                                        <p className="text-sm font-bold">{idea.title}</p>
                                        <p className="text-xs text-muted-foreground">{idea.whyNow}</p>
                                        <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded-lg text-xs">
                                            <div>
                                                <span className="text-muted-foreground block">Trial Budget</span>
                                                <strong>{fmtRs(idea.estimatedBudgetPaise)} ({idea.suggestedTrialQty} pcs)</strong>
                                            </div>
                                            <div>
                                                <span className="text-muted-foreground block">Sell Price Range</span>
                                                <strong>{idea.suggestedPriceRangeRupees} (~{idea.expectedMarginPercent}% margin)</strong>
                                            </div>
                                        </div>
                                        <div className="flex gap-2">
                                            {idea.status !== 'SAVED' && (
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        void mobileManagerService
                                                            .submitAction({ type: 'SET_IDEA_STATUS', ideaId: idea.id, status: 'SAVED', ideaSnapshot: idea })
                                                            .then(() => {
                                                                toast.success('Idea saved');
                                                                void loadOverview();
                                                            })
                                                    }
                                                >
                                                    Save Idea
                                                </Button>
                                            )}
                                            {idea.status !== 'DISMISSED' && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() =>
                                                        void mobileManagerService
                                                            .submitAction({ type: 'SET_IDEA_STATUS', ideaId: idea.id, status: 'DISMISSED', ideaSnapshot: idea })
                                                            .then(() => {
                                                                toast.success('Dismissed');
                                                                void loadOverview();
                                                            })
                                                    }
                                                >
                                                    Dismiss
                                                </Button>
                                            )}
                                        </div>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    )}

                    {/* TAB: ASK AI CHAT */}
                    {tab === 'chat' && (
                        <Card>
                            <CardHeader className="pb-2">
                                <CardTitle className="text-base flex items-center gap-2">
                                    <Bot className="h-4 w-4 text-primary" />
                                    Ask Your Store Manager
                                </CardTitle>
                                <CardDescription className="text-xs">
                                    {report.aiStatus?.geminiConfigured
                                        ? 'Gemini AI + exact store numbers'
                                        : 'Offline store rules (add Gemini key in Guardrails for conversational AI)'}
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                <div className="flex flex-wrap gap-1.5">
                                    {QUICK_QUESTIONS.map((q) => (
                                        <button
                                            key={q}
                                            type="button"
                                            onClick={() => void handleAsk(q)}
                                            className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                                        >
                                            {q}
                                        </button>
                                    ))}
                                </div>

                                <div className="space-y-2.5 max-h-[360px] overflow-y-auto border rounded-xl p-3 bg-slate-50/60">
                                    {messages.length === 0 ? (
                                        <p className="text-xs text-muted-foreground text-center py-8">
                                            Tap a quick question above or ask anything about your shop.
                                        </p>
                                    ) : (
                                        messages.map((m) => (
                                            <div key={m.id} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                                                <div
                                                    className={cn(
                                                        'max-w-[88%] rounded-2xl px-3 py-2 text-xs whitespace-pre-line',
                                                        m.role === 'user'
                                                            ? 'bg-primary text-primary-foreground'
                                                            : 'bg-white border text-slate-800'
                                                    )}
                                                >
                                                    {m.text}
                                                </div>
                                            </div>
                                        ))
                                    )}
                                    {asking && <p className="text-xs text-muted-foreground">Thinking...</p>}
                                </div>

                                <form
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        void handleAsk();
                                    }}
                                    className="flex gap-2"
                                >
                                    <Input
                                        value={question}
                                        onChange={(e) => setQuestion(e.target.value)}
                                        placeholder="Ask your store manager..."
                                        className="text-sm"
                                        disabled={asking}
                                    />
                                    <Button type="submit" disabled={asking || !question.trim()}>
                                        <Send className="h-4 w-4" />
                                    </Button>
                                </form>
                            </CardContent>
                        </Card>
                    )}
                </>
            )}

            {/* Discount Simulator Dialog */}
            <Dialog open={Boolean(simItem)} onOpenChange={(open) => !open && setSimItem(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Safe Discount Simulator</DialogTitle>
                        <DialogDescription>
                            {simItem?.name} {simItem?.size ? `(${simItem.size})` : ''} · Current {fmtRs(simItem?.currentSellingPaise)}
                        </DialogDescription>
                    </DialogHeader>
                    {simItem && (
                        <div className="space-y-4">
                            <div className="flex items-center justify-between text-sm font-semibold">
                                <span>Discount: {simPct}%</span>
                                <span className="text-primary">New Price: ₹{simPriceRupees}</span>
                            </div>
                            <input
                                type="range"
                                min={0}
                                max={50}
                                value={simPct}
                                onChange={(e) => setSimPct(Number(e.target.value))}
                                className="w-full"
                            />
                            <div
                                className={cn(
                                    'p-3 rounded-xl border text-xs flex items-start gap-2',
                                    simSafe ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'
                                )}
                            >
                                {simSafe ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                                <span>
                                    {simItem.floorPricePaise != null
                                        ? simSafe
                                            ? `Safe! Above your floor price of ${fmtRs(simItem.floorPricePaise)}.`
                                            : `Warning: Below your safe floor price of ${fmtRs(simItem.floorPricePaise)}.`
                                        : 'Cost/floor data missing — verify on Shop PC.'}
                                </span>
                            </div>
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setSimItem(null)}>Cancel</Button>
                        <Button
                            disabled={!simItem || !simSafe}
                            onClick={() => {
                                if (!simItem) return;
                                setConfirmTarget({
                                    title: 'Approve Clearance Price for Shop PC',
                                    description: `Queue Shop PC to update "${simItem.name}${simItem.size ? ` (${simItem.size})` : ''}" to ₹${simPriceRupees} (${simPct}% off)?`,
                                    confirmLabel: `Approve ₹${simPriceRupees}`,
                                    payload: {
                                        type: 'APPLY_SAFE_PRICE',
                                        variantId: simItem.variantId,
                                        newSellingPriceRupees: simPriceRupees,
                                        reason: `${simPct}% mobile clearance approval`,
                                    },
                                });
                            }}
                        >
                            Approve ₹{simPriceRupees}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Guardrails Settings Dialog */}
            <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>AI Manager Guardrails</DialogTitle>
                        <DialogDescription>Configure margin protection and stock thresholds.</DialogDescription>
                    </DialogHeader>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                            <label className="font-semibold block mb-1">Min Margin %</label>
                            <Input
                                type="number"
                                placeholder="0"
                                value={Number.isNaN(cfgForm.minGrossMarginPercent) ? '' : cfgForm.minGrossMarginPercent}
                                onChange={(e) => setCfgForm((p) => ({ ...p, minGrossMarginPercent: e.target.value === '' ? NaN : Number(e.target.value) }))}
                                onBlur={() => { if (Number.isNaN(cfgForm.minGrossMarginPercent)) setCfgForm((p) => ({ ...p, minGrossMarginPercent: 0 })); }}
                            />
                        </div>
                        <div>
                            <label className="font-semibold block mb-1">Dead Stock Days</label>
                            <Input
                                type="number"
                                placeholder="0"
                                value={Number.isNaN(cfgForm.deadStockDays) ? '' : cfgForm.deadStockDays}
                                onChange={(e) => setCfgForm((p) => ({ ...p, deadStockDays: e.target.value === '' ? NaN : Number(e.target.value) }))}
                                onBlur={() => { if (Number.isNaN(cfgForm.deadStockDays)) setCfgForm((p) => ({ ...p, deadStockDays: 0 })); }}
                            />
                        </div>
                        <div>
                            <label className="font-semibold block mb-1">Lead Time (Days)</label>
                            <Input
                                type="number"
                                placeholder="0"
                                value={Number.isNaN(cfgForm.leadTimeDays) ? '' : cfgForm.leadTimeDays}
                                onChange={(e) => setCfgForm((p) => ({ ...p, leadTimeDays: e.target.value === '' ? NaN : Number(e.target.value) }))}
                                onBlur={() => { if (Number.isNaN(cfgForm.leadTimeDays)) setCfgForm((p) => ({ ...p, leadTimeDays: 0 })); }}
                            />
                        </div>
                        <div>
                            <label className="font-semibold block mb-1">Buffer (Days)</label>
                            <Input
                                type="number"
                                placeholder="1"
                                value={Number.isNaN(cfgForm.bufferDays) ? '' : cfgForm.bufferDays}
                                onChange={(e) => setCfgForm((p) => ({ ...p, bufferDays: e.target.value === '' ? NaN : Number(e.target.value) }))}
                                onBlur={() => { if (Number.isNaN(cfgForm.bufferDays)) setCfgForm((p) => ({ ...p, bufferDays: 1 })); }}
                            />
                        </div>
                        <div className="col-span-2">
                            <label className="font-semibold block mb-1">Gemini API Key (Optional)</label>
                            <Input
                                type="password"
                                value={cfgForm.geminiApiKey}
                                onChange={(e) => setCfgForm((p) => ({ ...p, geminiApiKey: e.target.value }))}
                                placeholder="Leave blank to keep existing"
                            />
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button>
                        <Button onClick={() => void handleSaveSettings()} disabled={savingCfg}>
                            {savingCfg ? 'Saving...' : 'Save'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Generic Action Confirmation Dialog */}
            <Dialog open={Boolean(confirmTarget)} onOpenChange={(open) => !open && setConfirmTarget(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{confirmTarget?.title}</DialogTitle>
                        <DialogDescription>{confirmTarget?.description}</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirmTarget(null)} disabled={submittingAction}>
                            Cancel
                        </Button>
                        <Button
                            variant={confirmTarget?.variant === 'destructive' ? 'destructive' : 'default'}
                            onClick={() => void runConfirmedAction()}
                            disabled={submittingAction}
                        >
                            {submittingAction ? 'Sending...' : confirmTarget?.confirmLabel || 'Confirm'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Connect Phone AI App via MCP Dialog */}
            <Dialog open={mcpOpen} onOpenChange={setMcpOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Connect Phone AI App (MCP)</DialogTitle>
                        <DialogDescription>
                            Connect Claude, ChatGPT, or any MCP client on your phone directly to your live Zain POS store data — no Gemini API key needed.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3 text-xs">
                        {mcpInfo && (
                            <>
                                <div>
                                    <label className="font-semibold block mb-1">Primary MCP Server URL (Streamable HTTP + OAuth)</label>
                                    <div className="flex gap-2">
                                        <Input readOnly value={mcpInfo.mcpUrl} className="font-mono text-xs" />
                                        <Button size="sm" variant="outline" onClick={() => void copyVal(mcpInfo.mcpUrl, 'MCP URL')}>
                                            <Copy className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                </div>
                                <div>
                                    <label className="font-semibold block mb-1">Legacy SSE URL (if needed)</label>
                                    <div className="flex gap-2">
                                        <Input readOnly value={mcpInfo.sseUrl} className="font-mono text-xs" />
                                        <Button size="sm" variant="outline" onClick={() => void copyVal(mcpInfo.sseUrl, 'SSE URL')}>
                                            <Copy className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                </div>
                            </>
                        )}
                        <div className="p-3 rounded-xl bg-slate-50 border space-y-1.5 text-slate-700">
                            <p className="font-bold text-slate-900">Quick Setup in Claude / ChatGPT:</p>
                            <p>1. Open <strong>Connectors / Apps → Add Custom Connector</strong>.</p>
                            <p>2. Paste the <strong>Primary MCP Server URL</strong> above.</p>
                            <p>3. Sign in with your normal Zain POS username &amp; password when asked.</p>
                        </div>
                        <div className="border-t pt-3 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="font-semibold">Optional Personal Bearer Token (for header-auth apps)</span>
                                <Button size="sm" variant="outline" onClick={() => void generateToken()} disabled={mintingToken}>
                                    {mintingToken ? 'Generating...' : 'Generate Token'}
                                </Button>
                            </div>
                            {mcpToken && (
                                <div className="flex gap-2">
                                    <Input readOnly value={mcpToken} className="font-mono text-xs" />
                                    <Button size="sm" variant="outline" onClick={() => void copyVal(mcpToken, 'MCP Token')}>
                                        <Copy className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            )}
                            <div className="pt-2 border-t flex items-center justify-between gap-2">
                                <span className="text-[11px] text-slate-600">
                                    Lost a phone or rotated access? Revoke all issued MCP &amp; AI sessions immediately.
                                </span>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-rose-700 border-rose-200 hover:bg-rose-50 shrink-0"
                                    onClick={() => setConfirmRevokeOpen(true)}
                                    disabled={revokingSessions}
                                >
                                    Revoke All AI Sessions
                                </Button>
                            </div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button onClick={() => setMcpOpen(false)}>Done</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Confirm Revoke All AI Sessions Modal */}
            <Dialog open={confirmRevokeOpen} onOpenChange={setConfirmRevokeOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Revoke All AI &amp; MCP Sessions?</DialogTitle>
                        <DialogDescription>
                            This will immediately disconnect all existing Claude / ChatGPT Phone AI connections and personal Bearer tokens. You can reconnect anytime by signing in again.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirmRevokeOpen(false)} disabled={revokingSessions}>
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => void handleRevokeAiSessions()}
                            disabled={revokingSessions}
                        >
                            {revokingSessions ? 'Revoking...' : 'Confirm Revoke'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
