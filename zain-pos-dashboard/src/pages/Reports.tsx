import * as React from 'react';
import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { FileSpreadsheet, FileText, Calendar, Layers, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { formatCurrency, formatCurrencyExact } from '@/lib/format';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { format, subMonths, addMonths, startOfMonth, endOfMonth } from 'date-fns';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { socket } from '@/lib/socket';
import { toast } from 'react-hot-toast';

interface GstSummary {
    count: number;
    subtotal: number;
    discount: number;
    netAmount?: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    totalTax: number;
    grandTotal: number;
}

interface GstInvoiceRow {
    id: string;
    billNo: string;
    createdAt: string;
    paymentMethod: string;
    status?: string;
    grossAmount?: number;
    subtotal?: number;
    discount?: number;
    netAmount?: number;
    amount?: number;
    grandTotal?: number;
}

interface GstResponse {
    summary: GstSummary;
    refundSummary?: { count: number; totalRefunded: number };
    daily: Array<{
        date: string;
        bills: number;
        billFrom?: string;
        billTo?: string;
        subtotal?: number;
        discount?: number;
        netAmount?: number;
        taxableValue: number;
        cgst: number;
        sgst: number;
        totalTax: number;
        grandTotal: number;
        cash?: number;
        upi?: number;
        card?: number;
    }>;
    slabs: Array<{
        rate: number;
        taxableValue: number;
        cgst: number;
        sgst: number;
        totalTax: number;
    }>;
    hsnSummary?: Array<{
        hsn: string;
        taxRate: number;
        quantity: number;
        taxableValue: number;
        cgst: number;
        sgst: number;
        totalTax: number;
        totalAmount: number;
    }>;
    sales: Array<
        GstInvoiceRow & {
            customerName?: string;
            subtotal: number;
            discount: number;
            netAmount?: number;
            taxableValue: number;
            cgst: number;
            sgst: number;
            totalTax: number;
        }
    >;
    cancelledInvoices?: GstInvoiceRow[];
}

interface ShopProfile {
    shopName: string;
    address: string;
    phone: string;
    gstin: string;
}

const FALLBACK_SHOP_PROFILE: ShopProfile = {
    shopName: 'Zain Gents Palace',
    address: '',
    phone: '',
    gstin: '',
};

function isCancelledStatus(status?: string) {
    return Boolean(status && ['VOIDED', 'CANCELLED', 'CANCELED'].includes(status.toUpperCase()));
}

function formatDate(value: string) {
    return new Date(value).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: '2-digit'
    });
}

interface MonthHeaderProps {
    selectedMonth: Date;
    onPrevMonth: () => void;
    onNextMonth: () => void;
    onSelectMonth: (month: Date) => void;
}

function MonthHeader({ selectedMonth, onPrevMonth, onNextMonth, onSelectMonth }: MonthHeaderProps) {
    const monthInputRef = useRef<HTMLInputElement | null>(null);

    const openMonthPicker = () => {
        const input = monthInputRef.current as (HTMLInputElement & { showPicker?: () => void }) | null;
        if (!input) return;
        if (typeof input.showPicker === 'function') {
            try {
                input.showPicker();
                return;
            } catch {
                // fallback below
            }
        }
        input.focus();
        input.click();
    };

    return (
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 w-full">
            <div className="min-w-0">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight">GST Reports</h2>
                <p className="text-muted-foreground text-xs hidden sm:block">
                    Generate GST-compliant sales reports.
                </p>
            </div>
            {/* Custom Month Picker */}
            <div className="flex items-center gap-1 shrink-0 relative z-20">
                <button
                    type="button"
                    onClick={onPrevMonth}
                    title="Previous Month"
                    aria-label="Previous Month"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 shrink-0"
                >
                    <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="relative">
                    <button
                        type="button"
                        onClick={openMonthPicker}
                        aria-label="Select month"
                        className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 select-none"
                    >
                        <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate max-w-[115px] sm:max-w-none">
                            {format(selectedMonth, 'MMMM yyyy')}
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>
                    <input
                        ref={monthInputRef}
                        type="month"
                        aria-label="Choose report month"
                        value={format(selectedMonth, 'yyyy-MM')}
                        onChange={(e) => {
                            if (e.target.value) {
                                const [yr, mo] = e.target.value.split('-').map(Number);
                                onSelectMonth(new Date(yr, mo - 1, 1));
                            }
                        }}
                        className="sr-only"
                        tabIndex={-1}
                    />
                </div>
                <button
                    type="button"
                    onClick={onNextMonth}
                    title="Next Month"
                    aria-label="Next Month"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50 shrink-0"
                >
                    <ChevronRight className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}

export default function Reports() {
    const [selectedMonth, setSelectedMonth] = useState<Date>(() => startOfMonth(new Date()));
    const dateRange = useMemo(() => {
        return {
            startDate: startOfMonth(selectedMonth),
            endDate: endOfMonth(selectedMonth),
            label: format(selectedMonth, 'MMMM yyyy')
        };
    }, [selectedMonth]);

    const handlePrevMonth = () => setSelectedMonth(prev => subMonths(prev, 1));
    const handleNextMonth = () => setSelectedMonth(prev => addMonths(prev, 1));

    const [shopSettings, setShopSettings] = useState<ShopProfile>(FALLBACK_SHOP_PROFILE);
    const [report, setReport] = useState<GstResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [reportType, setReportType] = useState<'detailed' | 'summary'>('summary');
    const [sortBy, setSortBy] = useState<'date' | 'billNo'>('date');
    const requestRef = useRef(0);

    useEffect(() => {
        api.get<ShopProfile>('/reports/shop-settings')
            .then((res) => {
                if (res.data?.shopName) setShopSettings(res.data);
            })
            .catch(() => {});
    }, []);

    const loadReport = useCallback(async () => {
        const request = ++requestRef.current;
        try {
            setLoading(true);
            setError(null);

            const params = new URLSearchParams();
            if (dateRange.startDate) params.append('startDate', dateRange.startDate.toISOString());
            if (dateRange.endDate) params.append('endDate', dateRange.endDate.toISOString());

            const response = await api.get<GstResponse>(`/reports/gst?${params.toString()}`);
            if (request !== requestRef.current) return;
            setReport(response.data);
        } catch (err) {
            if (request !== requestRef.current) return;
            console.error('Failed to load GST report:', err);
            setReport(null);
            setError('Reports could not be loaded. Check your connection and retry.');
        } finally {
            if (request === requestRef.current) {
                setLoading(false);
            }
        }
    }, [dateRange.startDate, dateRange.endDate]);

    useEffect(() => {
        void loadReport();
        return () => { requestRef.current++; };
    }, [loadReport]);

    // Auto-refresh on shared socket when POS syncs new sales or voids an invoice
    useEffect(() => {
        const refresh = () => { void loadReport(); };
        const onNotification = (n: any) => {
            if (n.type === 'invoice_deleted' || n.type === 'invoice_updated') refresh();
        };
        socket.on('sale:batch', refresh);
        socket.on('sale:voided', refresh);
        socket.on('sale:updated', refresh);
        socket.on('notification', onNotification);
        return () => {
            socket.off('sale:batch', refresh);
            socket.off('sale:voided', refresh);
            socket.off('sale:updated', refresh);
            socket.off('notification', onNotification);
        };
    }, [loadReport]);

    const sortedDaily = useMemo(() => {
        if (!report?.daily) return [];
        return [...report.daily].sort((a, b) => {
            if (sortBy === 'billNo') {
                const cmp = (a.billFrom || '').localeCompare(b.billFrom || '', undefined, {
                    numeric: true,
                    sensitivity: 'base',
                });
                if (cmp !== 0) return cmp;
            }
            return a.date.localeCompare(b.date);
        });
    }, [report?.daily, sortBy]);

    const sortedSales = useMemo(() => {
        if (!report?.sales) return [];
        return [...report.sales].sort((a, b) => {
            if (sortBy === 'billNo') {
                const cmp = (a.billNo || '').localeCompare(b.billNo || '', undefined, {
                    numeric: true,
                    sensitivity: 'base',
                });
                if (cmp !== 0) return cmp;
            }
            return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        });
    }, [report?.sales, sortBy]);

    const totals = React.useMemo(() => {
        if (!report) return null;
        const cash = report.daily.reduce((sum, d) => sum + (d.cash ?? 0), 0);
        const upi = report.daily.reduce((sum, d) => sum + (d.upi ?? 0), 0);
        const card = report.daily.reduce((sum, d) => sum + (d.card ?? 0), 0);
        return {
            ...report.summary,
            payment: { cash, upi, card }
        };
    }, [report]);

    const exportToPDF = () => {
        if (!report || !totals) {
            toast.error('No report data to export');
            return;
        }

        const doc = new jsPDF('landscape');
        const pageWidth = doc.internal.pageSize.getWidth();
        const dateRangeText = `From ${dateRange.startDate ? format(dateRange.startDate, 'dd/MM/yyyy') : 'All Time'} To ${dateRange.endDate ? format(dateRange.endDate, 'dd/MM/yyyy') : 'All Time'}`;

        // Professional header with shop details
        doc.setFontSize(16);
        doc.setFont('helvetica', 'bold');
        const shopNameWidth = doc.getTextWidth(shopSettings.shopName);
        doc.text(shopSettings.shopName, (pageWidth - shopNameWidth) / 2, 15);

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        const addressLines = (shopSettings.address || '').split('\n').filter(Boolean);
        let currentY = 22;
        addressLines.forEach(line => {
            const lineWidth = doc.getTextWidth(line);
            doc.text(line, (pageWidth - lineWidth) / 2, currentY);
            currentY += 4;
        });

        const contactParts = [
            shopSettings.phone ? `Ph: ${shopSettings.phone}` : '',
            shopSettings.gstin ? `GSTIN: ${shopSettings.gstin}` : ''
        ].filter(Boolean);
        if (contactParts.length > 0) {
            const contactInfo = contactParts.join('  |  ');
            const contactWidth = doc.getTextWidth(contactInfo);
            doc.text(contactInfo, (pageWidth - contactWidth) / 2, currentY);
            currentY += 2;
        }

        doc.setLineWidth(0.5);
        doc.line(14, currentY, pageWidth - 14, currentY);
        currentY += 5;

        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        const dateWidth = doc.getTextWidth(dateRangeText);
        doc.text(dateRangeText, (pageWidth - dateWidth) / 2, currentY);
        currentY += 5;

        if (reportType === 'summary') {
            doc.setFontSize(11);
            doc.setFont('helvetica', 'bold');
            doc.text('DAILY SALES SUMMARY (NET OF REFUNDS)', 14, currentY);
            currentY += 5;

            const summaryColumns = ['DATE', 'BILL FROM', 'BILL TO', 'BILLS', 'GROSS AMOUNT\n(incl. GST)', 'DISCOUNT', 'NET AMOUNT\n(incl. GST)', 'TAXABLE AMOUNT\n(excl. GST)', 'CGST', 'SGST', 'TOTAL GST', 'AMOUNT PAID', 'CASH', 'UPI', 'CARD'];

            const sortedSummaries = sortedDaily;

            const a = totals;
            const summaryNet = a.netAmount ?? (a.subtotal - a.discount);
            const grandTotalRow = [
                'GRAND TOTAL',
                '',
                '',
                a.count.toString(),
                a.subtotal.toFixed(2),
                a.discount.toFixed(2),
                summaryNet.toFixed(2),
                a.taxableValue.toFixed(2),
                a.cgst.toFixed(2),
                a.sgst.toFixed(2),
                a.totalTax.toFixed(2),
                a.grandTotal.toFixed(2),
                a.payment.cash.toFixed(2),
                a.payment.upi.toFixed(2),
                a.payment.card.toFixed(2),
            ];

            autoTable(doc, {
                startY: currentY,
                head: [summaryColumns],
                body: [...sortedSummaries.map((d) => {
                    const dayNet = d.netAmount ?? ((d.subtotal ?? 0) - (d.discount ?? 0));
                    return [
                        formatDate(d.date),
                        (d.billFrom || '').toString(),
                        (d.billTo || '').toString(),
                        d.bills.toString(),
                        (d.subtotal ?? 0).toFixed(2),
                        (d.discount ?? 0).toFixed(2),
                        dayNet.toFixed(2),
                        (d.taxableValue ?? 0).toFixed(2),
                        d.cgst.toFixed(2),
                        d.sgst.toFixed(2),
                        d.totalTax.toFixed(2),
                        d.grandTotal.toFixed(2),
                        (d.cash ?? 0).toFixed(2),
                        (d.upi ?? 0).toFixed(2),
                        (d.card ?? 0).toFixed(2),
                    ];
                }), grandTotalRow],
                theme: 'grid',
                styles: { fontSize: 7, cellPadding: 1 },
                headStyles: { fillColor: [240, 240, 240], textColor: [0, 0, 0], fontStyle: 'bold' },
                bodyStyles: { fillColor: [255, 255, 255] },
                didParseCell: function (data: any) {
                    if (data.row.index === sortedSummaries.length) {
                        data.cell.styles.fontStyle = 'bold';
                        data.cell.styles.fillColor = [200, 255, 200];
                    }
                }
            });
        } else {
            const saleColumns = ['DATE', 'BILL NO', 'GROSS AMOUNT\n(incl. GST)', 'DISCOUNT', 'NET AMOUNT\n(incl. GST)', 'TAXABLE AMOUNT\n(excl. GST)', 'CGST', 'SGST', 'TOTAL GST', 'AMOUNT PAID', 'PAYMENT'];

            const a = totals;
            const summaryNet = a.netAmount ?? (a.subtotal - a.discount);
            const grandTotalRow = [
                'GRAND TOTAL',
                `${a.count} bills`,
                a.subtotal.toFixed(2),
                a.discount.toFixed(2),
                summaryNet.toFixed(2),
                a.taxableValue.toFixed(2),
                a.cgst.toFixed(2),
                a.sgst.toFixed(2),
                a.totalTax.toFixed(2),
                a.grandTotal.toFixed(2),
                'All modes',
            ];

            autoTable(doc, {
                startY: currentY,
                head: [saleColumns],
                body: [...sortedSales.map((sale) => {
                    const netAmount = sale.netAmount ?? (sale.subtotal - sale.discount);
                    const totalGst = sale.totalTax ?? 0;
                    const taxableAmount = sale.taxableValue ?? (netAmount - totalGst);
                    const cgst = sale.cgst ?? (totalGst / 2);
                    const sgst = sale.sgst ?? (totalGst / 2);

                    return [
                        formatDate(sale.createdAt),
                        sale.billNo,
                        sale.subtotal.toFixed(2),
                        sale.discount.toFixed(2),
                        netAmount.toFixed(2),
                        taxableAmount.toFixed(2),
                        cgst.toFixed(2),
                        sgst.toFixed(2),
                        totalGst.toFixed(2),
                        (sale.grandTotal ?? 0).toFixed(2),
                        sale.paymentMethod === 'SPLIT' && (sale as any).payments?.length
                            ? (sale as any).payments.map((p: any) => `${p.paymentMode} ₹${Number(p.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(' + ')
                            : sale.paymentMethod,
                    ];
                }), grandTotalRow],
                theme: 'grid',
                styles: { fontSize: 8, cellPadding: 1 },
                headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
                bodyStyles: { fillColor: [255, 255, 255] },
                didParseCell: function (data: any) {
                    if (data.row.index === sortedSales.length) {
                        data.cell.styles.fontStyle = 'bold';
                        data.cell.styles.fillColor = [220, 220, 220];
                    }
                }
            });
        }

        doc.save(`GST-${reportType === 'summary' ? 'Summary' : 'Detailed'}-${dateRange.startDate ? format(dateRange.startDate, 'dd-MM-yyyy') : 'AllTime'}-to-${dateRange.endDate ? format(dateRange.endDate, 'dd-MM-yyyy') : 'AllTime'}.pdf`);
    };

    const exportToExcel = () => {
        if (!report || !totals) {
            toast.error('No report data to export');
            return;
        }

        const wb = XLSX.utils.book_new();
        const dateRangeText = `From ${dateRange.startDate ? format(dateRange.startDate, 'dd/MM/yyyy') : 'All Time'} To ${dateRange.endDate ? format(dateRange.endDate, 'dd/MM/yyyy') : 'All Time'}`;
        const a = totals;
        const summaryNet = a.netAmount ?? (a.subtotal - a.discount);

        const contactLine = [
            shopSettings.phone ? `Ph: ${shopSettings.phone}` : '',
            shopSettings.gstin ? `GSTIN: ${shopSettings.gstin}` : ''
        ].filter(Boolean).join('  |  ');

        if (reportType === 'summary') {
            const summaryHeader = ['DATE', 'BILL FROM', 'BILL TO', 'BILLS', 'GROSS AMOUNT (incl. GST)', 'DISCOUNT', 'NET AMOUNT (incl. GST)', 'TAXABLE AMOUNT (excl. GST)', 'CGST', 'SGST', 'TOTAL GST', 'AMOUNT PAID', 'CASH', 'UPI', 'CARD'];

            const sortedSummaries = sortedDaily;

            const data = [
                [shopSettings.shopName],
                ...(shopSettings.address ? [[shopSettings.address.replace(/\n+/g, ', ')]] : []),
                ...(contactLine ? [[contactLine]] : []),
                [],
                [dateRangeText],
                [],
                ['DAILY SALES SUMMARY (NET OF REFUNDS)'],
                summaryHeader,
                ...sortedSummaries.map((d) => [
                    formatDate(d.date),
                    d.billFrom || '', d.billTo || '', d.bills,
                    d.subtotal ?? 0, d.discount ?? 0, d.netAmount ?? ((d.subtotal ?? 0) - (d.discount ?? 0)),
                    d.taxableValue,
                    d.cgst, d.sgst, d.totalTax, d.grandTotal,
                    d.cash ?? 0, d.upi ?? 0, d.card ?? 0,
                ]),
                ['GRAND TOTAL', '', '', a.count, a.subtotal, a.discount, summaryNet, a.taxableValue, a.cgst, a.sgst, a.totalTax, a.grandTotal, a.payment.cash, a.payment.upi, a.payment.card],
            ];

            const ws = XLSX.utils.aoa_to_sheet(data);
            XLSX.utils.book_append_sheet(wb, ws, 'Daily Summary');
        } else {
            const header = ['DATE & TIME', 'BILL NO', 'CUSTOMER', 'GROSS AMOUNT (incl. GST)', 'DISCOUNT', 'NET AMOUNT (incl. GST)', 'TAXABLE AMOUNT (excl. GST)', 'CGST', 'SGST', 'TOTAL GST', 'AMOUNT PAID', 'PAYMENT'];

            const data = [
                [shopSettings.shopName],
                ...(shopSettings.address ? [[shopSettings.address.replace(/\n+/g, ', ')]] : []),
                ...(contactLine ? [[contactLine]] : []),
                [],
                [dateRangeText],
                [],
                ['DETAILED INVOICE REPORT'],
                header,
                ...sortedSales.map((sale) => {
                    const netAmount = sale.netAmount ?? (sale.subtotal - sale.discount);
                    const totalGst = sale.totalTax ?? 0;
                    const taxableAmount = sale.taxableValue ?? (netAmount - totalGst);
                    const cgst = sale.cgst ?? (totalGst / 2);
                    const sgst = sale.sgst ?? (totalGst / 2);

                    return [
                        formatDate(sale.createdAt),
                        sale.billNo,
                        sale.customerName || 'Walk-in Customer',
                        sale.subtotal,
                        sale.discount,
                        netAmount,
                        taxableAmount,
                        cgst,
                        sgst,
                        totalGst,
                        sale.grandTotal ?? 0,
                        sale.paymentMethod === 'SPLIT' && (sale as any).payments?.length
                            ? (sale as any).payments.map((p: any) => `${p.paymentMode} ₹${Number(p.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(' + ')
                            : sale.paymentMethod,
                    ];
                }),
                ['GRAND TOTAL', '', '', a.subtotal, a.discount, summaryNet, a.taxableValue, a.cgst, a.sgst, a.totalTax, a.grandTotal, ''],
                [],
                ['PAYMENT BREAKDOWN'],
                ['Cash', a.payment.cash],
                ['UPI', a.payment.upi],
                ['Card', a.payment.card],
            ];

            const ws = XLSX.utils.aoa_to_sheet(data);
            XLSX.utils.book_append_sheet(wb, ws, 'Detailed Report');
        }

        if (report.hsnSummary && report.hsnSummary.length > 0) {
            const hsnSheet = XLSX.utils.aoa_to_sheet([
                ['HSN CODE', 'GST RATE %', 'QTY', 'TAXABLE VALUE', 'CGST', 'SGST', 'TOTAL TAX', 'TOTAL AMOUNT'],
                ...report.hsnSummary.map(h => [h.hsn, h.taxRate, h.quantity, h.taxableValue, h.cgst, h.sgst, h.totalTax, h.totalAmount])
            ]);
            XLSX.utils.book_append_sheet(wb, hsnSheet, 'HSN Summary');
        }

        XLSX.writeFile(wb, `GST-${reportType === 'summary' ? 'Summary' : 'Detailed'}-${dateRange.startDate ? format(dateRange.startDate, 'dd-MM-yyyy') : 'AllTime'}-to-${dateRange.endDate ? format(dateRange.endDate, 'dd-MM-yyyy') : 'AllTime'}.xlsx`);
    };

    if (error) {
        return (
            <div className="flex-1 space-y-4 w-full max-w-full min-w-0">
                <MonthHeader
                    selectedMonth={selectedMonth}
                    onPrevMonth={handlePrevMonth}
                    onNextMonth={handleNextMonth}
                    onSelectMonth={setSelectedMonth}
                />
                <div role="alert" className="border border-destructive rounded-md p-5 text-destructive">
                    {error}{' '}
                    <button className="underline font-semibold" onClick={() => void loadReport()}>
                        Retry
                    </button>
                </div>
            </div>
        );
    }

    if (loading || !report) {
        return (
            <div className="flex-1 space-y-4 w-full max-w-full min-w-0">
                <MonthHeader
                    selectedMonth={selectedMonth}
                    onPrevMonth={handlePrevMonth}
                    onNextMonth={handleNextMonth}
                    onSelectMonth={setSelectedMonth}
                />
                <div className="flex items-center justify-center p-24 text-muted-foreground animate-pulse text-sm">
                    Loading GST report details...
                </div>
            </div>
        );
    }

    const cancelledInvoices = report.cancelledInvoices ?? report.sales.filter((sale) => isCancelledStatus(sale.status)).map((sale) => ({
        id: sale.id,
        billNo: sale.billNo,
        createdAt: sale.createdAt,
        grossAmount: sale.grossAmount ?? sale.grandTotal ?? sale.amount ?? 0,
        discount: sale.discount ?? 0,
        amount: sale.amount ?? sale.grandTotal ?? 0,
        status: sale.status ?? 'VOIDED',
        paymentMethod: sale.paymentMethod
    }));

    return (
        <div className="flex-1 space-y-4 w-full max-w-full pb-6 min-w-0">
            {/* Header & Controls */}
            <div className="flex flex-col gap-4 w-full">
                <MonthHeader
                    selectedMonth={selectedMonth}
                    onPrevMonth={handlePrevMonth}
                    onNextMonth={handleNextMonth}
                    onSelectMonth={setSelectedMonth}
                />

                {/* Controls Container */}
                <div className="flex flex-col gap-3 w-full sm:flex-row sm:items-center sm:justify-between sm:flex-wrap">
                    {/* Toggles */}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center w-full sm:w-auto">
                        <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 p-1 bg-slate-100 w-full sm:inline-flex sm:w-auto">
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-pressed={reportType === 'summary'}
                                className={cn(
                                    "h-9 sm:h-7 text-xs rounded-lg transition-all",
                                    reportType === 'summary'
                                        ? "bg-white text-slate-900 shadow-sm font-semibold hover:bg-white"
                                        : "text-slate-500 hover:text-slate-900"
                                )}
                                onClick={() => setReportType('summary')}
                            >
                                Summary
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-pressed={reportType === 'detailed'}
                                className={cn(
                                    "h-9 sm:h-7 text-xs rounded-lg transition-all",
                                    reportType === 'detailed'
                                        ? "bg-white text-slate-900 shadow-sm font-semibold hover:bg-white"
                                        : "text-slate-500 hover:text-slate-900"
                                )}
                                onClick={() => setReportType('detailed')}
                            >
                                Detailed
                            </Button>
                        </div>

                        <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 p-1 bg-slate-100 w-full sm:inline-flex sm:w-auto">
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-pressed={sortBy === 'date'}
                                className={cn(
                                    "h-9 sm:h-7 text-xs rounded-lg transition-all",
                                    sortBy === 'date'
                                        ? "bg-white text-slate-900 shadow-sm font-semibold hover:bg-white"
                                        : "text-slate-500 hover:text-slate-900"
                                )}
                                onClick={() => setSortBy('date')}
                            >
                                By Date
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-pressed={sortBy === 'billNo'}
                                className={cn(
                                    "h-9 sm:h-7 text-xs rounded-lg transition-all",
                                    sortBy === 'billNo'
                                        ? "bg-white text-slate-900 shadow-sm font-semibold hover:bg-white"
                                        : "text-slate-500 hover:text-slate-900"
                                )}
                                onClick={() => setSortBy('billNo')}
                            >
                                By Bill No
                            </Button>
                        </div>
                    </div>

                    {/* Export Buttons */}
                    <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:w-auto">
                        <Button
                            type="button"
                            onClick={exportToPDF}
                            className="h-9 px-3 bg-red-600 hover:bg-red-700 text-white font-semibold text-xs rounded-xl shadow-sm w-full sm:w-auto"
                        >
                            <FileText className="mr-1.5 h-3.5 w-3.5" />
                            PDF ({reportType === 'summary' ? 'Summary' : 'Detailed'})
                        </Button>
                        <Button
                            type="button"
                            onClick={exportToExcel}
                            className="h-9 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-sm w-full sm:w-auto"
                        >
                            <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
                            Excel ({reportType === 'summary' ? 'Summary' : 'Detailed'})
                        </Button>
                    </div>
                </div>
            </div>

            {/* Stat Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 w-full max-w-full">
                {/* Total Bills */}
                <Card className="shadow-sm overflow-hidden w-full max-w-full">
                    <CardHeader className="p-3.5 sm:p-5 pb-2">
                        <CardDescription className="text-xs font-medium text-muted-foreground">Total Bills</CardDescription>
                        <CardTitle className="text-lg sm:text-2xl font-bold truncate">{report.summary.count}</CardTitle>
                    </CardHeader>
                </Card>

                {/* Taxable Value */}
                <Card className="shadow-sm overflow-hidden w-full max-w-full">
                    <CardHeader className="p-3.5 sm:p-5 pb-2">
                        <CardDescription className="text-xs font-medium text-muted-foreground">Taxable Value</CardDescription>
                        <CardTitle className="text-lg sm:text-2xl font-bold truncate">{formatCurrencyExact(report.summary.taxableValue)}</CardTitle>
                    </CardHeader>
                </Card>

                {/* Total GST */}
                <Card className="shadow-sm overflow-hidden w-full max-w-full">
                    <CardHeader className="p-3.5 sm:p-5 pb-2">
                        <CardDescription className="text-xs font-medium text-muted-foreground">Total GST</CardDescription>
                        <CardTitle className="text-lg sm:text-2xl font-bold truncate">{formatCurrencyExact(report.summary.totalTax)}</CardTitle>
                    </CardHeader>
                </Card>

                {/* Grand Total */}
                <Card className="shadow-sm overflow-hidden w-full max-w-full">
                    <CardHeader className="p-3.5 sm:p-5 pb-2">
                        <CardDescription className="text-xs font-medium text-muted-foreground">Grand Total</CardDescription>
                        <CardTitle className="text-lg sm:text-2xl font-bold truncate">{formatCurrencyExact(report.summary.grandTotal)}</CardTitle>
                    </CardHeader>
                </Card>
            </div>

            {report.refundSummary && report.refundSummary.count > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                        <strong>Refund Adjustments Applied:</strong> {report.refundSummary.count} refund(s) totaling{' '}
                        {formatCurrency(report.refundSummary.totalRefunded)} have been deducted from the net GST figures above.
                    </span>
                </div>
            )}

            {/* Primary Report Section driven by Summary vs Detailed */}
            {reportType === 'summary' ? (
                <Card className="overflow-hidden w-full max-w-full">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-2">
                        <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <CardTitle className="text-base font-semibold">Daily Sales Summary</CardTitle>
                                <Badge variant="secondary" className="text-[10px] font-medium">
                                    Sorted {sortBy === 'billNo' ? 'by Bill No' : 'by Date'}
                                </Badge>
                            </div>
                            <CardDescription className="text-xs">
                                Sales and payment breakdown by day ({sortedDaily.length} day{sortedDaily.length === 1 ? '' : 's'}).
                            </CardDescription>
                        </div>
                        <button
                            type="button"
                            onClick={() => setReportType('detailed')}
                            className="text-xs font-semibold text-primary hover:underline"
                        >
                            View {sortedSales.length} itemized bills →
                        </button>
                    </CardHeader>
                    <CardContent className="pt-2 p-0 w-full max-w-full">
                        {/* Mobile Cards */}
                        <div className="divide-y sm:hidden">
                            {sortedDaily.length === 0 ? (
                                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                                    No sales found for this period.
                                </div>
                            ) : (
                                sortedDaily.map((day) => (
                                    <div key={day.date} className="report-daily-card p-3.5 space-y-2">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="text-sm font-semibold text-slate-900">{formatDate(day.date)}</div>
                                                <div className="text-xs text-muted-foreground">
                                                    {day.bills} bills (#{day.billFrom || '—'} – #{day.billTo || '—'})
                                                </div>
                                            </div>
                                            <div className="text-right">
                                                <div className="text-sm font-bold text-slate-900">{formatCurrency(day.grandTotal)}</div>
                                                <div className="text-[11px] text-muted-foreground">
                                                    Tax {formatCurrency(day.totalTax)}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                            <span className="rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                                                Cash {formatCurrency(day.cash ?? 0)}
                                            </span>
                                            <span className="rounded bg-violet-50 px-2 py-0.5 font-medium text-violet-700">
                                                UPI {formatCurrency(day.upi ?? 0)}
                                            </span>
                                            <span className="rounded bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
                                                Card {formatCurrency(day.card ?? 0)}
                                            </span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                        {/* Desktop Table */}
                        <div className="hidden sm:block overflow-x-auto w-full max-w-full">
                            <Table className="min-w-[900px] w-full">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-6">Date</TableHead>
                                        <TableHead className="text-center">Bill From</TableHead>
                                        <TableHead className="text-center">Bill To</TableHead>
                                        <TableHead className="text-center">Bills</TableHead>
                                        <TableHead className="text-right">Taxable</TableHead>
                                        <TableHead className="text-right">CGST</TableHead>
                                        <TableHead className="text-right">SGST</TableHead>
                                        <TableHead className="text-right font-semibold">Grand Total</TableHead>
                                        <TableHead className="text-right text-emerald-600">Cash</TableHead>
                                        <TableHead className="text-right text-violet-600">UPI</TableHead>
                                        <TableHead className="pr-6 text-right text-blue-600">Card</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {sortedDaily.length === 0 ? (
                                        <TableRow>
                                            <TableCell className="pl-6 py-8 text-center text-muted-foreground" colSpan={11}>
                                                No sales found for this period.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        sortedDaily.map((day) => (
                                            <TableRow key={day.date}>
                                                <TableCell className="pl-6 font-medium text-sm">{formatDate(day.date)}</TableCell>
                                                <TableCell className="text-center text-xs text-muted-foreground">#{day.billFrom || '—'}</TableCell>
                                                <TableCell className="text-center text-xs text-muted-foreground">#{day.billTo || '—'}</TableCell>
                                                <TableCell className="text-center font-semibold text-sm">{day.bills}</TableCell>
                                                <TableCell className="text-right text-sm">{formatCurrencyExact(day.taxableValue)}</TableCell>
                                                <TableCell className="text-right text-xs text-muted-foreground">{formatCurrencyExact(day.cgst)}</TableCell>
                                                <TableCell className="text-right text-xs text-muted-foreground">{formatCurrencyExact(day.sgst)}</TableCell>
                                                <TableCell className="text-right font-semibold text-sm">{formatCurrencyExact(day.grandTotal)}</TableCell>
                                                <TableCell className="text-right text-xs text-emerald-600">{formatCurrency(day.cash ?? 0)}</TableCell>
                                                <TableCell className="text-right text-xs text-violet-600">{formatCurrency(day.upi ?? 0)}</TableCell>
                                                <TableCell className="pr-6 text-right text-xs text-blue-600">{formatCurrency(day.card ?? 0)}</TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    </CardContent>
                </Card>
            ) : (
                <Card className="overflow-hidden w-full max-w-full">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                        <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <CardTitle className="text-base font-semibold">Detailed Invoice Matrix</CardTitle>
                                <Badge variant="secondary" className="text-[10px] font-medium">
                                    Sorted {sortBy === 'billNo' ? 'by Bill No' : 'by Date'}
                                </Badge>
                            </div>
                            <CardDescription className="text-xs">
                                Itemized tax ledger for all {sortedSales.length} invoice{sortedSales.length === 1 ? '' : 's'}.
                            </CardDescription>
                        </div>
                        <button
                            type="button"
                            onClick={() => setReportType('summary')}
                            className="text-xs font-semibold text-primary hover:underline"
                        >
                            ← Back to Daily Summary
                        </button>
                    </CardHeader>
                    <CardContent className="pt-2 p-0 w-full">
                        {/* Mobile Cards */}
                        <div className="divide-y sm:hidden">
                            {sortedSales.length === 0 ? (
                                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                                    No transactions found.
                                </div>
                            ) : (
                                sortedSales.map((sale) => (
                                    <div key={sale.id} className="report-sale-card p-3.5 space-y-1.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <span className="report-bill-no text-sm font-bold text-slate-900">#{sale.billNo}</span>
                                                    <Badge variant="outline" className="text-[10px] font-medium">
                                                        {sale.paymentMethod}
                                                    </Badge>
                                                </div>
                                                <div className="text-xs text-muted-foreground truncate">
                                                    {sale.customerName || 'Walk-in'} • {formatDate(sale.createdAt)}
                                                </div>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <div className="text-sm font-bold text-slate-900">{formatCurrencyExact(sale.grandTotal ?? 0)}</div>
                                                <div className="text-[11px] text-muted-foreground">
                                                    Tax {formatCurrencyExact(sale.totalTax)}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                                            <span>Taxable: {formatCurrencyExact(sale.taxableValue)}</span>
                                            <span>CGST: {formatCurrencyExact(sale.cgst)}</span>
                                            <span>SGST: {formatCurrencyExact(sale.sgst)}</span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                        {/* Desktop Table */}
                        <div className="hidden sm:block overflow-x-auto w-full">
                            <Table className="min-w-[820px] w-full">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-6">Bill No</TableHead>
                                        <TableHead>Date</TableHead>
                                        <TableHead>Customer</TableHead>
                                        <TableHead>Mode</TableHead>
                                        <TableHead className="text-right">Taxable</TableHead>
                                        <TableHead className="text-right">CGST</TableHead>
                                        <TableHead className="text-right">SGST</TableHead>
                                        <TableHead className="text-right">Tax</TableHead>
                                        <TableHead className="pr-6 text-right font-semibold text-sm">Total Amount</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {sortedSales.length === 0 ? (
                                        <TableRow>
                                            <TableCell className="pl-6 py-8 text-center text-muted-foreground" colSpan={9}>
                                                No transactions found.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        sortedSales.map((sale) => (
                                            <TableRow key={sale.id}>
                                                <TableCell className="pl-6 font-medium text-sm">#{sale.billNo}</TableCell>
                                                <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                                                    {formatDate(sale.createdAt)}
                                                </TableCell>
                                                <TableCell className="text-sm">{sale.customerName || 'Walk-in'}</TableCell>
                                                <TableCell className="text-xs">
                                                    <Badge variant="outline" className="text-[10px] font-medium">
                                                        {sale.paymentMethod}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-right text-sm">{formatCurrencyExact(sale.taxableValue)}</TableCell>
                                                <TableCell className="text-right text-xs text-muted-foreground">{formatCurrencyExact(sale.cgst)}</TableCell>
                                                <TableCell className="text-right text-xs text-muted-foreground">{formatCurrencyExact(sale.sgst)}</TableCell>
                                                <TableCell className="text-right text-xs text-muted-foreground">{formatCurrencyExact(sale.totalTax)}</TableCell>
                                                <TableCell className="pr-6 text-right font-semibold text-sm">{formatCurrencyExact(sale.grandTotal ?? 0)}</TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    </CardContent>
                </Card>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full max-w-full">
                {/* Slab Partitioning */}
                <Card className="overflow-hidden w-full max-w-full">
                    <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <div className="space-y-1">
                            <CardTitle className="text-base font-semibold">Tax by Slabs</CardTitle>
                            <CardDescription className="text-xs">GST breakdown by percentage.</CardDescription>
                        </div>
                        <Layers className="h-4 w-4 text-muted-foreground" />
                    </CardHeader>
                    <CardContent className="pt-4 p-0 w-full">
                        <div className="overflow-x-auto w-full">
                            <Table className="w-full">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-6">Tax Rate</TableHead>
                                        <TableHead className="text-right">Taxable Amount</TableHead>
                                        <TableHead className="pr-6 text-right">CGST / SGST</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {report.slabs.length === 0 ? (
                                        <TableRow>
                                            <TableCell className="pl-6 py-8 text-center text-muted-foreground" colSpan={3}>
                                                No tax slab data.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        report.slabs.map((slab) => (
                                            <TableRow key={slab.rate}>
                                                <TableCell className="pl-6">
                                                    <Badge variant="secondary" className="font-normal text-xs">
                                                        {slab.rate}%
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-right text-sm">{formatCurrency(slab.taxableValue)}</TableCell>
                                                <TableCell className="pr-6 text-right text-muted-foreground text-xs">
                                                    {formatCurrency(slab.cgst)} / {formatCurrency(slab.sgst)}
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    </CardContent>
                </Card>

                {/* Cancelled Invoices */}
                <Card className="overflow-hidden w-full max-w-full">
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <div className="space-y-1">
                            <CardTitle className="text-base font-semibold">Cancelled Invoices</CardTitle>
                            <CardDescription className="text-xs">Voided bills listed for reference only.</CardDescription>
                        </div>
                    </CardHeader>
                    <CardContent className="pt-4 p-0 w-full">
                        <div className="overflow-x-auto w-full">
                            <Table className="w-full">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-6">Bill No</TableHead>
                                        <TableHead>Date</TableHead>
                                        <TableHead className="text-right">Amount</TableHead>
                                        <TableHead className="pr-6">Status</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {cancelledInvoices.length === 0 ? (
                                        <TableRow>
                                            <TableCell className="pl-6 py-8 text-center text-muted-foreground" colSpan={4}>
                                                No cancelled invoices found.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        (reportType === 'summary' ? cancelledInvoices.slice(0, 5) : cancelledInvoices).map((invoice) => (
                                            <TableRow key={invoice.id}>
                                                <TableCell className="pl-6 font-medium text-sm">#{invoice.billNo}</TableCell>
                                                <TableCell className="text-xs text-muted-foreground">{formatDate(invoice.createdAt)}</TableCell>
                                                <TableCell className="text-right text-sm">{formatCurrency(invoice.amount ?? 0)}</TableCell>
                                                <TableCell className="pr-6">
                                                    <Badge variant="destructive" className="font-normal text-[10px] px-1.5 py-0">
                                                        {invoice.status ?? 'VOIDED'}
                                                    </Badge>
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {report.hsnSummary && report.hsnSummary.length > 0 && (
                <Card className="overflow-hidden w-full max-w-full">
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                        <div className="space-y-1">
                            <CardTitle className="text-base font-semibold">HSN / GSTR-1 Summary</CardTitle>
                            <CardDescription className="text-xs">Item-wise net taxable value and GST grouped by HSN code and slab.</CardDescription>
                        </div>
                    </CardHeader>
                    <CardContent className="p-0 w-full">
                        <div className="overflow-x-auto w-full">
                            <Table className="min-w-[680px] w-full">
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="pl-6">HSN Code</TableHead>
                                        <TableHead className="text-center">Rate</TableHead>
                                        <TableHead className="text-right">Qty</TableHead>
                                        <TableHead className="text-right">Taxable Value</TableHead>
                                        <TableHead className="text-right">CGST</TableHead>
                                        <TableHead className="text-right">SGST</TableHead>
                                        <TableHead className="pr-6 text-right font-semibold">Total Value</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {report.hsnSummary.map((hsn) => (
                                        <TableRow key={`${hsn.hsn}-${hsn.taxRate}`}>
                                            <TableCell className="pl-6 font-medium text-sm">{hsn.hsn || 'N/A'}</TableCell>
                                            <TableCell className="text-center text-xs">{hsn.taxRate}%</TableCell>
                                            <TableCell className="text-right text-sm">{hsn.quantity}</TableCell>
                                            <TableCell className="text-right text-sm">{formatCurrency(hsn.taxableValue)}</TableCell>
                                            <TableCell className="text-right text-xs text-muted-foreground">{formatCurrency(hsn.cgst)}</TableCell>
                                            <TableCell className="text-right text-xs text-muted-foreground">{formatCurrency(hsn.sgst)}</TableCell>
                                            <TableCell className="pr-6 text-right font-semibold text-sm">{formatCurrency(hsn.totalAmount)}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </div>
                    </CardContent>
                </Card>
            )}

            <p className="text-[11px] text-muted-foreground pl-1">
                Note: Cancelled invoices are excluded from GST calculations.
            </p>
        </div>
    );
}
