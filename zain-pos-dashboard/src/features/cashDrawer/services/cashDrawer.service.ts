import api from '@/lib/api';

export interface CashDrawerTxItem {
    id: string;
    registerId: string;
    type: 'CASH_IN' | 'CASH_OUT' | string;
    category: string;
    amount: number;
    note: string;
    createdAt: string;
    register?: {
        date: string;
        status: string;
    };
}

export interface CashRegisterRecord {
    id: string;
    date: string;
    openedAt: string;
    closedAt: string | null;
    openingFloat: number;
    closingExpected: number | null;
    closingActual: number | null;
    difference: number | null;
    status: 'OPEN' | 'CLOSED' | string;
    notes: string | null;
    cashIn?: number;
    cashOut?: number;
    cashSales?: number | null;
    transactions: CashDrawerTxItem[];
}

export interface CashLedgerEntry {
    id: string;
    type: 'CASH_SALE' | 'CASH_REFUND' | 'CASH_IN' | 'CASH_OUT' | string;
    category: string;
    amount: number;
    note: string;
    createdAt: string;
    billNo?: string;
}

export interface CashDrawerSummary {
    todayStr: string;
    register: CashRegisterRecord | null;
    openingFloat: number;
    isEstimatedFloat?: boolean;
    floatSourceDate?: string | null;
    yesterdayClosingActual?: number | null;
    grossCashSales: number;
    cashRefunds: number;
    netCashSales: number;
    cashIn: number;
    cashOut: number;
    expectedCash: number;
    isPreviousDayUnclosed: boolean;
    unclosedRegisterDate: string | null;
    totalClosedCount?: number;
    ledger: CashLedgerEntry[];
    metrics30d: {
        closedShifts: number;
        netVariance: number;
        shortageShifts: number;
    };
}

export const cashDrawerService = {
    async getSummary(): Promise<CashDrawerSummary> {
        const res = await api.get<CashDrawerSummary>('/cash-drawer/summary');
        return res.data;
    },

    async getRegisters(params?: { mode?: 'history' | 'all'; status?: string; limit?: number }): Promise<CashRegisterRecord[]> {
        const res = await api.get<CashRegisterRecord[]>('/cash-drawer/registers', { params });
        return res.data;
    },

    async getTransactions(params?: { type?: string; category?: string; limit?: number }): Promise<CashDrawerTxItem[]> {
        const res = await api.get<CashDrawerTxItem[]>('/cash-drawer/transactions', { params });
        return res.data;
    }
};
