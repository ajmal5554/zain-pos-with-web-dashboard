import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    AlertTriangle,
    ArrowDownLeft,
    ArrowUpRight,
    Banknote,
    Calendar,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Eye,
    Info,
    Lock,
    RefreshCw,
    Receipt,
    Unlock,
    Wallet
} from 'lucide-react';
import { StatCard } from '@/components/shared/StatCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@/components/ui/table';
import {
    cashDrawerService,
    type CashDrawerSummary,
    type CashRegisterRecord
} from '@/features/cashDrawer/services/cashDrawer.service';
import { formatCurrency } from '@/lib/format';
import { socket } from '@/lib/socket';
import { cn } from '@/lib/utils';

type LedgerFilter = 'ALL' | 'CASH_SALE' | 'CASH_OUT' | 'CASH_IN' | 'CASH_REFUND';
type HistoryFilter = 'THIS_MONTH' | 'LAST_MONTH' | 'LAST_30_DAYS' | 'ALL';

const HISTORY_PAGE_SIZE = 10;

// Mirrors Desktop src/types/cashRegister.ts TX_CATEGORY_LABELS
const CATEGORY_LABELS: Record<string, string> = {
    POS_SALE: 'POS Cash Sale',
    SALE: 'POS Cash Sale',
    REFUND: 'Customer Refund',
    OWNER_WITHDRAWAL: 'Owner Withdrawal / Taken Home',
    MUNICIPALITY: 'Municipality / Tax',
    FREIGHT: 'Freight / Transport',
    EXPENSE: 'Tea / Snacks / Other Expense',
    CHANGE_FLOAT: 'Change Float',
    TOP_UP: 'Cash Top-Up',
    SUPPLIER_PAYMENT: 'Supplier Payment',
    SUPPLIER_REFUND: 'Supplier Refund Received',
    BUSINESS_EXPENSE: 'Business Expense',
    EXPENSE_REVERSAL: 'Expense Entry Reversal'
};

function fmtDateStr(isoDate: string): string {
    return new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });
}

function fmtExact(n: number): string {
    return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function CashDrawerPage() {
    const [summary, setSummary] = useState<CashDrawerSummary | null>(null);
    const [registers, setRegisters] = useState<CashRegisterRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [historyLoading, setHistoryLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('ALL');
    const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('THIS_MONTH');
    const [historyPage, setHistoryPage] = useState(1);
    const [selectedShift, setSelectedShift] = useState<CashRegisterRecord | null>(null);

    const loadSummary = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);
            setSummary(await cashDrawerService.getSummary());
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load cash drawer data');
        } finally {
            setLoading(false);
        }
    }, []);

    const loadHistory = useCallback(async () => {
        try {
            setHistoryLoading(true);
            const list = await cashDrawerService.getRegisters({
                mode: 'history',
                limit: historyFilter === 'ALL' ? 5000 : 365
            });
            setRegisters(list);
        } catch {
            // Keep summary usable even if history query fails temporarily
        } finally {
            setHistoryLoading(false);
        }
    }, [historyFilter]);

    const loadAll = useCallback(async () => {
        await Promise.all([loadSummary(), loadHistory()]);
    }, [loadSummary, loadHistory]);

    useEffect(() => {
        void loadSummary();
    }, [loadSummary]);

    useEffect(() => {
        void loadHistory();
    }, [loadHistory]);

    useEffect(() => {
        const refresh = () => {
            void loadAll();
        };
        socket.on('cash-drawer:updated', refresh);
        socket.on('sale:batch', refresh);
        socket.on('sale:voided', refresh);
        socket.on('sale:updated', refresh);
        return () => {
            socket.off('cash-drawer:updated', refresh);
            socket.off('sale:batch', refresh);
            socket.off('sale:voided', refresh);
            socket.off('sale:updated', refresh);
        };
    }, [loadAll]);

    const filteredLedger = useMemo(() => {
        const entries = summary?.ledger ?? [];
        if (ledgerFilter === 'ALL') return entries;
        return entries.filter((e) => e.type === ledgerFilter);
    }, [summary?.ledger, ledgerFilter]);

    // Filter historical register closings matching Desktop POS logic
    const filteredHistory = useMemo(() => {
        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();

        return registers.filter((reg) => {
            if (historyFilter === 'ALL') return true;
            const regDate = new Date(`${reg.date}T00:00:00`);
            const regYear = regDate.getFullYear();
            const regMonth = regDate.getMonth();

            if (historyFilter === 'THIS_MONTH') {
                return regYear === currentYear && regMonth === currentMonth;
            }
            if (historyFilter === 'LAST_MONTH') {
                const prev = new Date(currentYear, currentMonth - 1, 1);
                return regYear === prev.getFullYear() && regMonth === prev.getMonth();
            }
            if (historyFilter === 'LAST_30_DAYS') {
                const diffDays = (now.getTime() - regDate.getTime()) / (1000 * 3600 * 24);
                return diffDays <= 30 && diffDays >= -1;
            }
            return true;
        });
    }, [registers, historyFilter]);

    useEffect(() => {
        setHistoryPage(1);
    }, [historyFilter]);

    const totalHistoryPages = Math.max(1, Math.ceil(filteredHistory.length / HISTORY_PAGE_SIZE));
    const paginatedHistory = useMemo(() => {
        const start = (historyPage - 1) * HISTORY_PAGE_SIZE;
        return filteredHistory.slice(start, start + HISTORY_PAGE_SIZE);
    }, [filteredHistory, historyPage]);

    const activeReg = summary?.register;
    const isClosed = activeReg?.status === 'CLOSED';

    if (error) {
        return (
            <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
                <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-destructive flex items-center justify-between gap-4">
                    <div>
                        <p className="font-semibold">Unable to load Cash Drawer Monitor</p>
                        <p className="text-xs mt-1">{error}</p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => void loadAll()}>
                        <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
                    </Button>
                </div>
            </div>
        );
    }

    const closingDiff = activeReg?.difference ?? null;
    const isBalancedClosing = closingDiff !== null && Math.abs(closingDiff) < 0.01;

    return (
        <div className="flex-1 space-y-5 pb-6 min-w-0 w-full">
            {/* Page Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Cash Drawer &amp; Till Monitor</h2>
                        {activeReg ? (
                            <Badge
                                variant={isClosed ? 'secondary' : 'outline'}
                                className={cn(
                                    'text-xs font-semibold gap-1',
                                    !isClosed && 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                )}
                            >
                                {isClosed ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                                {isClosed ? `Closed (${activeReg.date})` : `Open (${activeReg.date})`}
                            </Badge>
                        ) : !loading && (
                            <Badge variant="outline" className="text-xs text-amber-700 border-amber-300 bg-amber-50">
                                Pending POS Counter Open
                            </Badge>
                        )}
                    </div>
                    <p className="text-muted-foreground text-xs sm:text-sm">
                        Read-only mirror of POS Cash Drawer: float, sales, outflows, expected till cash, and closing history.
                    </p>
                </div>
                <Button variant="outline" size="sm" className="h-9" onClick={() => void loadAll()} disabled={loading || historyLoading}>
                    <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', (loading || historyLoading) && 'animate-spin')} />
                    Refresh
                </Button>
            </div>

            {/* Unclosed Previous Day Warning */}
            {summary?.isPreviousDayUnclosed && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 flex items-start gap-3">
                    <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-xs sm:text-sm">
                        <p className="font-semibold">
                            Unclosed Register Detected from {fmtDateStr(summary.unclosedRegisterDate || activeReg?.date || summary.todayStr)}
                        </p>
                        <p className="text-amber-800 mt-0.5">
                            This register remained open from a previous day. Reconcile and close it on the Desktop POS app so its closing balance carries forward into today.
                        </p>
                    </div>
                </div>
            )}

            {/* Pending Opening Float Sync Notice */}
            {!loading && !activeReg && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-sky-900 flex items-start gap-2.5 text-xs">
                    <Info className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
                    <span>
                        Today&apos;s register ({summary?.todayStr}) has not been opened/synced from Desktop POS yet.{' '}
                        {summary?.floatSourceDate
                            ? `Showing Yesterday's Float (${fmtExact(summary.openingFloat)}) carried from ${fmtDateStr(summary.floatSourceDate)} closing plus live cash sales.`
                            : 'No prior register closings synced yet — open Desktop POS → Cloud Sync to upload register history.'}
                    </span>
                </div>
            )}

            {/* Top 4 Stat Cards — Mirrors Desktop POS Order & Labels */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard
                    title={
                        summary?.isPreviousDayUnclosed ||
                        (summary?.register &&
                            summary.yesterdayClosingActual != null &&
                            Math.abs(summary.openingFloat - summary.yesterdayClosingActual) >= 0.01)
                            ? 'Opening Float'
                            : "Yesterday's Float"
                    }
                    value={fmtExact(summary?.openingFloat ?? 0)}
                    subtitle={
                        summary?.register &&
                        summary.yesterdayClosingActual != null &&
                        Math.abs(summary.openingFloat - summary.yesterdayClosingActual) >= 0.01
                            ? `Adjusted (Prior close ${fmtExact(summary.yesterdayClosingActual)})`
                            : summary?.floatSourceDate
                                ? `Carried from ${fmtDateStr(summary.floatSourceDate)}`
                                : 'Initial till float'
                    }
                    icon={<Wallet className="h-4 w-4" />}
                    loading={loading}
                />
                <StatCard
                    title={summary?.isPreviousDayUnclosed ? `Cash Sales (${activeReg?.date})` : "Today's Cash Sales"}
                    value={fmtExact(summary?.netCashSales ?? 0)}
                    subtitle={summary && summary.cashRefunds > 0
                        ? `Gross ${formatCurrency(summary.grossCashSales)} · Refunds −${formatCurrency(summary.cashRefunds)}`
                        : `Gross cash collected: ${formatCurrency(summary?.grossCashSales ?? 0)}`}
                    icon={<Banknote className="h-4 w-4 text-emerald-600" />}
                    loading={loading}
                />
                <StatCard
                    title="Outflows / Taken"
                    value={fmtExact(summary?.cashOut ?? 0)}
                    subtitle={(summary?.cashIn ?? 0) > 0
                        ? `Cash In / Top-Up: +${formatCurrency(summary?.cashIn ?? 0)}`
                        : 'Expenses · Withdrawals · Freight'}
                    icon={<ArrowUpRight className="h-4 w-4 text-rose-600" />}
                    loading={loading}
                    variant={(summary?.cashOut ?? 0) > 0 ? 'warning' : 'default'}
                />
                <StatCard
                    title="Expected in Till"
                    value={fmtExact(summary?.expectedCash ?? 0)}
                    subtitle={(summary?.cashIn ?? 0) > 0
                        ? 'Float + Sales + In − Outflows'
                        : 'Float + Sales − Outflows'}
                    icon={<CheckCircle2 className="h-4 w-4 text-indigo-600" />}
                    loading={loading}
                    className="border-indigo-200 bg-indigo-50/40"
                />
            </div>

            {/* Closed Register Banner (mirrors Desktop POS reconciliation summary) */}
            {isClosed && activeReg && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                        <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0 mt-0.5">
                            <CheckCircle2 className="w-4 h-4" />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-emerald-950">
                                {activeReg.date === summary?.todayStr ? "Today's Register is Closed" : `Register Closed (${fmtDateStr(activeReg.date)})`}
                            </h3>
                            <p className="text-xs text-emerald-800 mt-0.5">
                                Expected: <strong>{fmtExact(activeReg.closingExpected ?? summary?.expectedCash ?? 0)}</strong> · Counted:{' '}
                                <strong>{activeReg.closingActual != null ? fmtExact(activeReg.closingActual) : '—'}</strong>
                                {activeReg.notes ? ` · Note: ${activeReg.notes}` : ''}
                            </p>
                        </div>
                    </div>
                    {closingDiff !== null && (
                        <Badge
                            variant="outline"
                            className={cn(
                                'text-xs font-semibold shrink-0 self-start sm:self-center',
                                isBalancedClosing
                                    ? 'border-emerald-300 bg-white text-emerald-700'
                                    : closingDiff < 0
                                        ? 'border-rose-300 bg-rose-50 text-rose-700'
                                        : 'border-blue-300 bg-blue-50 text-blue-700'
                            )}
                        >
                            {isBalancedClosing
                                ? '✓ Balanced'
                                : closingDiff < 0
                                    ? `Shortage −${fmtExact(Math.abs(closingDiff))}`
                                    : `Excess +${fmtExact(closingDiff)}`}
                        </Badge>
                    )}
                </div>
            )}

            {/* Today's Cash Ledger */}
            <Card className="overflow-hidden">
                <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 bg-slate-50/60 border-b">
                    <div>
                        <div className="flex items-center gap-2">
                            <CardTitle className="text-base font-semibold">Today&apos;s Cash Ledger</CardTitle>
                            <Badge variant="secondary" className="text-xs font-semibold">
                                {filteredLedger.length} {filteredLedger.length === 1 ? 'entry' : 'entries'}
                            </Badge>
                        </div>
                        <CardDescription className="text-xs">
                            Chronological record of {activeReg?.date || summary?.todayStr} drawer cash movements.
                        </CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {([
                            ['ALL', 'All'],
                            ['CASH_SALE', 'Cash Sales'],
                            ['CASH_OUT', 'Cash Out'],
                            ['CASH_IN', 'Cash In'],
                            ['CASH_REFUND', 'Refunds']
                        ] as Array<[LedgerFilter, string]>).map(([key, label]) => (
                            <Button
                                key={key}
                                size="sm"
                                variant={ledgerFilter === key ? 'default' : 'outline'}
                                className="h-7 px-2.5 text-xs"
                                onClick={() => setLedgerFilter(key)}
                            >
                                {label}
                            </Button>
                        ))}
                    </div>
                </CardHeader>
                <CardContent className="p-0">
                    {filteredLedger.length === 0 ? (
                        <div className="py-10 text-center text-sm text-muted-foreground px-4">
                            No cash entries recorded for this filter yet.
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table */}
                            <div className="hidden sm:block overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead className="pl-5 w-28">Time</TableHead>
                                            <TableHead className="w-32">Type</TableHead>
                                            <TableHead>Description</TableHead>
                                            <TableHead className="pr-5 text-right w-36">Amount</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {filteredLedger.map((item) => {
                                            const isPositive = item.type === 'CASH_SALE' || item.type === 'CASH_IN';
                                            const badgeClass =
                                                item.type === 'CASH_OUT'
                                                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                                                    : item.type === 'CASH_IN'
                                                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                                                        : item.type === 'CASH_REFUND'
                                                            ? 'border-amber-200 bg-amber-50 text-amber-700'
                                                            : 'border-emerald-200 bg-emerald-50 text-emerald-700';
                                            const badgeLabel =
                                                item.type === 'CASH_OUT'
                                                    ? 'Cash Out'
                                                    : item.type === 'CASH_IN'
                                                        ? 'Cash In'
                                                        : item.type === 'CASH_REFUND'
                                                            ? 'Refund'
                                                            : 'Cash Sale';

                                            const isSaleOrRefund = item.type === 'CASH_SALE' || item.type === 'CASH_REFUND';
                                            const categoryTitle = CATEGORY_LABELS[item.category] || item.category;

                                            return (
                                                <TableRow key={item.id}>
                                                    <TableCell className="pl-5 text-xs font-mono text-muted-foreground whitespace-nowrap">
                                                        {new Date(item.createdAt).toLocaleTimeString('en-IN', {
                                                            hour: '2-digit',
                                                            minute: '2-digit',
                                                            hour12: true
                                                        })}
                                                    </TableCell>
                                                    <TableCell>
                                                        <Badge variant="outline" className={cn('text-xs gap-1 font-medium', badgeClass)}>
                                                            {isPositive ? <ArrowDownLeft className="h-3 w-3" /> : <ArrowUpRight className="h-3 w-3" />}
                                                            {badgeLabel}
                                                        </Badge>
                                                    </TableCell>
                                                    <TableCell className="text-sm text-slate-900">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="font-medium">
                                                                {isSaleOrRefund ? (item.note || `Bill #${item.billNo || '—'}`) : categoryTitle}
                                                            </span>
                                                            {!isSaleOrRefund && item.note && (
                                                                <span className="text-xs text-muted-foreground">— {item.note}</span>
                                                            )}
                                                            {item.billNo && (
                                                                <Link
                                                                    to={`/sales?billNo=${encodeURIComponent(item.billNo)}`}
                                                                    className="inline-flex items-center text-xs text-sky-600 hover:underline font-medium shrink-0"
                                                                >
                                                                    <Receipt className="h-3 w-3 mr-0.5" /> View Bill
                                                                </Link>
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell
                                                        className={cn(
                                                            'pr-5 text-right font-mono font-semibold text-sm whitespace-nowrap',
                                                            isPositive ? 'text-emerald-600' : 'text-rose-600'
                                                        )}
                                                    >
                                                        {isPositive ? '+' : '−'}{fmtExact(item.amount)}
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            </div>

                            {/* Mobile Card List */}
                            <div className="sm:hidden divide-y">
                                {filteredLedger.map((item) => {
                                    const isPositive = item.type === 'CASH_SALE' || item.type === 'CASH_IN';
                                    const categoryTitle = CATEGORY_LABELS[item.category] || item.category;
                                    const isSaleOrRefund = item.type === 'CASH_SALE' || item.type === 'CASH_REFUND';
                                    return (
                                        <div key={item.id} className="p-4 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <Badge
                                                    variant="outline"
                                                    className={cn(
                                                        'text-[10px] font-medium',
                                                        isPositive
                                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                            : 'border-rose-200 bg-rose-50 text-rose-700'
                                                    )}
                                                >
                                                    {isSaleOrRefund ? (item.type === 'CASH_REFUND' ? 'Refund' : 'Cash Sale') : categoryTitle}
                                                </Badge>
                                                <span className={cn('text-sm font-mono font-bold', isPositive ? 'text-emerald-600' : 'text-rose-600')}>
                                                    {isPositive ? '+' : '−'}{fmtExact(item.amount)}
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-800">{item.note || '—'}</p>
                                            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                                <span>
                                                    {new Date(item.createdAt).toLocaleTimeString('en-IN', {
                                                        hour: '2-digit',
                                                        minute: '2-digit',
                                                        hour12: true
                                                    })}
                                                </span>
                                                {item.billNo && (
                                                    <Link to={`/sales?billNo=${encodeURIComponent(item.billNo)}`} className="text-sky-600 font-medium">
                                                        View #{item.billNo}
                                                    </Link>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </CardContent>
            </Card>

            {/* Historical Register Closings (Always visible below Today's Ledger like Desktop POS) */}
            <Card className="overflow-hidden">
                <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 bg-slate-50/60 border-b">
                    <div>
                        <div className="flex items-center gap-2 flex-wrap">
                            <CardTitle className="text-base font-semibold">Historical Register Closings</CardTitle>
                            {(summary?.metrics30d.closedShifts ?? 0) > 0 && (
                                <Badge
                                    variant="outline"
                                    className={cn(
                                        'text-[11px]',
                                        (summary?.metrics30d.shortageShifts ?? 0) > 0
                                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                                            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    )}
                                >
                                    30d Variance: {formatCurrency(summary?.metrics30d.netVariance ?? 0)} ({summary?.metrics30d.shortageShifts ?? 0} short)
                                </Badge>
                            )}
                        </div>
                        <CardDescription className="text-xs">
                            Latest saved closing for each day and its cash reconciliation balance.
                        </CardDescription>
                    </div>
                    <div className="flex items-center gap-2 self-start sm:self-auto">
                        <div className="flex items-center gap-1.5 bg-white border rounded-lg px-2.5 h-8 text-xs shadow-sm">
                            <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                            <select
                                value={historyFilter}
                                onChange={(e) => setHistoryFilter(e.target.value as HistoryFilter)}
                                className="bg-transparent border-none text-xs focus:outline-none cursor-pointer font-medium pr-1"
                            >
                                <option value="THIS_MONTH">This Month</option>
                                <option value="LAST_MONTH">Last Month</option>
                                <option value="LAST_30_DAYS">Last 30 Days</option>
                                <option value="ALL">All Time</option>
                            </select>
                        </div>
                        <Button variant="outline" size="sm" className="h-8" onClick={() => void loadHistory()} disabled={historyLoading}>
                            <RefreshCw className={cn('h-3.5 w-3.5 mr-1', historyLoading && 'animate-spin')} />
                            Refresh
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="p-0">
                    {historyLoading ? (
                        <div className="py-12 text-center text-sm text-muted-foreground">Loading closing history...</div>
                    ) : filteredHistory.length === 0 ? (
                        <div className="py-12 px-4 text-center text-sm text-muted-foreground space-y-1">
                            <p>
                                {registers.length === 0
                                    ? 'No past register closings have synced from Desktop POS yet.'
                                    : 'No past day closures found for this selected period.'}
                            </p>
                            {registers.length > 0 && historyFilter !== 'ALL' && (
                                <button
                                    type="button"
                                    className="text-xs text-primary font-semibold hover:underline"
                                    onClick={() => setHistoryFilter('ALL')}
                                >
                                    View All Time History ({registers.length} shifts)
                                </button>
                            )}
                        </div>
                    ) : (
                        <>
                            {/* Desktop History Table (Matches Desktop 7 columns + Details button) */}
                            <div className="hidden md:block overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead className="pl-5">Date</TableHead>
                                            <TableHead className="text-right">Opening Float</TableHead>
                                            <TableHead className="text-right">Cash Sales</TableHead>
                                            <TableHead className="text-right">Outflows</TableHead>
                                            <TableHead className="text-right">Expected</TableHead>
                                            <TableHead className="text-right">Actual Count</TableHead>
                                            <TableHead className="text-center">Difference</TableHead>
                                            <TableHead className="pr-5 text-right">Details</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {paginatedHistory.map((reg) => {
                                            const diff = Number(reg.difference ?? 0);
                                            const isBalanced = Math.abs(diff) < 0.01;
                                            const cashSalesVal = reg.cashSales != null
                                                ? Number(reg.cashSales)
                                                : reg.closingExpected != null
                                                    ? Number(reg.closingExpected) - Number(reg.openingFloat || 0) + Number(reg.cashOut || 0) - Number(reg.cashIn || 0)
                                                    : null;

                                            return (
                                                <TableRow key={reg.id}>
                                                    <TableCell className="pl-5 font-medium text-sm whitespace-nowrap">
                                                        <div>{fmtDateStr(reg.date)}</div>
                                                        {reg.notes && (
                                                            <div className="text-[11px] text-muted-foreground italic font-normal max-w-[200px] truncate">
                                                                {reg.notes}
                                                            </div>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm">
                                                        {fmtExact(reg.openingFloat)}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm font-medium text-emerald-600">
                                                        {cashSalesVal != null ? fmtExact(cashSalesVal) : '—'}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm font-medium text-rose-600">
                                                        {fmtExact(reg.cashOut ?? 0)}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm font-semibold">
                                                        {reg.closingExpected != null ? fmtExact(reg.closingExpected) : '—'}
                                                    </TableCell>
                                                    <TableCell className="text-right font-mono text-sm font-semibold">
                                                        {reg.closingActual != null ? fmtExact(reg.closingActual) : '—'}
                                                    </TableCell>
                                                    <TableCell className="text-center">
                                                        {reg.difference == null ? (
                                                            <span className="text-xs text-muted-foreground">—</span>
                                                        ) : (
                                                            <Badge
                                                                variant="outline"
                                                                className={cn(
                                                                    'text-xs font-semibold',
                                                                    isBalanced
                                                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                                        : diff < 0
                                                                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                                                                            : 'border-blue-200 bg-blue-50 text-blue-700'
                                                                )}
                                                            >
                                                                {isBalanced
                                                                    ? '✓ Balanced'
                                                                    : diff < 0
                                                                        ? `Shortage −${fmtExact(Math.abs(diff))}`
                                                                        : `Excess +${fmtExact(diff)}`}
                                                            </Badge>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="pr-5 text-right">
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            className="h-8"
                                                            onClick={() => setSelectedShift(reg)}
                                                        >
                                                            <Eye className="h-3.5 w-3.5 mr-1" />
                                                            {reg.transactions.length}
                                                        </Button>
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            </div>

                            {/* Mobile History Card List */}
                            <div className="md:hidden divide-y">
                                {paginatedHistory.map((reg) => {
                                    const diff = Number(reg.difference ?? 0);
                                    const isBalanced = Math.abs(diff) < 0.01;
                                    return (
                                        <div key={reg.id} className="p-4 space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold text-sm">{fmtDateStr(reg.date)}</span>
                                                <Badge
                                                    variant="outline"
                                                    className={cn(
                                                        'text-[11px] font-semibold',
                                                        isBalanced
                                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                            : diff < 0
                                                                ? 'border-rose-200 bg-rose-50 text-rose-700'
                                                                : 'border-blue-200 bg-blue-50 text-blue-700'
                                                    )}
                                                >
                                                    {isBalanced
                                                        ? '✓ Balanced'
                                                        : diff < 0
                                                            ? `Short −${fmtExact(Math.abs(diff))}`
                                                            : `Excess +${fmtExact(diff)}`}
                                                </Badge>
                                            </div>
                                            <div className="grid grid-cols-3 gap-2 text-xs">
                                                <div>
                                                    <span className="text-muted-foreground block">Float</span>
                                                    <span className="font-mono font-medium">{formatCurrency(reg.openingFloat)}</span>
                                                </div>
                                                <div>
                                                    <span className="text-muted-foreground block">Cash Sales</span>
                                                    <span className="font-mono font-medium text-emerald-700">
                                                        {reg.cashSales != null ? formatCurrency(reg.cashSales) : '—'}
                                                    </span>
                                                </div>
                                                <div>
                                                    <span className="text-muted-foreground block">Outflows</span>
                                                    <span className="font-mono font-medium text-rose-600">{formatCurrency(reg.cashOut ?? 0)}</span>
                                                </div>
                                                <div>
                                                    <span className="text-muted-foreground block">Expected</span>
                                                    <span className="font-mono font-semibold">{formatCurrency(reg.closingExpected ?? 0)}</span>
                                                </div>
                                                <div>
                                                    <span className="text-muted-foreground block">Counted</span>
                                                    <span className="font-mono font-semibold">{formatCurrency(reg.closingActual ?? 0)}</span>
                                                </div>
                                                <div className="flex items-end justify-end">
                                                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setSelectedShift(reg)}>
                                                        <Eye className="h-3 w-3 mr-1" /> {reg.transactions.length}
                                                    </Button>
                                                </div>
                                            </div>
                                            {reg.notes && <p className="text-xs text-muted-foreground italic">{reg.notes}</p>}
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Pagination Footer */}
                            <div className="flex items-center justify-between px-5 py-3 border-t bg-slate-50/50 text-xs">
                                <span className="text-muted-foreground">
                                    Showing <strong className="text-foreground">{(historyPage - 1) * HISTORY_PAGE_SIZE + 1}</strong> to{' '}
                                    <strong className="text-foreground">{Math.min(historyPage * HISTORY_PAGE_SIZE, filteredHistory.length)}</strong> of{' '}
                                    <strong className="text-foreground">{filteredHistory.length}</strong> closures
                                </span>
                                {totalHistoryPages > 1 && (
                                    <div className="flex items-center gap-2">
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                                            disabled={historyPage === 1}
                                        >
                                            <ChevronLeft className="w-3.5 h-3.5 mr-1" /> Prev
                                        </Button>
                                        <span className="font-medium">
                                            {historyPage} / {totalHistoryPages}
                                        </span>
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setHistoryPage((p) => Math.min(totalHistoryPages, p + 1))}
                                            disabled={historyPage === totalHistoryPages}
                                        >
                                            Next <ChevronRight className="w-3.5 h-3.5 ml-1" />
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </CardContent>
            </Card>

            {/* Shift Detail Modal */}
            <Dialog open={!!selectedShift} onOpenChange={(open) => !open && setSelectedShift(null)}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle className="text-base">
                            Shift Details — {selectedShift ? fmtDateStr(selectedShift.date) : ''}
                        </DialogTitle>
                        <DialogDescription>
                            Status: {selectedShift?.status} · Opening Float {fmtExact(selectedShift?.openingFloat ?? 0)}
                            {selectedShift?.notes ? ` · Note: ${selectedShift.notes}` : ''}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3 max-h-[60vh] overflow-y-auto">
                        {selectedShift?.transactions.length === 0 ? (
                            <p className="text-sm text-muted-foreground py-6 text-center">
                                No manual cash withdrawals, expenses, or top-ups recorded in this shift.
                            </p>
                        ) : (
                            selectedShift?.transactions.map((tx) => (
                                <div key={tx.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                                    <div className="min-w-0">
                                        <p className="font-semibold text-slate-900">
                                            {CATEGORY_LABELS[tx.category] || tx.category}
                                        </p>
                                        <p className="text-xs text-muted-foreground mt-0.5">{tx.note || 'No note'}</p>
                                        <p className="text-[11px] text-muted-foreground mt-1">
                                            {new Date(tx.createdAt).toLocaleString('en-IN')}
                                        </p>
                                    </div>
                                    <span className={cn('font-bold font-mono shrink-0', tx.type === 'CASH_OUT' ? 'text-rose-600' : 'text-emerald-700')}>
                                        {tx.type === 'CASH_OUT' ? '−' : '+'}{fmtExact(tx.amount)}
                                    </span>
                                </div>
                            ))
                        )}
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
