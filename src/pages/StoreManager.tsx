import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
    AlertTriangle,
    Archive,
    ArrowRight,
    Ban,
    BarChart3,
    Briefcase,
    CheckCircle2,
    Clock,
    Cloud,
    Compass,
    Lightbulb,
    Megaphone,
    Package,
    Percent,
    Plus,
    RefreshCw,
    Search,
    ShieldCheck,
    SlidersHorizontal,
    Smartphone,
    TrendingUp,
} from 'lucide-react';
import {
    Bar,
    BarChart,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { useAuthStore } from '../store/authStore';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { showToast } from '../components/ui/Toast';
import { DiscountSimulatorModal } from '../components/manager/DiscountSimulatorModal';
import { ManagerChatPanel } from '../components/manager/ManagerChatPanel';
import { ManagerSettingsModal } from '../components/manager/ManagerSettingsModal';
import { McpConnectModal } from '../components/manager/McpConnectModal';
import type {
    ManagerChatMessage,
    ManagerConfig,
    ManagerPriorityAction,
    ProactiveIdea,
    SafeDiscountPlan,
    SlowOrStopItem,
    StoreManagerReport,
} from '../types/manager';
import { DEFAULT_MANAGER_CONFIG } from '../types/manager';
import { usePersistedState, useRestoreScroll } from '../lib/pageState';

type ManagerTab = 'today' | 'restock' | 'stop' | 'health' | 'ideas';

const fmtRs = (paise: number | null) =>
    paise === null
        ? 'Unavailable'
        : `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

export const StoreManager: React.FC = () => {
    const user = useAuthStore((s) => s.user);
    const navigate = useNavigate();
    const allowed = !!user && user.isActive !== false && (user.role === 'ADMIN' || Boolean(user.permViewInsights));
    const canManageProducts = user?.role === 'ADMIN' || Boolean(user?.permManageProducts);
    const canBuildPurchase = user?.role === 'ADMIN' || (Boolean(user?.permManageInventory) && Boolean(user?.permViewCostPrice));
    const canEditSettings = user?.role === 'ADMIN' || Boolean(user?.permEditSettings);

    const [report, setReport] = useState<StoreManagerReport | null>(null);
    const [configState, setConfigState] = useState<ManagerConfig & { hasGeminiKey?: boolean; maskedGeminiKey?: string }>(
        DEFAULT_MANAGER_CONFIG
    );
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = usePersistedState<ManagerTab>('store-manager', 'activeTab', 'today');
    const [search, setSearch] = usePersistedState('store-manager', 'search', '');
    const [stopFilter, setStopFilter] = usePersistedState<'ALL' | 'DEAD_STOCK' | 'BROKEN_SIZE_RUN' | 'HIGH_RETURNS' | 'SAFE_DISCOUNT'>('store-manager', 'stopFilter', 'ALL');
    const [selectedRestockIds, setSelectedRestockIds] = useState<Set<string>>(new Set());

    // Modals & action state
    const [simPlan, setSimPlan] = useState<SafeDiscountPlan | null>(null);
    const [stopTarget, setStopTarget] = useState<SlowOrStopItem | null>(null);
    const [stopping, setStopping] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [mcpModalOpen, setMcpModalOpen] = useState(false);
    const [refreshingIdeas, setRefreshingIdeas] = useState(false);
    const [syncingMobile, setSyncingMobile] = useState(false);
    const [busyAction, setBusyAction] = useState(false);

    // Chat state
    const [chatMessages, setChatMessages] = usePersistedState<ManagerChatMessage[]>('store-manager', 'chatMessages', []);
    const [asking, setAsking] = useState(false);
    useRestoreScroll(!loading && Boolean(report));

    const loadAll = async () => {
        if (!allowed) return;
        setLoading(true);
        setError('');
        try {
            if (!window.electronAPI?.manager) {
                throw new Error('Restart the updated desktop POS or web preview to load AI Store Manager.');
            }
            const [repRes, cfgRes] = await Promise.all([
                window.electronAPI.manager.getReport(),
                window.electronAPI.manager.getConfig(),
            ]);
            if (!repRes.success || !repRes.data) {
                throw new Error(repRes.error || 'Could not load AI Store Manager report.');
            }
            setReport(repRes.data);
            setSelectedRestockIds(new Set(repRes.data.restockPlan.slice(0, 8).map((r) => r.variantId)));
            if (cfgRes.success && cfgRes.data) {
                setConfigState(cfgRes.data);
            }
        } catch (err) {
            setError((err as Error).message || 'Failed to load AI Store Manager.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void loadAll();
    }, [allowed, user?.id]);

    const filteredRestock = useMemo(() => {
        if (!report) return [];
        const q = search.trim().toLowerCase();
        return report.restockPlan.filter((r) =>
            !q ? true : `${r.name} ${r.category} ${r.barcode} ${r.size || ''} ${r.lastSupplier || ''}`.toLowerCase().includes(q)
        );
    }, [report, search]);

    const filteredStop = useMemo(() => {
        if (!report) return [];
        const q = search.trim().toLowerCase();
        return report.stopAndClearance.filter((item) => {
            if (stopFilter === 'SAFE_DISCOUNT' && !item.safeDiscount?.canDiscountSafely) return false;
            if (
                stopFilter !== 'ALL' &&
                stopFilter !== 'SAFE_DISCOUNT' &&
                item.issueType !== stopFilter
            ) {
                return false;
            }
            if (!q) return true;
            return `${item.name} ${item.category} ${item.barcode} ${item.size || ''}`.toLowerCase().includes(q);
        });
    }, [report, search, stopFilter]);

    if (!allowed) return <Navigate to="/pos" replace />;

    const handleApplySafePrice = async (args: {
        variantId: string;
        newSellingPriceRupees: number;
        allowBelowFloorOverride: boolean;
        reason: string;
    }) => {
        const res = await window.electronAPI.manager.applyAction({
            type: 'APPLY_SAFE_PRICE',
            ...args,
        });
        if (!res.success) {
            showToast(res.error || 'Could not update selling price.', 'error');
            throw new Error(res.error);
        }
        showToast(res.message, 'success');
        await loadAll();
    };

    const handleDeactivateVariant = async () => {
        if (!stopTarget) return;
        setStopping(true);
        try {
            const res = await window.electronAPI.manager.applyAction({
                type: 'DEACTIVATE_VARIANT',
                variantId: stopTarget.variantId,
                reason: stopTarget.reason,
            });
            if (!res.success) {
                showToast(res.error || 'Could not deactivate item.', 'error');
                return;
            }
            showToast(res.message, 'success');
            setStopTarget(null);
            await loadAll();
        } finally {
            setStopping(false);
        }
    };

    const handleCreatePurchaseDraft = async (variantIds: string[]) => {
        if (!canBuildPurchase) {
            showToast('Inventory and cost-price permissions are required to prepare Purchase Orders.', 'warning');
            return;
        }
        if (!variantIds.length) {
            showToast('Select at least one restock item first.', 'warning');
            return;
        }
        setBusyAction(true);
        try {
            const res = await window.electronAPI.manager.applyAction({
                type: 'BUILD_PURCHASE_DRAFT',
                variantIds,
            });
            if (!res.success || !res.purchaseDraft) {
                showToast(res.error || 'Could not build purchase draft.', 'error');
                return;
            }
            localStorage.setItem(`purchase-draft-v1:${user.id}`, JSON.stringify(res.purchaseDraft));
            showToast(res.message, 'success');
            navigate('/purchases?from=manager');
        } finally {
            setBusyAction(false);
        }
    };

    const handleLaunchClearanceCampaign = async (item: SlowOrStopItem) => {
        if (!canEditSettings) {
            showToast('Marketing permission is required to launch clearance promos.', 'warning');
            return;
        }
        setBusyAction(true);
        try {
            const res = await window.electronAPI.manager.applyAction({
                type: 'BUILD_CLEARANCE_CAMPAIGN',
                variantIds: [item.variantId],
                discountPercent: item.safeDiscount?.recommendedDiscountPercent || undefined,
                channel: 'WHATSAPP',
            });
            if (!res.success || !res.campaignDraft) {
                showToast(res.error || 'Could not prepare clearance campaign.', 'error');
                return;
            }
            localStorage.setItem(`manager-clearance-draft-v1:${user.id}`, JSON.stringify(res.campaignDraft));
            showToast(res.message, 'success');
            navigate('/campaigns?from=manager');
        } finally {
            setBusyAction(false);
        }
    };

    const handleIdeaAction = async (idea: ProactiveIdea, action: 'SAVED' | 'DISMISSED' | 'TRIAL') => {
        if (action === 'TRIAL') {
            if (!canManageProducts) {
                showToast('Product management permission is required to add new products.', 'warning');
                return;
            }
            const res = await window.electronAPI.manager.applyAction({
                type: 'PREPARE_NEW_ITEM_TEMPLATE',
                ideaId: idea.id,
                ideaSnapshot: idea,
            });
            if (!res.success || !res.newProductDraft) {
                showToast(res.error || 'Could not prepare new item template.', 'error');
                return;
            }
            localStorage.setItem(`manager-new-product-draft-v1:${user.id}`, JSON.stringify(res.newProductDraft));
            showToast(res.message, 'success');
            navigate('/products?from=manager');
            return;
        }

        const res = await window.electronAPI.manager.applyAction({
            type: 'SET_IDEA_STATUS',
            ideaId: idea.id,
            status: action,
            ideaSnapshot: idea,
        });
        if (!res.success) {
            showToast(res.error || 'Could not update idea.', 'error');
            return;
        }
        showToast(res.message, 'success');
        await loadAll();
    };

    const handleRefreshIdeas = async () => {
        setRefreshingIdeas(true);
        try {
            const res = await window.electronAPI.manager.refreshIdeas();
            if (!res.success) {
                showToast(res.error || 'Could not refresh ideas.', 'error');
                return;
            }
            showToast('Store ideas refreshed!', 'success');
            await loadAll();
        } finally {
            setRefreshingIdeas(false);
        }
    };

    const handleSyncMobile = async () => {
        setSyncingMobile(true);
        try {
            const res = await window.electronAPI.manager.syncMobileDirectives();
            if (!res.success) {
                showToast(res.error || 'Could not sync with Mobile Dashboard.', 'warning');
                return;
            }
            const applied = Number(res.data?.appliedDirectives || 0);
            showToast(
                applied > 0
                    ? `Synced report to phone and applied ${applied} mobile approval(s).`
                    : 'AI Store Manager snapshot synced to your Mobile Dashboard.',
                'success'
            );
            await loadAll();
        } finally {
            setSyncingMobile(false);
        }
    };

    const handlePriorityClick = (act: ManagerPriorityAction) => {
        if (act.kind === 'RESTOCK_BATCH') {
            if (canBuildPurchase && Array.isArray(act.payload?.variantIds)) {
                void handleCreatePurchaseDraft(act.payload.variantIds);
            } else {
                setActiveTab('restock');
            }
            return;
        }
        if (act.kind === 'APPLY_CLEARANCE_DISCOUNT') {
            const match = report?.safeDiscounts.find((d) => d.variantId === act.payload?.variantId);
            if (match && canManageProducts) {
                setSimPlan(match);
            } else {
                setActiveTab('stop');
            }
            return;
        }
        if (act.kind === 'STOP_DEAD_ITEM') {
            const match = report?.stopAndClearance.find((s) => s.variantId === act.payload?.variantId);
            if (match && canManageProducts) {
                setStopTarget(match);
            } else {
                setActiveTab('stop');
            }
            return;
        }
        if (act.kind === 'FIX_STORE_LEAK' && act.deepLink) {
            navigate(act.deepLink);
            return;
        }
        if (act.kind === 'TRY_NEW_IDEA') {
            setActiveTab('ideas');
        }
    };

    const handleAskQuestion = async (question: string) => {
        const userMsg: ManagerChatMessage = {
            id: `u-${Date.now()}`,
            role: 'user',
            text: question,
            createdAt: new Date().toISOString(),
        };
        const nextHistory = [...chatMessages, userMsg];
        setChatMessages(nextHistory);
        setAsking(true);
        try {
            const res = await window.electronAPI.manager.ask({ question, history: nextHistory });
            if (!res.success || !res.data) {
                throw new Error(res.error || 'AI Manager could not reply.');
            }
            setChatMessages((prev) => [
                ...prev,
                {
                    id: `m-${Date.now()}`,
                    role: 'manager',
                    text: res.data!.text,
                    mode: res.data!.mode,
                    highlights: res.data!.highlights,
                    createdAt: new Date().toISOString(),
                },
            ]);
        } catch (err) {
            showToast((err as Error).message, 'error');
        } finally {
            setAsking(false);
        }
    };

    const handleSaveConfig = async (next: Partial<ManagerConfig>) => {
        const res = await window.electronAPI.manager.saveConfig(next);
        if (!res.success || !res.data) {
            showToast(res.error || 'Could not save guardrails.', 'error');
            return;
        }
        setConfigState(res.data);
        showToast('AI Manager guardrails saved.', 'success');
        await loadAll();
    };

    const toggleRestockId = (id: string) => {
        setSelectedRestockIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    return (
        <div className="space-y-6 pb-12 text-gray-800 dark:text-gray-100">
            {/* Header Bar */}
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-primary-50 dark:bg-primary-950/40 text-primary-600 border border-primary-100 dark:border-primary-900/40">
                        <Briefcase className="w-6 h-6" />
                    </div>
                    <div>
                        <h1 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                            AI Store Manager
                            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Full Store Brain
                            </span>
                        </h1>
                        <p className="text-xs text-gray-500">
                            {report
                                ? `Records through ${report.throughDate} · ${report.sourceNote}`
                                : 'Turning all your POS data into clear daily decisions.'}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setMcpModalOpen(true)}
                    >
                        <Smartphone className="w-4 h-4 mr-1.5" />
                        Connect Phone AI (MCP)
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        disabled={syncingMobile || loading}
                        onClick={() => void handleSyncMobile()}
                    >
                        <Cloud className="w-4 h-4 mr-1.5" />
                        {syncingMobile ? 'Syncing...' : 'Sync Phone'}
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        disabled={loading}
                        onClick={() => setSettingsOpen(true)}
                    >
                        <SlidersHorizontal className="w-4 h-4 mr-1.5" />
                        Guardrails
                    </Button>
                    <Button
                        variant="primary"
                        size="sm"
                        disabled={loading}
                        onClick={() => void loadAll()}
                    >
                        <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
                        Refresh
                    </Button>
                </div>
            </header>

            {error ? (
                <div className="card p-6 border border-red-200 bg-red-50 text-red-800 rounded-2xl flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                        <p className="font-semibold">Could not load AI Store Manager</p>
                        <p className="text-sm mt-1">{error}</p>
                        <button onClick={() => void loadAll()} className="text-xs underline font-semibold mt-2">
                            Try again
                        </button>
                    </div>
                </div>
            ) : loading || !report ? (
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-28 rounded-2xl bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border animate-pulse" />
                    ))}
                </div>
            ) : (
                <>
                    {/* Daily Plain-English Brief Banner */}
                    <div className="rounded-2xl p-5 bg-gradient-to-r from-primary-50 to-indigo-50/50 dark:from-primary-950/30 dark:to-indigo-950/20 border border-primary-100 dark:border-primary-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-start gap-3">
                            <Compass className="w-6 h-6 text-primary-600 shrink-0 mt-0.5" />
                            <div>
                                <p className="text-xs font-bold uppercase tracking-wider text-primary-700 dark:text-primary-300">
                                    Manager’s Daily Direction
                                </p>
                                <p className="text-base font-semibold text-gray-900 dark:text-white mt-0.5">
                                    {report.headlineBrief}
                                </p>
                            </div>
                        </div>
                        <Link
                            to="/forecasting"
                            className="btn btn-outline btn-sm text-xs shrink-0 flex items-center gap-1.5"
                        >
                            <span>6-Month Sales Forecast</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                    </div>

                    {/* 4 Hero KPI Cards */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="card !p-4 rounded-xl bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border">
                            <p className="text-xs font-semibold text-gray-500 uppercase">Items to Restock</p>
                            <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
                                {report.kpis.totalRestockItems}
                            </p>
                            <p className="text-xs text-gray-500 mt-1">
                                {report.costAccessGranted
                                    ? `Est. budget ${fmtRs(report.kpis.estimatedRestockBudgetPaise)}`
                                    : 'Fast movers running low'}
                            </p>
                        </div>

                        <div className="card !p-4 rounded-xl bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border">
                            <p className="text-xs font-semibold text-gray-500 uppercase">Slow / Dead Stock</p>
                            <p className="text-2xl font-bold text-amber-600 mt-1">
                                {report.kpis.deadOrSlowCount}
                            </p>
                            <p className="text-xs text-gray-500 mt-1">
                                {report.costAccessGranted
                                    ? `Cash stuck: ${fmtRs(report.kpis.cashLockedInSlowStockPaise)}`
                                    : `${report.config.slowStockDays}+ days stagnant`}
                            </p>
                        </div>

                        <div className="card !p-4 rounded-xl bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border">
                            <p className="text-xs font-semibold text-gray-500 uppercase">Safe Discount Potential</p>
                            <p className="text-2xl font-bold text-emerald-600 mt-1">
                                {fmtRs(report.kpis.cashUnlockPotentialPaise)}
                            </p>
                            <p className="text-xs text-gray-500 mt-1">
                                {report.kpis.safeDiscountCandidates} item(s) safe above {report.config.minGrossMarginPercent}% margin
                            </p>
                        </div>

                        <div className="card !p-4 rounded-xl bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border">
                            <p className="text-xs font-semibold text-gray-500 uppercase">Fixes & New Ideas</p>
                            <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">
                                {report.storeHealth.length} leaks · {report.kpis.proactiveIdeasCount} ideas
                            </p>
                            <p className="text-xs text-gray-500 mt-1">
                                {report.kpis.highSeverityLeaks} urgent leak(s) to fix
                            </p>
                        </div>
                    </div>

                    {/* Main Split: 8-col Action Workspace + 4-col Sticky Ask Manager Chat */}
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                        <div className="xl:col-span-8 space-y-5">
                            {/* Tab Switcher */}
                            <div className="flex flex-wrap gap-2 bg-white dark:bg-dark-card p-2 rounded-2xl border border-gray-200 dark:border-dark-border">
                                {([
                                    { id: 'today', label: "Today's Plan", icon: Compass },
                                    { id: 'restock', label: `What to Stock (${report.restockPlan.length})`, icon: Package },
                                    { id: 'stop', label: `Stop & Discounts (${report.stopAndClearance.length})`, icon: Percent },
                                    { id: 'health', label: `Store Fixes (${report.storeHealth.length})`, icon: ShieldCheck },
                                    { id: 'ideas', label: `New Ideas (${report.kpis.proactiveIdeasCount})`, icon: Lightbulb },
                                ] as const).map((t) => {
                                    const Icon = t.icon;
                                    const active = activeTab === t.id;
                                    return (
                                        <button
                                            key={t.id}
                                            type="button"
                                            onClick={() => setActiveTab(t.id)}
                                            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                                                active
                                                    ? 'bg-primary-600 text-white shadow-xs'
                                                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-dark-bg'
                                            }`}
                                        >
                                            <Icon className="w-4 h-4" />
                                            <span>{t.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* TAB 1: TODAY'S TOP PLAN */}
                            {activeTab === 'today' && (
                                <div className="space-y-4">
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-4">
                                        <h2 className="font-bold text-base text-gray-900 dark:text-white flex items-center gap-2">
                                            <CheckCircle2 className="w-5 h-5 text-primary-600" />
                                            Top Actions To Take Right Now
                                        </h2>
                                        {report.topActions.length === 0 ? (
                                            <p className="text-sm text-gray-500">
                                                Everything looks steady right now! Explore the New Ideas tab to test fresh items.
                                            </p>
                                        ) : (
                                            <div className="space-y-3">
                                                {report.topActions.map((act) => (
                                                    <div
                                                        key={act.id}
                                                        className="p-4 rounded-xl border border-gray-200 dark:border-dark-border bg-gray-50/60 dark:bg-dark-bg/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                                                    >
                                                        <div className="space-y-1">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <span className="w-6 h-6 rounded-full bg-primary-600 text-white text-xs font-bold flex items-center justify-center">
                                                                    {act.rank}
                                                                </span>
                                                                <span
                                                                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                                                        act.urgency === 'TODAY'
                                                                            ? 'bg-red-100 text-red-700'
                                                                            : act.urgency === 'THIS_WEEK'
                                                                            ? 'bg-amber-100 text-amber-800'
                                                                            : 'bg-emerald-100 text-emerald-800'
                                                                    }`}
                                                                >
                                                                    {act.urgency.replace('_', ' ')}
                                                                </span>
                                                                <span className="text-xs font-semibold text-primary-700 dark:text-primary-300">
                                                                    {act.impactLabel}
                                                                </span>
                                                            </div>
                                                            <h3 className="font-bold text-sm text-gray-900 dark:text-white">
                                                                {act.title}
                                                            </h3>
                                                            <p className="text-xs text-gray-600 dark:text-gray-400">
                                                                {act.whyItMatters}
                                                            </p>
                                                        </div>
                                                        <Button
                                                            variant="primary"
                                                            size="sm"
                                                            disabled={busyAction}
                                                            onClick={() => handlePriorityClick(act)}
                                                            className="shrink-0"
                                                        >
                                                            {act.actionLabel}
                                                        </Button>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {/* Shop Rhythm Quick Card */}
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-3">
                                        <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                                            <Clock className="w-4 h-4 text-primary-600" />
                                            Store Timing & Money Snapshot (Last 60 Days)
                                        </h3>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                            <div className="p-3 rounded-xl bg-gray-50 dark:bg-dark-bg">
                                                <span className="text-gray-500 block">Busiest Day</span>
                                                <strong className="text-sm">{report.peakTiming.bestWeekday || 'N/A'}</strong>
                                            </div>
                                            <div className="p-3 rounded-xl bg-gray-50 dark:bg-dark-bg">
                                                <span className="text-gray-500 block">Rush Hour</span>
                                                <strong className="text-sm">{report.peakTiming.peakHourWindow || 'N/A'}</strong>
                                            </div>
                                            <div className="p-3 rounded-xl bg-gray-50 dark:bg-dark-bg">
                                                <span className="text-gray-500 block">Average Bill</span>
                                                <strong className="text-sm">{fmtRs(report.peakTiming.avgBillPaise)}</strong>
                                            </div>
                                            <div className="p-3 rounded-xl bg-gray-50 dark:bg-dark-bg">
                                                <span className="text-gray-500 block">UPI / Cash Mix</span>
                                                <strong className="text-sm">
                                                    {report.peakTiming.upiSharePercent !== null
                                                        ? `${report.peakTiming.upiSharePercent}% UPI / ${report.peakTiming.cashSharePercent}% Cash`
                                                        : 'N/A'}
                                                </strong>
                                            </div>
                                        </div>
                                        {report.peakTiming.operationalAdvice.map((tip, idx) => (
                                            <p key={idx} className="text-xs text-gray-600 dark:text-gray-400">
                                                • {tip}
                                            </p>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* TAB 2: RESTOCK & PURCHASE BUDGET */}
                            {activeTab === 'restock' && (
                                <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-4">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <h2 className="font-bold text-base text-gray-900 dark:text-white">
                                                What to Restock & Order Quantities
                                            </h2>
                                            <p className="text-xs text-gray-500">
                                                Covers {report.config.leadTimeDays} lead days + {report.config.bufferDays} buffer days based on recent net sales.
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <div className="relative">
                                                <input
                                                    value={search}
                                                    onChange={(e) => setSearch(e.target.value)}
                                                    placeholder="Search item, size, supplier..."
                                                    className="input text-xs py-1.5 pl-8 w-52"
                                                />
                                                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
                                            </div>
                                            <Button
                                                variant="primary"
                                                size="sm"
                                                disabled={busyAction || selectedRestockIds.size === 0}
                                                onClick={() => void handleCreatePurchaseDraft([...selectedRestockIds])}
                                            >
                                                Load {selectedRestockIds.size} into Purchase Draft
                                            </Button>
                                        </div>
                                    </div>

                                    <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-dark-border">
                                        <table className="table w-full text-left text-xs">
                                            <thead>
                                                <tr>
                                                    <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Pick</th>
                                                    <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Item & Size</th>
                                                    <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Stock / Cover</th>
                                                    <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Sold 28d</th>
                                                    <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Order Qty</th>
                                                    {report.costAccessGranted && (
                                                        <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Est. Budget</th>
                                                    )}
                                                    <th className="px-3 py-2.5 bg-gray-50 dark:bg-dark-bg">Status</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-200 dark:divide-dark-border">
                                                {filteredRestock.slice(0, 50).map((r) => (
                                                    <tr key={r.variantId} className="hover:bg-gray-50 dark:hover:bg-dark-bg/40">
                                                        <td className="px-3 py-2.5">
                                                            <input
                                                                type="checkbox"
                                                                checked={selectedRestockIds.has(r.variantId)}
                                                                onChange={() => toggleRestockId(r.variantId)}
                                                            />
                                                        </td>
                                                        <td className="px-3 py-2.5">
                                                            <strong className="text-gray-900 dark:text-white block">
                                                                {r.name} {r.size ? `(${r.size})` : ''}
                                                            </strong>
                                                            <span className="text-[11px] text-gray-500">
                                                                {r.barcode} · {r.category}
                                                                {r.lastSupplier ? ` · Supplier: ${r.lastSupplier}` : ''}
                                                            </span>
                                                        </td>
                                                        <td className="px-3 py-2.5">
                                                            <strong>{r.currentStock} pcs</strong>
                                                            <span className="block text-[11px] text-gray-500">
                                                                {r.daysCover === null ? 'Low' : `${r.daysCover}d left`}
                                                            </span>
                                                        </td>
                                                        <td className="px-3 py-2.5 font-semibold">{r.netUnits28}</td>
                                                        <td className="px-3 py-2.5 font-bold text-primary-600">{r.suggestedQty} pcs</td>
                                                        {report.costAccessGranted && (
                                                            <td className="px-3 py-2.5">
                                                                <strong>{fmtRs(r.estimatedBudgetPaise)}</strong>
                                                                {r.unitCostPaise !== null && (
                                                                    <span className="block text-[11px] text-gray-500">
                                                                        {fmtRs(r.unitCostPaise)}/pc ({r.costSource.replace('_', ' ')})
                                                                    </span>
                                                                )}
                                                            </td>
                                                        )}
                                                        <td className="px-3 py-2.5">
                                                            <span
                                                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                                    r.urgency === 'CRITICAL'
                                                                        ? 'bg-red-100 text-red-700'
                                                                        : r.urgency === 'SOON'
                                                                        ? 'bg-amber-100 text-amber-800'
                                                                        : 'bg-blue-100 text-blue-700'
                                                                }`}
                                                            >
                                                                {r.urgency}
                                                            </span>
                                                            {r.stockTrust === 'LEGACY' && (
                                                                <span className="block text-[10px] text-amber-700 mt-0.5">
                                                                    Audit needed
                                                                </span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))}
                                                {filteredRestock.length === 0 && (
                                                    <tr>
                                                        <td colSpan={7} className="p-6 text-center text-gray-500">
                                                            No restock items match your filter.
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            )}

                            {/* TAB 3: STOP BUYING & SAFE DISCOUNTS */}
                            {activeTab === 'stop' && (
                                <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-4">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <h2 className="font-bold text-base text-gray-900 dark:text-white">
                                                Items to Stop Buying & Safe Discount Guardrails
                                            </h2>
                                            <p className="text-xs text-gray-500">
                                                Every discount recommendation protects landed cost + GST + your {report.config.minGrossMarginPercent}% minimum profit margin.
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            <select
                                                value={stopFilter}
                                                onChange={(e) => setStopFilter(e.target.value as any)}
                                                className="input text-xs py-1.5"
                                            >
                                                <option value="ALL">All Flagged ({report.stopAndClearance.length})</option>
                                                <option value="SAFE_DISCOUNT">Safe to Discount</option>
                                                <option value="DEAD_STOCK">Dead Stock</option>
                                                <option value="BROKEN_SIZE_RUN">Broken Size Runs</option>
                                                <option value="HIGH_RETURNS">High Returns</option>
                                            </select>
                                            <div className="relative">
                                                <input
                                                    value={search}
                                                    onChange={(e) => setSearch(e.target.value)}
                                                    placeholder="Search item..."
                                                    className="input text-xs py-1.5 pl-8 w-44"
                                                />
                                                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2" />
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-3">
                                        {filteredStop.slice(0, 40).map((item) => {
                                            const sd = item.safeDiscount;
                                            return (
                                                <div
                                                    key={item.variantId}
                                                    className="p-4 rounded-xl border border-gray-200 dark:border-dark-border bg-gray-50/60 dark:bg-dark-bg/40 space-y-3"
                                                >
                                                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                                        <div className="space-y-1">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                                                                    {item.issueType.replace(/_/g, ' ')}
                                                                </span>
                                                                <strong className="text-sm text-gray-900 dark:text-white">
                                                                    {item.name} {item.size ? `(${item.size})` : ''}
                                                                </strong>
                                                                <span className="text-xs text-gray-500">{item.barcode}</span>
                                                            </div>
                                                            <p className="text-xs text-gray-600 dark:text-gray-400">{item.reason}</p>
                                                            <div className="flex flex-wrap gap-3 text-xs pt-1">
                                                                <span>Stock: <strong>{item.stock} pcs</strong></span>
                                                                <span>Selling: <strong>{fmtRs(item.sellingPricePaise)}</strong></span>
                                                                {report.costAccessGranted && (
                                                                    <span>Cash Locked: <strong>{fmtRs(item.lockedCashPaise)}</strong></span>
                                                                )}
                                                                {sd?.canDiscountSafely && (
                                                                    <span className="text-emerald-700 font-semibold">
                                                                        Give {sd.recommendedDiscountPercent}% off → {fmtRs(sd.recommendedPricePaise)} (Max safe {sd.maxSafeDiscountPercent}%, floor {fmtRs(sd.floorPricePaise)})
                                                                    </span>
                                                                )}
                                                                {sd && !sd.canDiscountSafely && sd.warning && (
                                                                    <span className="text-amber-700">{sd.warning}</span>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-wrap gap-2 shrink-0">
                                                            {sd && (
                                                                <Button
                                                                    variant="primary"
                                                                    size="sm"
                                                                    disabled={!canManageProducts}
                                                                    onClick={() => setSimPlan(sd)}
                                                                >
                                                                    <Percent className="w-3.5 h-3.5 mr-1" />
                                                                    Discount Price
                                                                </Button>
                                                            )}
                                                            <Button
                                                                variant="secondary"
                                                                size="sm"
                                                                disabled={!canEditSettings || busyAction}
                                                                onClick={() => void handleLaunchClearanceCampaign(item)}
                                                            >
                                                                <Megaphone className="w-3.5 h-3.5 mr-1" />
                                                                Promo
                                                            </Button>
                                                            <Button
                                                                variant="danger"
                                                                size="sm"
                                                                disabled={!canManageProducts}
                                                                onClick={() => setStopTarget(item)}
                                                            >
                                                                <Ban className="w-3.5 h-3.5 mr-1" />
                                                                Stop Item
                                                            </Button>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {filteredStop.length === 0 && (
                                            <p className="text-center text-sm text-gray-500 py-8">
                                                No slow or dead stock matches your filter.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* TAB 4: STORE HEALTH & TIMING */}
                            {activeTab === 'health' && (
                                <div className="space-y-4">
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-4">
                                        <h2 className="font-bold text-base text-gray-900 dark:text-white flex items-center gap-2">
                                            <ShieldCheck className="w-5 h-5 text-primary-600" />
                                            Store Changes & Profit Leaks Detected
                                        </h2>
                                        {report.storeHealth.length === 0 ? (
                                            <p className="text-sm text-emerald-700 bg-emerald-50 p-4 rounded-xl border border-emerald-200">
                                                No profit leaks, unclosed registers, or pricing warnings detected!
                                            </p>
                                        ) : (
                                            <div className="space-y-3">
                                                {report.storeHealth.map((leak) => (
                                                    <div
                                                        key={leak.id}
                                                        className={`p-4 rounded-xl border space-y-2 ${
                                                            leak.severity === 'HIGH'
                                                                ? 'bg-red-50/60 border-red-200'
                                                                : leak.severity === 'MEDIUM'
                                                                ? 'bg-amber-50/60 border-amber-200'
                                                                : 'bg-gray-50 border-gray-200'
                                                        }`}
                                                    >
                                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                                            <div className="flex items-center gap-2">
                                                                <span
                                                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                                                        leak.severity === 'HIGH'
                                                                            ? 'bg-red-600 text-white'
                                                                            : leak.severity === 'MEDIUM'
                                                                            ? 'bg-amber-600 text-white'
                                                                            : 'bg-gray-600 text-white'
                                                                    }`}
                                                                >
                                                                    {leak.severity}
                                                                </span>
                                                                <strong className="text-sm text-gray-900">{leak.title}</strong>
                                                            </div>
                                                            <Link
                                                                to={leak.deepLink}
                                                                className="text-xs font-semibold text-primary-700 hover:underline flex items-center gap-1"
                                                            >
                                                                Open Page <ArrowRight className="w-3.5 h-3.5" />
                                                            </Link>
                                                        </div>
                                                        <p className="text-xs text-gray-700">{leak.plainEnglishSummary}</p>
                                                        {leak.evidence.length > 0 && (
                                                            <ul className="text-[11px] text-gray-600 list-disc list-inside space-y-0.5">
                                                                {leak.evidence.map((e, i) => (
                                                                    <li key={i}>{e}</li>
                                                                ))}
                                                            </ul>
                                                        )}
                                                        <p className="text-xs font-medium text-gray-900">
                                                            Fix: {leak.suggestedFix}
                                                        </p>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {report.peakTiming.weekdayDistribution.length > 0 && (
                                        <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-3">
                                            <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                                                <BarChart3 className="w-4 h-4 text-primary-600" />
                                                Sales by Weekday (Last 60 Days)
                                            </h3>
                                            <div className="h-56 w-full">
                                                <ResponsiveContainer width="100%" height="100%">
                                                    <BarChart
                                                        data={report.peakTiming.weekdayDistribution.map((w) => ({
                                                            weekday: w.weekday.slice(0, 3),
                                                            sales: Math.round(w.revenuePaise / 100),
                                                        }))}
                                                    >
                                                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                                                        <XAxis dataKey="weekday" tick={{ fontSize: 12 }} />
                                                        <YAxis tickFormatter={(v) => `₹${v}`} tick={{ fontSize: 11 }} />
                                                        <Tooltip formatter={(v: any) => [`₹${Number(v).toLocaleString('en-IN')}`, 'Sales']} />
                                                        <Bar dataKey="sales" fill="#2563eb" radius={[6, 6, 0, 0]} />
                                                    </BarChart>
                                                </ResponsiveContainer>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* TAB 5: PROACTIVE NEW IDEAS */}
                            {activeTab === 'ideas' && (
                                <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-200 dark:border-dark-border p-5 space-y-4">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <h2 className="font-bold text-base text-gray-900 dark:text-white flex items-center gap-2">
                                                <Lightbulb className="w-5 h-5 text-amber-500" />
                                                Proactive New Store & Product Ideas (Never Stocked Before)
                                            </h2>
                                            <p className="text-xs text-gray-500">
                                                Your AI Manager scans missing categories, local seasons, fast-selling size gaps, and WhatsApp inquiries to pitch fresh ways to grow.
                                            </p>
                                        </div>
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            disabled={refreshingIdeas}
                                            onClick={() => void handleRefreshIdeas()}
                                        >
                                            <TrendingUp className={`w-4 h-4 mr-1.5 ${refreshingIdeas ? 'animate-pulse' : ''}`} />
                                            {refreshingIdeas ? 'Brainstorming...' : 'Generate Fresh Ideas'}
                                        </Button>
                                    </div>

                                    <div className="space-y-4">
                                        {report.proactiveIdeas.map((idea) => (
                                            <div
                                                key={idea.id}
                                                className={`p-4 rounded-xl border space-y-3 ${
                                                    idea.status === 'DISMISSED'
                                                        ? 'opacity-60 bg-gray-50 border-gray-200'
                                                        : 'bg-white dark:bg-dark-bg/50 border-gray-200 dark:border-dark-border shadow-xs'
                                                }`}
                                            >
                                                <div className="flex flex-wrap items-start justify-between gap-3">
                                                    <div className="space-y-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                                                {idea.source.replace('_', ' ')}
                                                            </span>
                                                            {idea.neverStockedBefore && (
                                                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                                    NEVER STOCKED BEFORE
                                                                </span>
                                                            )}
                                                            {idea.status !== 'NEW' && (
                                                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-200 text-gray-700">
                                                                    {idea.status}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <h3 className="font-bold text-sm text-gray-900 dark:text-white">
                                                            {idea.title}
                                                        </h3>
                                                        <p className="text-xs text-gray-600 dark:text-gray-400">{idea.whyNow}</p>
                                                    </div>
                                                </div>

                                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-gray-50 dark:bg-dark-bg p-3 rounded-lg text-xs">
                                                    <div>
                                                        <span className="text-gray-500 block">Trial Qty</span>
                                                        <strong>{idea.suggestedTrialQty} pcs</strong>
                                                    </div>
                                                    <div>
                                                        <span className="text-gray-500 block">Target Cost</span>
                                                        <strong>{idea.suggestedCostRangeRupees}</strong>
                                                    </div>
                                                    <div>
                                                        <span className="text-gray-500 block">Target Sell Price</span>
                                                        <strong>{idea.suggestedPriceRangeRupees}</strong>
                                                    </div>
                                                    <div>
                                                        <span className="text-gray-500 block">Est. Trial Budget</span>
                                                        <strong>{fmtRs(idea.estimatedBudgetPaise)} (~{idea.expectedMarginPercent}% margin)</strong>
                                                    </div>
                                                </div>

                                                {idea.actionSteps.length > 0 && (
                                                    <ul className="text-xs text-gray-600 dark:text-gray-400 list-disc list-inside space-y-0.5">
                                                        {idea.actionSteps.map((st, idx) => (
                                                            <li key={idx}>{st}</li>
                                                        ))}
                                                    </ul>
                                                )}

                                                <div className="flex flex-wrap gap-2 pt-1">
                                                    <Button
                                                        variant="primary"
                                                        size="sm"
                                                        disabled={!canManageProducts}
                                                        onClick={() => void handleIdeaAction(idea, 'TRIAL')}
                                                    >
                                                        <Plus className="w-3.5 h-3.5 mr-1" />
                                                        Prepare New Product
                                                    </Button>
                                                    {idea.status !== 'SAVED' && (
                                                        <Button
                                                            variant="secondary"
                                                            size="sm"
                                                            onClick={() => void handleIdeaAction(idea, 'SAVED')}
                                                        >
                                                            <Archive className="w-3.5 h-3.5 mr-1" />
                                                            Save for Later
                                                        </Button>
                                                    )}
                                                    {idea.status !== 'DISMISSED' && (
                                                        <Button
                                                            variant="secondary"
                                                            size="sm"
                                                            onClick={() => void handleIdeaAction(idea, 'DISMISSED')}
                                                        >
                                                            Dismiss
                                                        </Button>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Sticky Right Column: Ask Store Manager Chat */}
                        <div className="xl:col-span-4 xl:sticky xl:top-4">
                            <ManagerChatPanel
                                geminiConfigured={report.aiStatus.geminiConfigured}
                                messages={chatMessages}
                                asking={asking}
                                onSendQuestion={handleAskQuestion}
                            />
                        </div>
                    </div>
                </>
            )}

            {/* Modals & Confirmations (Strictly in-app; zero native dialogs) */}
            <DiscountSimulatorModal
                isOpen={Boolean(simPlan)}
                onClose={() => setSimPlan(null)}
                plan={simPlan}
                config={report?.config || configState}
                costAccessGranted={Boolean(report?.costAccessGranted)}
                onApplyPrice={handleApplySafePrice}
            />

            <ConfirmDialog
                isOpen={Boolean(stopTarget)}
                onClose={() => setStopTarget(null)}
                onConfirm={handleDeactivateVariant}
                loading={stopping}
                variant="danger"
                title="Stop & Deactivate Slow Item"
                message={
                    stopTarget
                        ? `Mark "${stopTarget.name}${stopTarget.size ? ` (${stopTarget.size})` : ''}" [${stopTarget.barcode}] inactive?\n\nHistorical bills stay intact, and this barcode will stop appearing for reorders or new billing.`
                        : ''
                }
                confirmText="Deactivate Item"
            />

            <ManagerSettingsModal
                isOpen={settingsOpen}
                onClose={() => setSettingsOpen(false)}
                config={configState}
                canEdit={canEditSettings}
                onSave={handleSaveConfig}
            />

            <McpConnectModal
                isOpen={mcpModalOpen}
                onClose={() => setMcpModalOpen(false)}
            />
        </div>
    );
};
