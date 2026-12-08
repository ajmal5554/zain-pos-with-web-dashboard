import * as React from 'react';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, AlertTriangle, Download, Eye, Receipt, Search, TrendingUp } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { invoiceService, type Invoice, type InvoiceParams } from '@/features/invoices/services/invoice.service';
import { PaginatedTable } from '@/components/shared/PaginatedTable';
import { Button } from '@/components/ui/button';
import { DateRangePicker } from '@/components/shared/DateRangePicker';
import { 
  Card, 
  CardContent 
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ThermalReceiptModal } from '@/components/shared/ThermalReceiptModal';
import { useDateFilter } from '@/contexts/DateFilterContext';
import api from '@/lib/api';
import { formatCurrency } from '@/lib/format';
import { socket } from '@/lib/socket';
import { StatCard } from '@/components/shared/StatCard';

export default function Sales() {
    const [searchParams, setSearchParams] = useSearchParams();
    const billParam = searchParams.get('billNo');
    const initialSearchParam = searchParams.get('search') || '';
    const autoOpenedRef = useRef<string | null>(null);

    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const [loading, setLoading] = useState(true);
    const { dateRange } = useDateFilter();
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(20);
    const [, setTotalPages] = useState(1);
    const [totalItems, setTotalItems] = useState(0);
    const [search, setSearch] = useState(initialSearchParam);
    const [debouncedSearch, setDebouncedSearch] = useState(initialSearchParam);
    const [allTimeCustomerSearch, setAllTimeCustomerSearch] = useState(Boolean(initialSearchParam));
    const [statusFilter, setStatusFilter] = useState<'COMPLETED' | 'VOIDED' | 'ALL'>('COMPLETED');
    const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
    const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
    const [modalLoading, setModalLoading] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const activeInvoicesOnPage = invoices.filter(inv => (inv.status || 'COMPLETED') !== 'VOIDED');
    const totalRevenue = activeInvoicesOnPage.reduce((sum, inv) => sum + Math.max(0, inv.total - (inv.refundedAmount || 0)), 0);
    const avgInvoice = activeInvoicesOnPage.length > 0 ? totalRevenue / activeInvoicesOnPage.length : 0;

    const handleViewInvoice = async (inv: Invoice) => {
        setSelectedInvoice(inv);
        if (inv.items?.length) return;

        setModalLoading(true);
        try {
            const full = await invoiceService.getInvoiceById(inv.id);
            setSelectedInvoice(full);
        } catch {
            toast.error('Could not load sale details');
            setSelectedInvoice(prev => prev ? { ...prev, items: [] } : null);
        } finally {
            setModalLoading(false);
        }
    };

    const handleCloseModal = () => {
        setSelectedInvoice(null);
        if (searchParams.has('billNo')) {
            const newParams = new URLSearchParams(searchParams);
            newParams.delete('billNo');
            setSearchParams(newParams, { replace: true });
        }
    };

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(search), 350);
        if (!search.trim()) setAllTimeCustomerSearch(false);
        return () => clearTimeout(timer);
    }, [search]);

    // When billParam is present in URL (e.g. from notification "View Bill"),
    // open the invoice modal directly WITHOUT filtering the main sales table or totals
    useEffect(() => {
        if (!billParam || autoOpenedRef.current === billParam) return;

        const match = invoices.find(inv => String(inv.billNo) === String(billParam));
        if (match) {
            autoOpenedRef.current = billParam;
            void handleViewInvoice(match);
            return;
        }

        autoOpenedRef.current = billParam;
        invoiceService.getInvoices({ search: billParam, status: 'ALL', limit: 5 }).then(res => {
            if (res.invoices && res.invoices.length > 0) {
                const found = res.invoices.find(inv => String(inv.billNo) === String(billParam)) || res.invoices[0];
                void handleViewInvoice(found);
            }
        }).catch(() => { });
    }, [billParam, invoices]);

    const fetchInvoices = useCallback(async () => {
        setLoading(true);
        setError(null);

        try {
            const params: InvoiceParams = {
                page,
                limit,
                search: debouncedSearch,
                status: statusFilter,
                paymentMethod: paymentFilter !== 'ALL' ? paymentFilter : undefined,
                startDate: allTimeCustomerSearch ? undefined : dateRange.startDate?.toISOString(),
                endDate: allTimeCustomerSearch ? undefined : dateRange.endDate?.toISOString()
            };

            const data = await invoiceService.getInvoices(params);

            setInvoices(data.invoices);
            setTotalPages(data.pagination.pages);
            setTotalItems(data.pagination.total);
        } catch (err) {
            console.error('Failed to load sales', err);
            setError('Failed to load sales data.');
            toast.error('Failed to load sales');
        } finally {
            setLoading(false);
        }
    }, [page, limit, debouncedSearch, statusFilter, paymentFilter, dateRange]);

    useEffect(() => {
        void fetchInvoices();
    }, [fetchInvoices]);

    useEffect(() => {
        setPage(1);
    }, [debouncedSearch, statusFilter, paymentFilter, dateRange, limit]);

    useEffect(() => {
        const refresh = () => { void fetchInvoices(); };
        socket.on('sale:batch', refresh);
        socket.on('sale:voided', refresh);
        socket.on('sale:updated', refresh);
        return () => {
            socket.off('sale:batch', refresh);
            socket.off('sale:voided', refresh);
            socket.off('sale:updated', refresh);
        };
    }, [fetchInvoices]);

    const handleExport = async () => {
        setExporting(true);
        const toastId = toast.loading('Exporting sales...');
        try {
            const params = {
                search: debouncedSearch,
                status: statusFilter,
                paymentMethod: paymentFilter !== 'ALL' ? paymentFilter : undefined,
                startDate: dateRange.startDate?.toISOString(),
                endDate: dateRange.endDate?.toISOString()
            };

            const response = await api.get('/invoices/export', {
                params,
                responseType: 'blob'
            });

            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `sales_${new Date().toISOString().split('T')[0]}.csv`);
            document.body.appendChild(link);
            link.click();
            link.remove();

            toast.success('Export completed', { id: toastId });
        } catch (err) {
            console.error('Export failed:', err);
            toast.error('Export failed', { id: toastId });
        } finally {
            setExporting(false);
        }
    };

    const columns = [
        {
            header: 'Bill No',
            render: (inv: Invoice) => (
                <button
                    onClick={() => void handleViewInvoice(inv)}
                    className="flex items-center gap-2 hover:underline text-left outline-none"
                    title="Click to view details"
                >
                    <Receipt className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="font-medium text-sky-600">#{inv.billNo}</span>
                    {inv.status === 'VOIDED' && (
                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0">VOIDED</Badge>
                    )}
                    {(inv.refundedAmount ?? 0) > 0 && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-300 text-amber-700 bg-amber-50">Refunded</Badge>
                    )}
                    {inv.hasExchange && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-indigo-300 text-indigo-700 bg-indigo-50">
                            Exchanged{inv.replacementBillNo ? ` → #${inv.replacementBillNo}` : ''}
                        </Badge>
                    )}
                    {inv.isReplacementBill && (
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-purple-300 text-purple-700 bg-purple-50">
                            Replacement{inv.originalBillNo ? ` (Orig #${inv.originalBillNo})` : ''}
                        </Badge>
                    )}
                </button>
            )
        },
        {
            header: 'Customer',
            render: (inv: Invoice) => (
                <div>
                    <p className="font-medium text-sm text-slate-900">{inv.customer.name}</p>
                    <p className="text-xs text-muted-foreground">{inv.customer.phone}</p>
                </div>
            )
        },
        {
            header: 'Payment',
            render: (inv: Invoice) => (
                <Badge variant="secondary" className="font-medium text-[11px]">
                    {inv.isReplacementBill && inv.paymentMethod && inv.paymentMethod !== 'EXCHANGE'
                        ? `EXCH + ${inv.paymentMethod}`
                        : (inv.paymentMethod || 'CASH')}
                </Badge>
            ),
            mobileHidden: true
        },
        {
            header: 'Date',
            render: (inv: Invoice) => (
                <div className="text-sm text-muted-foreground">
                    {new Date(inv.createdAt).toLocaleDateString('en-IN', {
                        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                    })}
                </div>
            ),
            mobileHidden: true
        },
        {
            header: 'Items',
            render: (inv: Invoice) => (
                <Badge variant="secondary" className="font-normal text-xs">
                    {inv.itemCount} items
                </Badge>
            ),
            className: 'text-center',
            mobileHidden: true
        },
        {
            header: 'Total',
            render: (inv: Invoice) => (
                <div className="text-right">
                    <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">{formatCurrency(inv.total)}</span>
                    {(inv.exchangeCreditAmount ?? 0) > 0 && (
                        <div className="text-[10px] text-purple-600 dark:text-purple-400">
                            Exch Credit: -{formatCurrency(inv.exchangeCreditAmount || 0)}
                        </div>
                    )}
                </div>
            ),
            className: 'text-right'
        },
        {
            header: 'Actions',
            render: (inv: Invoice) => (
                <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" className="h-8" onClick={() => void handleViewInvoice(inv)}>
                        <Eye className="h-3.5 w-3.5 mr-1" /> View
                    </Button>
                </div>
            ),
            className: 'text-right',
            mobileHidden: true
        }
    ];

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 w-full">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Sales</h2>
                    <p className="text-muted-foreground text-xs hidden sm:block">
                        View and manage all sales records.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
                    <DateRangePicker />
                    <Button 
                        variant="outline" 
                        onClick={() => void handleExport()} 
                        disabled={exporting} 
                        className="h-9 px-2.5 sm:px-3"
                        aria-label="Export sales"
                    >
                        <Download className="h-4 w-4 sm:mr-2" />
                        <span className="hidden sm:inline">Export</span>
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <StatCard 
                    className="col-span-2 sm:col-span-1"
                    title="Total Sales" 
                    value={totalItems} 
                    icon={<Receipt className="h-4 w-4" />} 
                    loading={loading}
                    variant={totalItems > 0 ? 'success' : 'default'}
                />
                <StatCard 
                    title="Bill value (this page)" 
                    value={formatCurrency(totalRevenue)} 
                    icon={<TrendingUp className="h-4 w-4" />} 
                    loading={loading}
                />
                <StatCard 
                    title="Average bill (this page)" 
                    value={formatCurrency(avgInvoice)} 
                    icon={<Activity className="h-4 w-4" />} 
                    loading={loading}
                />
            </div>

            <Card className="border-slate-200/60 shadow-sm">
                <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative flex-1 max-w-md">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                        <input
                            type="text"
                            placeholder="Search by bill number, name, or phone..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full h-9 rounded-lg border border-slate-200 bg-background pl-9 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40 focus-visible:border-primary/40"
                        />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs">
                            {(['COMPLETED', 'VOIDED', 'ALL'] as const).map((st) => (
                                <button
                                    key={st}
                                    type="button"
                                    onClick={() => setStatusFilter(st)}
                                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                                        statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                                    }`}
                                >
                                    {st === 'COMPLETED' ? 'Active' : st === 'VOIDED' ? 'Voided' : 'All'}
                                </button>
                            ))}
                        </div>
                        <select
                            value={paymentFilter}
                            onChange={(e) => setPaymentFilter(e.target.value)}
                            aria-label="Filter by payment method"
                            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                        >
                            <option value="ALL">All Modes</option>
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI</option>
                            <option value="CARD">Card</option>
                            <option value="SPLIT">Split</option>
                            <option value="EXCHANGE">Exchange</option>
                        </select>
                    </div>
                </CardContent>
            </Card>

            {error && (
                <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm flex items-center gap-2 animate-in fade-in duration-200">
                    <AlertTriangle className="h-4 w-4" />
                    <span>{error}</span>
                </div>
            )}

            <div className="rounded-xl border bg-card overflow-hidden shadow-sm border-slate-200/60 dark:border-slate-800">
                <PaginatedTable
                    data={invoices}
                    columns={columns}
                    page={page}
                    total={totalItems}
                    onPageChange={setPage}
                    loading={loading}
                    itemsPerPage={limit}
                    onLimitChange={setLimit}
                    emptyMessage="No sales found for this period."
                    renderMobileCard={(inv) => (
                        <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                    <button
                                        onClick={() => void handleViewInvoice(inv)}
                                        className="flex items-center gap-1.5 hover:underline text-left outline-none min-w-0"
                                    >
                                        <Receipt className="h-4 w-4 text-muted-foreground shrink-0" />
                                        <span className="font-semibold text-sm text-sky-600">#{inv.billNo}</span>
                                    </button>
                                    {inv.status === 'VOIDED' && (
                                        <Badge variant="destructive" className="text-[10px] px-1.5 py-0">VOIDED</Badge>
                                    )}
                                    {(inv.refundedAmount ?? 0) > 0 && (
                                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-300 text-amber-700 bg-amber-50">Refunded</Badge>
                                    )}
                                    {inv.hasExchange && (
                                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-indigo-300 text-indigo-700 bg-indigo-50">
                                            Exchanged{inv.replacementBillNo ? ` → #${inv.replacementBillNo}` : ''}
                                        </Badge>
                                    )}
                                    {inv.isReplacementBill && (
                                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-purple-300 text-purple-700 bg-purple-50">
                                            Replacement{inv.originalBillNo ? ` (Orig #${inv.originalBillNo})` : ''}
                                        </Badge>
                                    )}
                                </div>
                                <div className="text-right shrink-0">
                                    <span className="font-bold text-sm text-slate-900">
                                        {formatCurrency(inv.total)}
                                    </span>
                                    {(inv.exchangeCreditAmount ?? 0) > 0 && (
                                        <div className="text-[10px] text-purple-600">
                                            Credit: -{formatCurrency(inv.exchangeCreditAmount || 0)}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <div className="min-w-0">
                                    <p className="font-medium text-foreground truncate">{inv.customer.name}</p>
                                    <p className="truncate">
                                        {new Date(inv.createdAt).toLocaleDateString('en-IN', {
                                            month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                                        })}
                                        {' · '}
                                        {inv.itemCount} items
                                        {' · '}
                                        {inv.isReplacementBill && inv.paymentMethod && inv.paymentMethod !== 'EXCHANGE'
                                            ? `EXCH + ${inv.paymentMethod}`
                                            : (inv.paymentMethod || 'CASH')}
                                    </p>
                                </div>
                                <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={() => void handleViewInvoice(inv)}>
                                    <Eye className="h-3.5 w-3.5 mr-1" /> View
                                </Button>
                            </div>
                        </div>
                    )}
                />
            </div>

            <ThermalReceiptModal
                invoice={selectedInvoice}
                open={!!selectedInvoice}
                onClose={handleCloseModal}
                loading={modalLoading}
            />
        </div>
    );
}
