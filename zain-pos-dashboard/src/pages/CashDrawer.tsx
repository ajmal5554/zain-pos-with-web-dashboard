import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    AlertTriangle,
    ArrowDownLeft,
    ArrowUpRight,
    Banknote,
    CheckCircle2,
    Clock,
    Lock,
    RefreshCw,
    Receipt,
    Scale,
    Unlock,
    Wallet,
    Eye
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

type LedgerFilter = 'ALL' | 'CASH_SALE' | 'CASH_IN' | 'CASH_OUT' | 'CASH_REFUND';

const CATEGORY_LABELS: Record<string, string> = {
    SALE: 'Cash Sale',
    REFUND: 'Cash Refund',
    OWNER_WITHDRAWAL: 'Owner Withdrawal',
    FREIGHT: 'Freight / Transport',
    MUNICIPALITY: 'Municipality',
    EXPENSE: 'Shop Expense',
    CHANGE_FLOAT: 'Change Float',
    TOP_UP: 'Cash Top-Up'
};

export default function CashDrawerPage() {
    const [summary, setSummary] = useState<CashDrawerSummary | null>(null);
    const [registers, setRegisters] = useState<CashRegisterRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<'live' | 'history'>('live');
    const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('ALL');
    const [selectedShift, setSelectedShift] = useState<CashRegisterRecord | null>(null);

    const loadData = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);
            const [sumData, regList] = await Promise.all([
                cashDrawerService.getSummary(),
                cashDrawerService.getRegisters({ limit: 60 })
            ]);
            setSummary(sumData);
            setRegisters(regList);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load cash drawer data');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadData();
    }, [loadData]);

    useEffect(() => {
        const refresh = () => {
            void loadData();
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
    }, [loadData]);

    const filteredLedger = useMemo(() => {
        const entries = summary?.ledger ?? [];
        if (ledgerFilter === 'ALL') return entries;
        return entries.filter((e) => e.type === ledgerFilter);
    }, [summary?.ledger, ledgerFilter]);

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
                    <Button variant="outline" size="sm" onClick={() => void loadData()}>
                        <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            {/* Page Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Cash Drawer & Shifts</h2>
                        {activeReg && (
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
                        )}
                    </div>
                    <p className="text-muted-foreground text-xs sm:text-sm">
                        Read-only monitor of counter float, withdrawals, expenses, and end-of-day cash reconciliation synced from Desktop POS.
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <div className="flex rounded-lg border bg-white p-0.5">
                        <Button
                            variant="ghost"
                            size="sm"
                            className={cn('h-8 text-xs', activeTab === 'live' ? 'bg-slate-900 text-white hover:bg-slate-900 hover:text-white' : 'text-muted-foreground')}
                            onClick={() => setActiveTab('live')}
                        >
                            Live Register
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            className={cn('h-8 text-xs', activeTab === 'history' ? 'bg-slate-900 text-white hover:bg-slate-900 hover:text-white' : 'text-muted-foreground')}
                            onClick={() => setActiveTab('history')}
                        >
                            Shift History ({registers.length})
                        </Button>
                    </div>
                    <Button variant="outline" size="sm" className="h-9" onClick={() => void loadData()} disabled={loading}>
                        <RefreshCw className={cn('h-3.5 w-3.5 sm:mr-1.5', loading && 'animate-spin')} />
                        <span className="hidden sm:inline">Refresh</span>
                    </Button>
                </div>
            </div>

            {/* Unclosed Previous Day Warning */}
            {summary?.isPreviousDayUnclosed && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 flex items-start gap-3">
                    <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="text-xs sm:text-sm">
                        <p className="font-semibold">Previous Shift Still Open ({summary.unclosedRegisterDate})</p>
                        <p className="text-amber-800 mt-0.5">
                            The register from {summary.unclosedRegisterDate} has not been closed at the POS counter yet. Reconcile and close it on Desktop POS before starting a new day.
                        </p>
                    </div>
                </div>
            )}

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard
                    title="Expected Counter Cash"
                    value={formatCurrency(summary?.expectedCash ?? 0)}
                    subtitle={isClosed && activeReg?.closingActual != null
                        ? `Counted: ${formatCurrency(activeReg.closingActual)}`
                        : 'Opening + Net Cash + In - Out'}
                    icon={<Wallet className="h-4 w-4" />}
                    loading={loading}
                    variant={!isClosed && activeReg ? 'success' : 'default'}
                />
                <StatCard
                    title="Net Cash Sales"
                    value={formatCurrency(summary?.netCashSales ?? 0)}
                    subtitle={summary && summary.cashRefunds > 0
                        ? `Gross ${formatCurrency(summary.grossCashSales)} · Refunds -${formatCurrency(summary.cashRefunds)}`
                        : `Opening float: ${formatCurrency(summary?.openingFloat ?? 0)}`}
                    icon={<Banknote className="h-4 w-4" />}
                    loading={loading}
                />
                <StatCard
                    title="Drawer In / Paid Out"
                    value={`-${formatCurrency(summary?.cashOut ?? 0)}`}
                    subtitle={`Added / Top-up: +${formatCurrency(summary?.cashIn ?? 0)}`}
                    icon={<ArrowUpRight className="h-4 w-4" />}
                    loading={loading}
                    variant={(summary?.cashOut ?? 0) > 0 ? 'warning' : 'default'}
                />
                <StatCard
                    title="30-Day Variance"
                    value={formatCurrency(summary?.metrics30d.netVariance ?? 0)}
                    subtitle={`${summary?.metrics30d.closedShifts ?? 0} closed shifts · ${summary?.metrics30d.shortageShifts ?? 0} short`}
                    icon={<Scale className="h-4 w-4" />}
                    loading={loading}
                    variant={(summary?.metrics30d.shortageShifts ?? 0) > 0 ? 'warning' : 'default'}
                />
            </div>

            {activeTab === 'live' ? (
                <>
                    {/* Formula Breakdown Card */}
                    <Card>
                        <CardContent className="p-4">
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center sm:text-left">
                                <div className="rounded-lg bg-slate-50 p-3 border">
                                    <p className="text-[11px] font-medium text-muted-foreground">Opening Float</p>
                                    <p className="text-base font-bold text-slate-900 mt-0.5">{formatCurrency(summary?.openingFloat ?? 0)}</p>
                                </div>
                                <div className="rounded-lg bg-emerald-50/70 p-3 border border-emerald-200">
                                    <p className="text-[11px] font-medium text-emerald-700">+ Net Cash Sales</p>
                                    <p className="text-base font-bold text-emerald-800 mt-0.5">{formatCurrency(summary?.netCashSales ?? 0)}</p>
                                </div>
                                <div className="rounded-lg bg-blue-50/70 p-3 border border-blue-200">
                                    <p className="text-[11px] font-medium text-blue-700">+ Cash Top-Ups</p>
                                    <p className="text-base font-bold text-blue-800 mt-0.5">{formatCurrency(summary?.cashIn ?? 0)}</p>
                                </div>
                                <div className="rounded-lg bg-rose-50/70 p-3 border border-rose-200">
                                    <p className="text-[11px] font-medium text-rose-700">− Withdrawals & Expenses</p>
                                    <p className="text-base font-bold text-rose-800 mt-0.5">{formatCurrency(summary?.cashOut ?? 0)}</p>
                                </div>
                                <div className="col-span-2 sm:col-span-1 rounded-lg bg-slate-900 text-white p-3">
                                    <p className="text-[11px] font-medium text-slate-300">= Expected in Drawer</p>
                                    <p className="text-base font-bold mt-0.5">{formatCurrency(summary?.expectedCash ?? 0)}</p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    {/* Live Ledger */}
                    <Card className="overflow-hidden">
                        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3">
                            <div>
                                <CardTitle className="text-base font-semibold">Counter Activity Ledger</CardTitle>
                                <CardDescription className="text-xs">
                                    Cash bills, refunds, owner withdrawals, and expenses for {activeReg?.date || summary?.todayStr || 'today'}.
                                </CardDescription>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {([
                                    ['ALL', 'All'],
                                    ['CASH_OUT', 'Paid Out'],
                                    ['CASH_IN', 'Cash In'],
                                    ['CASH_SALE', 'Cash Sales'],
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
                                <div className="py-12 text-center text-sm text-muted-foreground px-4">
                                    No cash drawer movements synced yet for this filter.
                                </div>
                            ) : (
                                <>
                                    {/* Desktop Table */}
                                    <div className="hidden sm:block overflow-x-auto">
                                        <Table>
                                            <TableHeader>
                                                <TableRow>
                                                    <TableHead className="pl-6">Time</TableHead>
                                                    <TableHead>Type</TableHead>
                                                    <TableHead>Category</TableHead>
                                                    <TableHead>Details / Note</TableHead>
                                                    <TableHead className="pr-6 text-right">Amount</TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {filteredLedger.map((item) => {
                                                    const isOut = item.type === 'CASH_OUT' || item.type === 'CASH_REFUND';
                                                    return (
                                                        <TableRow key={item.id}>
                                                            <TableCell className="pl-6 text-xs text-muted-foreground whitespace-nowrap">
                                                                {new Date(item.createdAt).toLocaleTimeString('en-IN', {
                                                                    hour: '2-digit',
                                                                    minute: '2-digit'
                                                                })}
                                                            </TableCell>
                                                            <TableCell>
                                                                <Badge
                                                                    variant="outline"
                                                                    className={cn(
                                                                        'text-[11px] gap-1 font-medium',
                                                                        isOut
                                                                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                                                                            : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                                    )}
                                                                >
                                                                    {isOut ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownLeft className="h-3 w-3" />}
                                                                    {item.type.replace('CASH_', '')}
                                                                </Badge>
                                                            </TableCell>
                                                            <TableCell className="text-xs font-medium text-slate-700">
                                                                {CATEGORY_LABELS[item.category] || item.category}
                                                            </TableCell>
                                                            <TableCell className="text-sm text-slate-800">
                                                                <div className="flex items-center gap-2">
                                                                    <span>{item.note || '—'}</span>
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
                                                                    'pr-6 text-right font-semibold text-sm whitespace-nowrap',
                                                                    isOut ? 'text-rose-600' : 'text-emerald-700'
                                                                )}
                                                            >
                                                                {isOut ? '−' : '+'}{formatCurrency(item.amount)}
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
                                            const isOut = item.type === 'CASH_OUT' || item.type === 'CASH_REFUND';
                                            return (
                                                <div key={item.id} className="p-4 space-y-1.5">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <Badge
                                                            variant="outline"
                                                            className={cn(
                                                                'text-[10px] font-medium',
                                                                isOut
                                                                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                                                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                            )}
                                                        >
                                                            {CATEGORY_LABELS[item.category] || item.category}
                                                        </Badge>
                                                        <span className={cn('text-sm font-bold', isOut ? 'text-rose-600' : 'text-emerald-700')}>
                                                            {isOut ? '−' : '+'}{formatCurrency(item.amount)}
                                                        </span>
                                                    </div>
                                                    <p className="text-xs text-slate-800">{item.note || '—'}</p>
                                                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                                        <span>
                                                            {new Date(item.createdAt).toLocaleTimeString('en-IN', {
                                                                hour: '2-digit',
                                                                minute: '2-digit'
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
                </>
            ) : (
                /* Shift History Table */
                <Card className="overflow-hidden">
                    <CardHeader className="pb-3">
                        <CardTitle className="text-base font-semibold">Shift Closing History</CardTitle>
                        <CardDescription className="text-xs">
                            End-of-day register closings synced from the POS terminal.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="p-0">
                        {registers.length === 0 ? (
                            <div className="py-12 text-center text-sm text-muted-foreground">
                                No shift closing records synced yet.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <Table className="min-w-[740px]">
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead className="pl-6">Date</TableHead>
                                            <TableHead>Status</TableHead>
                                            <TableHead className="text-right">Opening</TableHead>
                                            <TableHead className="text-right">Paid Out / In</TableHead>
                                            <TableHead className="text-right">Expected</TableHead>
                                            <TableHead className="text-right">Counted</TableHead>
                                            <TableHead className="text-right">Difference</TableHead>
                                            <TableHead className="pr-6 text-right">Details</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {registers.map((reg) => {
                                            const diff = Number(reg.difference ?? 0);
                                            const isBalanced = Math.abs(diff) < 1;
                                            return (
                                                <TableRow key={reg.id}>
                                                    <TableCell className="pl-6 font-medium text-sm whitespace-nowrap">
                                                        <div>{reg.date}</div>
                                                        <div className="text-[11px] text-muted-foreground font-normal">
                                                            {reg.closedAt
                                                                ? `Closed ${new Date(reg.closedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
                                                                : `Opened ${new Date(reg.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell>
                                                        <Badge
                                                            variant="outline"
                                                            className={cn(
                                                                'text-[11px] gap-1',
                                                                reg.status === 'OPEN'
                                                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                                                                    : 'border-slate-200 bg-slate-100 text-slate-700'
                                                            )}
                                                        >
                                                            {reg.status === 'OPEN' ? <Clock className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                                                            {reg.status}
                                                        </Badge>
                                                    </TableCell>
                                                    <TableCell className="text-right text-sm">{formatCurrency(reg.openingFloat)}</TableCell>
                                                    <TableCell className="text-right text-xs text-muted-foreground whitespace-nowrap">
                                                        −{formatCurrency(reg.cashOut ?? 0)} / +{formatCurrency(reg.cashIn ?? 0)}
                                                    </TableCell>
                                                    <TableCell className="text-right text-sm">
                                                        {reg.closingExpected != null ? formatCurrency(reg.closingExpected) : '—'}
                                                    </TableCell>
                                                    <TableCell className="text-right font-semibold text-sm">
                                                        {reg.closingActual != null ? formatCurrency(reg.closingActual) : '—'}
                                                    </TableCell>
                                                    <TableCell className="text-right">
                                                        {reg.difference == null ? (
                                                            <span className="text-xs text-muted-foreground">—</span>
                                                        ) : (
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
                                                                {isBalanced ? 'Matched' : `${diff > 0 ? '+' : '−'}${formatCurrency(Math.abs(diff))}`}
                                                            </Badge>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="pr-6 text-right">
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
                        )}
                    </CardContent>
                </Card>
            )}

            {/* Shift Detail Modal */}
            <Dialog open={!!selectedShift} onOpenChange={(open) => !open && setSelectedShift(null)}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle className="text-base">Shift Details — {selectedShift?.date}</DialogTitle>
                        <DialogDescription>
                            Status: {selectedShift?.status} · Opening Float {formatCurrency(selectedShift?.openingFloat ?? 0)}
                            {selectedShift?.notes ? ` · Note: ${selectedShift.notes}` : ''}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3 max-h-[60vh] overflow-y-auto">
                        {selectedShift?.transactions.length === 0 ? (
                            <p className="text-sm text-muted-foreground py-6 text-center">
                                No manual cash withdrawals or top-ups recorded in this shift.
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
                                    <span className={cn('font-bold shrink-0', tx.type === 'CASH_OUT' ? 'text-rose-600' : 'text-emerald-700')}>
                                        {tx.type === 'CASH_OUT' ? '−' : '+'}{formatCurrency(tx.amount)}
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
