export interface AuditLogUser {
    id?: string;
    name: string;
    role: string;
    username?: string;
}

export interface AuditLogRecord {
    id: string;
    action: string;
    details: string;
    userId: string | null;
    user?: AuditLogUser | null;
    createdAt: string | Date;
}

export type AuditCategory = 'sales' | 'inventory' | 'financial' | 'messaging' | 'auth' | 'system';
export type CategoryFilter = 'ALL' | AuditCategory;
export type SeverityLevel = 'ALL' | 'CRITICAL' | 'WARNING' | 'FINANCIAL' | 'INFO';

export interface ItemChangeDetail {
    type: 'ADDED' | 'REMOVED' | 'QTY_CHANGED' | 'RATE_CHANGED';
    name: string;
    variant?: string;
    oldQty?: number;
    newQty?: number;
    oldRate?: number;
    newRate?: number;
    rate?: number;
}

export interface ExchangeItemDetail {
    name: string;
    variant?: string;
    qty: number;
    rate?: number;
    total?: number;
}

export interface RefundItemDetail {
    name: string;
    variant?: string;
    qty: number;
    amount: number;
}

export interface SaleDiffDetails {
    version?: number;
    type?: string;
    invoiceNo?: string;
    summary?: string;
    totals?: {
        before: {
            grandTotal?: number;
            subtotal?: number;
            discount?: number;
            discountPercent?: number;
            taxAmount?: number;
            itemCount?: number;
            paymentMethod?: string;
            customerName?: string;
            customerPhone?: string;
        };
        after: {
            grandTotal?: number;
            subtotal?: number;
            discount?: number;
            discountPercent?: number;
            taxAmount?: number;
            itemCount?: number;
            paymentMethod?: string;
            customerName?: string;
            customerPhone?: string;
        };
    };
    itemChanges?: ItemChangeDetail[];
    payment?: {
        before: {
            method: string;
            paidAmount?: number;
            payments?: Array<{ paymentMode: string; amount: number }>;
        };
        after: {
            method: string;
            paidAmount?: number;
            payments?: Array<{ paymentMode: string; amount: number }>;
        };
    };
    originalBillNo?: string;
    replacementBillNo?: string;
    returnedItems?: ExchangeItemDetail[];
    replacementItems?: ExchangeItemDetail[];
    returnedTotal?: number;
    replacementTotal?: number;
    differenceAmount?: number;
    netPayable?: number;
    exchangeCreditApplied?: number;
    paymentMethod?: string;
    customerName?: string;
    billNo?: string;
    refundAmount?: number;
    reason?: string;
    refundPayments?: Array<{ paymentMode: string; amount: number }>;
    refundedItems?: RefundItemDetail[];
    remarks?: string;
}

export interface CashRegisterDiffDetails {
    actionType: 'REOPEN' | 'CLOSE' | 'CANCEL' | 'ENTRY' | 'OPEN' | 'FLOAT' | 'OTHER';
    openingFloat?: number;
    previousFloat?: number;
    expectedCash?: number;
    actualCashCounted?: number;
    difference?: number;
    notes?: string;
    cancelReason?: string;
    originalEntry?: {
        type?: string;
        category?: string;
        amount?: number;
        note?: string;
        createdAt?: string;
    };
    rawPayload?: any;
}

export interface StructuredAuditDetail {
    version?: number;
    type?: string;
    category?: AuditCategory;
    summary?: string;
    source?: string;
    entity?: {
        kind?: string;
        id?: string;
        label?: string;
        code?: string;
        billNo?: string;
    };
    metrics?: Record<string, string | number | boolean | null | undefined>;
    before?: Record<string, any>;
    after?: Record<string, any>;
    reason?: string;
    notes?: string;
    metadata?: Record<string, any>;
}

export interface ParsedLogInfo {
    narrative: string;
    invoiceNo?: string;
    amount?: string;
    percentage?: string;
    reason?: string;
    targetUser?: string;
    diff?: SaleDiffDetails;
    cashDetails?: CashRegisterDiffDetails;
    structured?: StructuredAuditDetail;
    rawJson?: any;
}

export const CATEGORY_MAP: Record<AuditCategory, string[]> = {
    sales: [
        'SALE_CREATE', 'SALE_COMPLETED', 'SALE_REFUND', 'REFUND', 'SALE_RETURN',
        'SALE_VOID', 'SALE_DELETE', 'SALE_UPDATE', 'SALE_CUSTOMER_UPDATE',
        'DISCOUNT_APPLIED', 'PRICE_OVERRIDE', 'BACKDATED_SALE', 'EXCHANGE',
        'PAYMENT_UPDATE', 'RECEIPT_REPRINT',
        'CREDIT_NOTE_ISSUE', 'CREDIT_NOTE_REDEEM', 'CREDIT_NOTE_CANCEL',
        'CUSTOMER_CREATE', 'CUSTOMER_UPDATE', 'CUSTOMER_DELETE', 'CUSTOMER_RESTORE',
        'RETURN_STOCK_ROUTE', 'REMOTE_SALE_RESTORED',
    ],
    inventory: [
        'LABEL_PRINT', 'STOCK_ADD', 'STOCK_ADJUST', 'INVENTORY_ADJUSTMENT',
        'TRACKED_STOCK_ADJUSTED', 'STOCK_ENTRY_SAVED', 'STOCK_AUDIT_PREPARED',
        'STOCK_BATCH_POSTED', 'STOCK_AUDIT_SETUP_CHANGED',
        'STOCK_DRAFT_CREATE', 'STOCK_DRAFT_SAVE', 'STOCK_DRAFT_CANCEL',
        'EXCEL_AUDIT_COMMIT',
        'PRODUCT_CREATE', 'PRODUCT_UPDATE', 'PRODUCT_DELETE', 'BULK_TAX_UPDATE',
        'CATEGORY_CREATE', 'CATEGORY_UPDATE', 'CATEGORY_DELETE',
        'INVENTORY_ALERT', 'LOW_STOCK',
        'PURCHASE_RECEIVE', 'PURCHASE_RETURN', 'PURCHASE_CORRECTION',
        'PURCHASE_CANCEL', 'SUPPLIER_UPSERT',
        'REMOTE_PRODUCT_CREATED', 'REMOTE_PRODUCT_UPDATED', 'REMOTE_PRODUCT_DEACTIVATED',
        'AI_MANAGER_PRICE_UPDATE', 'AI_MANAGER_STOP_VARIANT',
        'AI_MANAGER_PURCHASE_DRAFT', 'AI_MANAGER_CLEARANCE_DRAFT',
        'MOBILE_MANAGER_APPLY_SAFE_PRICE', 'MOBILE_MANAGER_DEACTIVATE_VARIANT',
        'MCP_MANAGER_APPLY_SAFE_PRICE', 'MCP_MANAGER_DEACTIVATE_VARIANT',
    ],
    financial: [
        'CASH_DRAWER_OPEN', 'CASH_DRAWER_CLOSE', 'SHIFT_START', 'SHIFT_END',
        'CASH_RECONCILIATION', 'CASH_REGISTER_OPEN', 'CASH_REGISTER_CLOSE',
        'CASH_REGISTER_REOPEN', 'CASH_REGISTER_ENTRY', 'CASH_REGISTER_CANCEL',
        'CASH_DRAWER_REOPEN', 'CASH_DRAWER_ENTRY', 'REGISTER_ADJUST_FLOAT',
        'EXPENSE_CREATE', 'EXPENSE_CLASSIFY', 'EXPENSE_EXCLUDE', 'EXPENSE_VOID',
        'PURCHASE_PAY', 'PURCHASE_REFUND',
    ],
    messaging: [
        'CAMPAIGN_SENT', 'INVOICE_MESSAGE_SENT', 'STORE_CREDIT_MESSAGE_SENT',
    ],
    auth: [
        'USER_LOGIN', 'USER_LOGOUT', 'LOGIN_FAILED', 'PASSWORD_CHANGE',
        'REMOTE_PASSWORD_UPDATED', 'PERMISSION_CHANGE',
        'USER_CREATE', 'USER_CREATED', 'REMOTE_USER_CREATED',
        'USER_UPDATE', 'USER_UPDATED', 'REMOTE_USER_UPDATED',
        'USER_DELETE', 'USER_DELETED',
        'USER_SESSIONS_REVOKED', 'AI_MCP_SESSIONS_REVOKED',
        'DASHBOARD_USER_SET', 'DASHBOARD_LOGIN_RESET',
        'MCP_PERSONAL_TOKEN_CREATED', 'MCP_OAUTH_AUTHORIZED', 'MCP_OAUTH_TOKEN_REVOKED',
    ],
    system: [
        'DATA_SYNC', 'SYNC_SALES', 'SYNC_USERS', 'SYNC_CUSTOMERS',
        'SYNC_INVENTORY', 'SYNC_INVENTORY_MOVEMENTS',
        'REPORT_GENERATED', 'SETTINGS_CHANGE', 'SETTING_UPDATE',
        'REMOTE_SETTING_UPDATED', 'LABEL_TEMPLATE_SAVED', 'TEST_PRINT',
        'BACKUP_CREATED', 'BACKUP_RESTORED', 'DATA_IMPORT',
        'AI_MANAGER_CONFIG_UPDATED', 'AI_MANAGER_IDEA_STATUS',
        'MCP_MANAGER_IDEA_STATUS', 'MCP_MANAGER_CANCEL_DIRECTIVE',
    ],
};

const EXACT_ACTION_TO_CATEGORY = new Map<string, AuditCategory>();
for (const [cat, list] of Object.entries(CATEGORY_MAP) as Array<[AuditCategory, string[]]>) {
    for (const act of list) {
        EXACT_ACTION_TO_CATEGORY.set(act, cat);
    }
}

export const ACTION_TITLES: Record<string, string> = {
    SALE_CREATE: 'Sale Completed',
    SALE_COMPLETED: 'Sale Completed',
    SALE_VOID: 'Sale Voided',
    SALE_REFUND: 'Sale Refunded',
    REFUND: 'Sale Refunded',
    SALE_RETURN: 'Return Processed',
    SALE_UPDATE: 'Sale Modified',
    SALE_CUSTOMER_UPDATE: 'Bill Customer Linked',
    DISCOUNT_APPLIED: 'Discount Applied',
    PRICE_OVERRIDE: 'Price Override',
    BACKDATED_SALE: 'Backdated Sale',
    EXCHANGE: 'Item Exchange',
    PAYMENT_UPDATE: 'Payment Updated',
    RECEIPT_REPRINT: 'Receipt Reprinted',
    CREDIT_NOTE_ISSUE: 'Store Credit Issued',
    CREDIT_NOTE_REDEEM: 'Store Credit Redeemed',
    CREDIT_NOTE_CANCEL: 'Store Credit Cancelled',
    CUSTOMER_CREATE: 'Customer Added',
    CUSTOMER_UPDATE: 'Customer Updated',
    CUSTOMER_DELETE: 'Customer Deleted',
    CUSTOMER_RESTORE: 'Customer Restored',
    RETURN_STOCK_ROUTE: 'Return Stock Routed',
    REMOTE_SALE_RESTORED: 'Sale Restored (Cloud)',

    LABEL_PRINT: 'Labels Printed',
    LABEL_TEMPLATE_SAVED: 'Label Template Saved',
    TEST_PRINT: 'Test Print Sent',
    STOCK_ADD: 'Stock Added',
    STOCK_ADJUST: 'Stock Adjusted',
    INVENTORY_ADJUSTMENT: 'Stock Recounted',
    TRACKED_STOCK_ADJUSTED: 'Tracked Stock Adjusted',
    STOCK_ENTRY_SAVED: 'Stock Entry Saved',
    STOCK_AUDIT_PREPARED: 'Audit Style Prepared',
    STOCK_BATCH_POSTED: 'Stock Batch Posted',
    STOCK_AUDIT_SETUP_CHANGED: 'Audit Setup Updated',
    STOCK_DRAFT_CREATE: 'Stock Draft Created',
    STOCK_DRAFT_SAVE: 'Stock Draft Saved',
    STOCK_DRAFT_CANCEL: 'Stock Draft Cancelled',
    EXCEL_AUDIT_COMMIT: 'Excel Audit Uploaded',
    PRODUCT_CREATE: 'Product Created',
    PRODUCT_UPDATE: 'Product Updated',
    PRODUCT_DELETE: 'Product Deleted',
    BULK_TAX_UPDATE: 'Bulk GST Updated',
    CATEGORY_CREATE: 'Category Created',
    CATEGORY_UPDATE: 'Category Updated',
    CATEGORY_DELETE: 'Category Deleted',
    INVENTORY_ALERT: 'Low Stock Alert',
    LOW_STOCK: 'Low Stock',
    PURCHASE_RECEIVE: 'Purchase Received',
    PURCHASE_PAY: 'Supplier Payment',
    PURCHASE_RETURN: 'Supplier Return',
    PURCHASE_CORRECTION: 'Purchase Corrected',
    PURCHASE_CANCEL: 'Purchase Cancelled',
    PURCHASE_REFUND: 'Supplier Refund',
    SUPPLIER_UPSERT: 'Supplier Saved',
    REMOTE_PRODUCT_CREATED: 'Product Created (Cloud)',
    REMOTE_PRODUCT_UPDATED: 'Product Updated (Cloud)',
    REMOTE_PRODUCT_DEACTIVATED: 'Product Deleted (Cloud)',
    AI_MANAGER_PRICE_UPDATE: 'AI Price Update',
    AI_MANAGER_STOP_VARIANT: 'AI Stopped Variant',
    AI_MANAGER_PURCHASE_DRAFT: 'AI Purchase Draft',
    AI_MANAGER_CLEARANCE_DRAFT: 'AI Clearance Draft',
    MOBILE_MANAGER_APPLY_SAFE_PRICE: 'Mobile Price Approval',
    MOBILE_MANAGER_DEACTIVATE_VARIANT: 'Mobile Stop Approval',
    MCP_MANAGER_APPLY_SAFE_PRICE: 'MCP Price Action',
    MCP_MANAGER_DEACTIVATE_VARIANT: 'MCP Stop Action',

    CASH_DRAWER_OPEN: 'Drawer Opened',
    CASH_DRAWER_CLOSE: 'Drawer Closed',
    SHIFT_START: 'Shift Started',
    SHIFT_END: 'Shift Ended',
    CASH_RECONCILIATION: 'Cash Reconciled',
    CASH_REGISTER_OPEN: 'Register Opened',
    CASH_REGISTER_CLOSE: 'Register Closed',
    CASH_REGISTER_REOPEN: 'Register Reopened',
    CASH_DRAWER_REOPEN: 'Register Reopened',
    CASH_REGISTER_ENTRY: 'Cash Drawer Entry',
    CASH_DRAWER_ENTRY: 'Cash Drawer Entry',
    CASH_REGISTER_CANCEL: 'Cash Entry Deleted',
    REGISTER_ADJUST_FLOAT: 'Opening Float Adjusted',
    EXPENSE_CREATE: 'Expense Recorded',
    EXPENSE_CLASSIFY: 'Expense Classified',
    EXPENSE_EXCLUDE: 'Expense Excluded',
    EXPENSE_VOID: 'Expense Voided',

    CAMPAIGN_SENT: 'Campaign Sent',
    INVOICE_MESSAGE_SENT: 'Invoice Sent',
    STORE_CREDIT_MESSAGE_SENT: 'Store Credit Sent',

    USER_LOGIN: 'Staff Login',
    USER_LOGOUT: 'Staff Logout',
    LOGIN_FAILED: 'Failed Login Attempt',
    PASSWORD_CHANGE: 'Password Changed',
    REMOTE_PASSWORD_UPDATED: 'Password Changed (Cloud)',
    PERMISSION_CHANGE: 'Permissions Changed',
    USER_CREATE: 'Staff Created',
    USER_CREATED: 'Staff Created',
    REMOTE_USER_CREATED: 'Staff Created (Cloud)',
    USER_UPDATE: 'Staff Updated',
    USER_UPDATED: 'Staff Updated',
    REMOTE_USER_UPDATED: 'Staff Updated (Cloud)',
    USER_DELETE: 'Staff Deactivated',
    USER_DELETED: 'Staff Deactivated',
    USER_SESSIONS_REVOKED: 'Sessions Revoked',
    AI_MCP_SESSIONS_REVOKED: 'AI Sessions Revoked',
    DASHBOARD_USER_SET: 'Dashboard Login Set',
    DASHBOARD_LOGIN_RESET: 'Dashboard Login Reset',
    MCP_PERSONAL_TOKEN_CREATED: 'MCP Token Created',
    MCP_OAUTH_AUTHORIZED: 'AI App Authorized',
    MCP_OAUTH_TOKEN_REVOKED: 'AI Token Revoked',

    DATA_SYNC: 'Cloud Sync',
    SYNC_SALES: 'Sales Synced',
    SYNC_USERS: 'Users Synced',
    SYNC_CUSTOMERS: 'Customers Synced',
    SYNC_INVENTORY: 'Inventory Synced',
    SYNC_INVENTORY_MOVEMENTS: 'Stock Movements Synced',
    REPORT_GENERATED: 'Data Exported',
    SETTINGS_CHANGE: 'Settings Updated',
    SETTING_UPDATE: 'Settings Updated',
    REMOTE_SETTING_UPDATED: 'Settings Updated (Cloud)',
    BACKUP_CREATED: 'Database Backup',
    BACKUP_RESTORED: 'Database Restored',
    DATA_IMPORT: 'Data Imported',
    AI_MANAGER_CONFIG_UPDATED: 'AI Guardrails Saved',
    AI_MANAGER_IDEA_STATUS: 'AI Idea Updated',
    MCP_MANAGER_IDEA_STATUS: 'MCP Idea Updated',
    MCP_MANAGER_CANCEL_DIRECTIVE: 'MCP Action Cancelled',
};

export function formatActionTitle(action: string): string {
    const clean = String(action || '').trim().toUpperCase();
    if (!clean) return 'System Event';
    if (ACTION_TITLES[clean]) return ACTION_TITLES[clean];
    return clean
        .split('_')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
}

export function getActionCategory(action: string, details?: string): AuditCategory {
    const act = String(action || '').trim().toUpperCase();

    if (details && details.trim().startsWith('{')) {
        try {
            const parsed = JSON.parse(details);
            if (parsed?.type === 'CUSTOMER_UPDATE') return 'sales';
            if (parsed?.category && Object.prototype.hasOwnProperty.call(CATEGORY_MAP, parsed.category)) {
                return parsed.category as AuditCategory;
            }
        } catch {
            // ignore JSON peek error
        }
    }

    const exact = EXACT_ACTION_TO_CATEGORY.get(act);
    if (exact) return exact;

    if (act.includes('EXPENSE') || act.includes('REGISTER') || act.includes('DRAWER') || act.includes('SHIFT') || act === 'PURCHASE_PAY' || act === 'PURCHASE_REFUND') {
        return 'financial';
    }
    if (act.includes('CAMPAIGN') || act.includes('MESSAGE_SENT') || act.includes('WHATSAPP')) {
        return 'messaging';
    }
    if (act.includes('LABEL') || act.includes('PRODUCT') || act.includes('STOCK') || act.includes('PURCHASE') || act.includes('SUPPLIER') || act.includes('CATEGORY') || act.includes('EXCEL_AUDIT')) {
        return 'inventory';
    }
    if (act.includes('LOGIN') || act.includes('LOGOUT') || act.includes('PASSWORD') || act.includes('PERMISSION') || act.includes('USER_') || act.includes('SESSION') || act.includes('OAUTH') || act.includes('TOKEN')) {
        return 'auth';
    }
    if (act.includes('SALE') || act.includes('REFUND') || act.includes('EXCHANGE') || act.includes('PAYMENT') || act.includes('DISCOUNT') || act.includes('OVERRIDE') || act.includes('CUSTOMER') || act.includes('CREDIT_NOTE') || act.includes('REPRINT')) {
        return 'sales';
    }
    return 'system';
}

export function getActionSeverity(action: string): Exclude<SeverityLevel, 'ALL'> {
    const act = String(action || '').trim().toUpperCase();

    if (
        act.includes('VOID') ||
        act.includes('DELETE') ||
        act.includes('FAILED') ||
        act.includes('REFUND') ||
        act.includes('RETURN') ||
        act.includes('PERMISSION') ||
        act.includes('PASSWORD') ||
        act === 'BACKUP_RESTORED' ||
        act === 'PURCHASE_CANCEL' ||
        act === 'CREDIT_NOTE_CANCEL' ||
        act === 'CASH_REGISTER_CANCEL' ||
        act === 'USER_SESSIONS_REVOKED' ||
        act === 'AI_MCP_SESSIONS_REVOKED'
    ) {
        return 'CRITICAL';
    }

    if (
        act.includes('DISCOUNT') ||
        act.includes('OVERRIDE') ||
        act.includes('ADJUST') ||
        act.includes('ALERT') ||
        act.includes('CANCEL') ||
        act === 'BACKDATED_SALE' ||
        act === 'CASH_REGISTER_REOPEN' ||
        act === 'CASH_DRAWER_REOPEN' ||
        act === 'EXPENSE_EXCLUDE' ||
        act === 'BULK_TAX_UPDATE' ||
        act === 'AI_MANAGER_STOP_VARIANT'
    ) {
        return 'WARNING';
    }

    if (
        act.includes('SHIFT') ||
        act.includes('RECONCIL') ||
        act.includes('EXCHANGE') ||
        act.includes('PAYMENT') ||
        act.includes('REGISTER') ||
        act.includes('DRAWER') ||
        act.includes('CASH') ||
        act.includes('EXPENSE') ||
        act.includes('PURCHASE') ||
        act.includes('CREDIT_NOTE')
    ) {
        return 'FINANCIAL';
    }

    return 'INFO';
}

export function isRoutineLoginAction(action: string): boolean {
    const act = String(action || '').trim().toUpperCase();
    return act === 'USER_LOGIN' || act === 'USER_LOGOUT';
}

export function isSyncNoiseAction(action: string): boolean {
    const act = String(action || '').trim().toUpperCase();
    return act.startsWith('SYNC_') || act === 'DATA_SYNC';
}

export const fmtIn = (n: number | undefined | null): string =>
    Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function parseAuditLog(log: AuditLogRecord): ParsedLogInfo {
    const act = String(log.action || '').toUpperCase();
    const det = String(log.details || '');
    const operator = log.user?.name || (log.userId ? 'Staff Member' : 'System');

    let diff: SaleDiffDetails | undefined;
    let cashDetails: CashRegisterDiffDetails | undefined;
    let structured: StructuredAuditDetail | undefined;
    let invoiceNo: string | undefined;
    let amount: string | undefined;
    let percentage: string | undefined;
    let reason: string | undefined;
    let targetUser: string | undefined;
    let narrative = det;
    let rawJson: any;

    const trimmed = det.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
            const parsedJson = JSON.parse(trimmed);
            rawJson = parsedJson;

            // 1. Sale Modifications (item/totals diff)
            if (parsedJson.type === 'SALE_UPDATE' || parsedJson.totals) {
                diff = parsedJson;
                invoiceNo = parsedJson.invoiceNo || parsedJson.billNo;
                const beforeTotal = parsedJson.totals?.before?.grandTotal;
                const afterTotal = parsedJson.totals?.after?.grandTotal;
                amount = afterTotal !== undefined ? String(afterTotal) : undefined;

                const delta = afterTotal !== undefined && beforeTotal !== undefined ? afterTotal - beforeTotal : 0;
                const deltaStr = delta !== 0 ? ` (${delta > 0 ? '+' : '-'}₹${fmtIn(Math.abs(delta))})` : '';
                const itemsDeltaStr = parsedJson.itemChanges?.length
                    ? ` • ${parsedJson.itemChanges.map((c: any) => {
                        if (c.type === 'ADDED') return `+${c.name}${c.variant ? ` (${c.variant})` : ''} x${c.newQty || 1}`;
                        if (c.type === 'REMOVED') return `-${c.name}${c.variant ? ` (${c.variant})` : ''} x${c.oldQty || 1}`;
                        if (c.type === 'QTY_CHANGED') return `${c.name} qty ${c.oldQty}→${c.newQty}`;
                        if (c.type === 'RATE_CHANGED') return `${c.name} rate ₹${c.oldRate}→₹${c.newRate}`;
                        return c.name;
                    }).join(', ')}`
                    : '';

                const beforeCustName = parsedJson.totals?.before?.customerName;
                const afterCustName = parsedJson.totals?.after?.customerName;
                const beforeCustPhone = parsedJson.totals?.before?.customerPhone;
                const afterCustPhone = parsedJson.totals?.after?.customerPhone;

                const beforeCust = [beforeCustName, beforeCustPhone].filter(Boolean).join(' • ') || 'Walk-in Customer';
                const afterCust = [afterCustName, afterCustPhone].filter(Boolean).join(' • ') || 'Walk-in Customer';
                const custChanged = (beforeCustName || '') !== (afterCustName || '') || (beforeCustPhone || '') !== (afterCustPhone || '');
                const custDeltaStr = custChanged ? ` • Customer: "${beforeCust}" → "${afterCust}"` : '';

                narrative = `Bill #${invoiceNo || ''} was modified by ${operator}: Total ₹${beforeTotal?.toFixed(2) || '?'} → ₹${afterTotal?.toFixed(2) || '?'}${deltaStr}${custDeltaStr}${itemsDeltaStr}`;
            } else if (parsedJson.type === 'CUSTOMER_UPDATE' || act === 'SALE_CUSTOMER_UPDATE') {
                invoiceNo = parsedJson.billNo || parsedJson.invoiceNo || parsedJson.entity?.billNo;
                targetUser = parsedJson.customerName || parsedJson.after?.customerName;
                structured = parsedJson;
                narrative = parsedJson.summary
                    ? `${parsedJson.summary}`
                    : `Customer linked on Bill #${invoiceNo || '?'}: ${targetUser || 'Walk-in Customer'} (by ${operator}).`;
            } else if (parsedJson.type === 'PAYMENT_UPDATE' || parsedJson.payment) {
                diff = parsedJson;
                invoiceNo = parsedJson.invoiceNo;
                amount = parsedJson.payment?.after?.paidAmount !== undefined ? String(parsedJson.payment.after.paidAmount) : undefined;
                narrative = `Payment method for Bill #${invoiceNo || ''} was updated by ${operator}: ${parsedJson.payment?.before?.method || 'N/A'} → ${parsedJson.payment?.after?.method || 'N/A'}`;
            } else if (parsedJson.type === 'EXCHANGE' || parsedJson.returnedItems || parsedJson.replacementItems) {
                diff = parsedJson;
                invoiceNo = parsedJson.originalBillNo || parsedJson.replacementBillNo;
                amount = parsedJson.replacementTotal !== undefined
                    ? String(parsedJson.replacementTotal)
                    : (parsedJson.returnedTotal !== undefined ? String(parsedJson.returnedTotal) : undefined);

                const returnedSummary = (parsedJson.returnedItems || []).map((i: any) => `${i.name} x${i.qty}`).join(', ');
                const replacementSummary = (parsedJson.replacementItems || []).map((i: any) => `${i.name} x${i.qty}`).join(', ');
                const diffAmt = Number(parsedJson.differenceAmount || 0);
                const diffStr = diffAmt > 0
                    ? ` (+₹${fmtIn(diffAmt)} paid)`
                    : diffAmt < 0
                    ? ` (-₹${fmtIn(Math.abs(diffAmt))} store credit / refunded)`
                    : ' (Equal Value: ₹0.00)';

                narrative = `Item exchange processed by ${operator}: Returned ${returnedSummary || 'items'} (Bill #${parsedJson.originalBillNo || '?'}) for ${replacementSummary || 'items'}${parsedJson.replacementBillNo ? ` (Replacement Bill #${parsedJson.replacementBillNo})` : ''}${diffStr}.`;
            } else if (parsedJson.type === 'REFUND' || parsedJson.refundedItems) {
                diff = parsedJson;
                invoiceNo = parsedJson.billNo;
                amount = parsedJson.refundAmount !== undefined ? String(parsedJson.refundAmount) : undefined;
                reason = parsedJson.reason;
                const refundedSummary = (parsedJson.refundedItems || []).map((i: any) => `${i.name} x${i.qty}`).join(', ');
                narrative = `Refund of ₹${parsedJson.refundAmount?.toFixed(2) || '0.00'} processed by ${operator} for Bill #${invoiceNo || ''}${refundedSummary ? `: ${refundedSummary}` : ''}${reason ? ` · Reason: ${reason}` : ''}.`;
            } else if (
                act.includes('REGISTER') ||
                act.includes('DRAWER') ||
                parsedJson.action === 'reopen' ||
                parsedJson.action === 'close' ||
                parsedJson.action === 'cancel' ||
                parsedJson.action === 'entry' ||
                parsedJson.reopenedFromId !== undefined ||
                parsedJson.openingFloat !== undefined
            ) {
                let inputData = parsedJson.input;
                if (typeof inputData === 'string') {
                    try { inputData = JSON.parse(inputData); } catch {}
                }

                if (act === 'REGISTER_ADJUST_FLOAT' || parsedJson.actionType === 'FLOAT') {
                    const nextFloat = Number(parsedJson.after?.openingFloat ?? parsedJson.openingFloat ?? 0);
                    const prevFloat = parsedJson.before?.openingFloat !== undefined ? Number(parsedJson.before.openingFloat) : undefined;
                    amount = nextFloat.toFixed(2);
                    cashDetails = {
                        actionType: 'FLOAT',
                        openingFloat: nextFloat,
                        previousFloat: prevFloat,
                        rawPayload: parsedJson,
                    };
                    narrative = parsedJson.summary || `Opening float adjusted by ${operator}${prevFloat !== undefined ? ` from ₹${fmtIn(prevFloat)}` : ''} to ₹${fmtIn(nextFloat)}.`;
                } else if (act.includes('REOPEN') || parsedJson.action === 'reopen' || parsedJson.reopenedFromId !== undefined) {
                    const floatVal = parsedJson.result?.register?.openingFloat ?? parsedJson.openingFloat ?? inputData?.openingFloat;
                    const floatNum = floatVal !== undefined ? Number(floatVal) : undefined;
                    amount = floatNum !== undefined ? floatNum.toFixed(2) : undefined;
                    cashDetails = {
                        actionType: 'REOPEN',
                        openingFloat: floatNum,
                        rawPayload: parsedJson,
                    };
                    narrative = parsedJson.summary || `Cash register reopened by ${operator}${floatNum !== undefined ? ` with opening float ₹${fmtIn(floatNum)}` : ''}.`;
                } else if (act.includes('CLOSE') || parsedJson.action === 'close') {
                    const actual = parsedJson.actualCashCounted ?? parsedJson.result?.actualCashCounted ?? inputData?.actualCashCounted ?? parsedJson.closingActual;
                    const expected = parsedJson.expectedCash ?? parsedJson.result?.expected ?? inputData?.expectedCash ?? parsedJson.closingExpected;
                    const diffVal = parsedJson.difference ?? parsedJson.result?.difference ?? (actual !== undefined && expected !== undefined ? Number(actual) - Number(expected) : undefined);
                    const closeNotes = parsedJson.notes || inputData?.notes || '';

                    const actualNum = actual !== undefined ? Number(actual) : undefined;
                    const expectedNum = expected !== undefined ? Number(expected) : undefined;
                    const diffNum = diffVal !== undefined ? Number(diffVal) : undefined;

                    amount = actualNum !== undefined ? actualNum.toFixed(2) : undefined;
                    reason = closeNotes || undefined;

                    let diffStr = '';
                    if (diffNum !== undefined) {
                        if (diffNum === 0) diffStr = ' (Exact match: ₹0.00 difference)';
                        else if (diffNum > 0) diffStr = ` (+₹${fmtIn(diffNum)} surplus)`;
                        else diffStr = ` (-₹${fmtIn(Math.abs(diffNum))} shortage)`;
                    }

                    cashDetails = {
                        actionType: 'CLOSE',
                        actualCashCounted: actualNum,
                        expectedCash: expectedNum,
                        difference: diffNum,
                        notes: closeNotes,
                        rawPayload: parsedJson,
                    };

                    narrative = parsedJson.summary || `Cash register closed by ${operator}: Counted cash ₹${fmtIn(actualNum ?? 0)}${expectedNum !== undefined ? ` vs. Expected ₹${fmtIn(expectedNum)}` : ''}${diffStr}${closeNotes ? ` · Note: "${closeNotes}"` : ''}.`;
                } else if (act.includes('CANCEL') || parsedJson.action === 'cancel') {
                    const orig = parsedJson.originalEntry || parsedJson.result?.originalEntry || inputData?.originalEntry || {};
                    const cancelReason = parsedJson.cancelReason ?? parsedJson.result?.reason ?? inputData?.reason ?? orig.cancelReason ?? '';
                    const txAmt = orig.amount ?? parsedJson.amount ?? inputData?.amount;
                    const txAmtNum = txAmt !== undefined ? Number(txAmt) : undefined;
                    const txType = orig.type ?? parsedJson.type ?? inputData?.type ?? 'CASH_TRANSACTION';
                    const txCat = orig.category ?? parsedJson.category ?? inputData?.category ?? '';
                    const txNote = orig.note ?? parsedJson.note ?? inputData?.note ?? '';

                    amount = txAmtNum !== undefined ? txAmtNum.toFixed(2) : undefined;
                    reason = cancelReason || undefined;

                    const typeLabel = txType === 'CASH_IN' ? 'Cash In (Deposit)' : txType === 'CASH_OUT' ? 'Cash Out (Expense)' : 'Cash Transaction';
                    const catLabel = txCat ? txCat.replace(/_/g, ' ').toLowerCase() : '';

                    cashDetails = {
                        actionType: 'CANCEL',
                        cancelReason,
                        originalEntry: {
                            type: txType,
                            category: txCat,
                            amount: txAmtNum,
                            note: txNote,
                            createdAt: orig.createdAt,
                        },
                        rawPayload: parsedJson,
                    };

                    narrative = parsedJson.summary || `Cancelled ${typeLabel}${catLabel ? ` [${catLabel}]` : ''} of ₹${fmtIn(txAmtNum ?? 0)} by ${operator}${cancelReason ? ` · Reason: "${cancelReason}"` : ''}${txNote ? ` · Note: "${txNote}"` : ''}.`;
                } else if (act.includes('ENTRY') || parsedJson.action === 'entry') {
                    const entryType = parsedJson.originalEntry?.type ?? parsedJson.txType ?? parsedJson.type ?? inputData?.type ?? 'CASH_IN';
                    const entryCat = parsedJson.originalEntry?.category ?? parsedJson.entryCategory ?? parsedJson.category ?? inputData?.category ?? '';
                    const entryAmt = parsedJson.originalEntry?.amount ?? parsedJson.amount ?? inputData?.amount ?? 0;
                    const entryAmtNum = Number(entryAmt);
                    const entryNote = parsedJson.originalEntry?.note ?? parsedJson.notes ?? parsedJson.note ?? inputData?.note ?? inputData?.notes ?? '';

                    amount = entryAmtNum.toFixed(2);
                    reason = entryNote || undefined;

                    const typeLabel = entryType === 'CASH_IN' ? 'Cash In' : 'Cash Out';
                    const catLabel = entryCat ? entryCat.replace(/_/g, ' ').toLowerCase() : '';

                    cashDetails = {
                        actionType: 'ENTRY',
                        originalEntry: {
                            type: entryType,
                            category: entryCat,
                            amount: entryAmtNum,
                            note: entryNote,
                        },
                        rawPayload: parsedJson,
                    };

                    narrative = parsedJson.summary || `Recorded ${typeLabel}${catLabel ? ` [${catLabel}]` : ''} of ₹${fmtIn(entryAmtNum)} by ${operator}${entryNote ? ` · Note: "${entryNote}"` : ''}.`;
                } else {
                    const floatNum = Number(parsedJson.openingFloat || 0);
                    amount = floatNum.toFixed(2);
                    reason = parsedJson.notes || undefined;
                    cashDetails = {
                        actionType: 'OPEN',
                        openingFloat: floatNum,
                        notes: parsedJson.notes,
                        rawPayload: parsedJson,
                    };
                    narrative = parsedJson.summary || `Cash drawer opened by ${operator} with float ₹${fmtIn(floatNum)}${parsedJson.notes ? ` · Note: "${parsedJson.notes}"` : ''}.`;
                }
            } else if (act.includes('CUSTOMER')) {
                structured = parsedJson;
                targetUser = parsedJson.customerName || parsedJson.entity?.label;
                if (parsedJson.summary) {
                    narrative = String(parsedJson.summary);
                } else if (act.includes('UPDATE')) {
                    narrative = `Customer "${parsedJson.previousName || parsedJson.customerName}" profile updated by ${operator}.`;
                } else if (act.includes('CREATE')) {
                    narrative = `New customer "${parsedJson.customerName}" registered by ${operator}.`;
                } else if (act.includes('DELETE')) {
                    narrative = `Customer "${parsedJson.customerName}" removed by ${operator}.`;
                }
            } else {
                // Structured v2 generic & domain payloads (LABEL_PRINT, STOCK_*, EXPENSE_*, PURCHASE_*, PRODUCT_*, etc.)
                structured = parsedJson;
                invoiceNo = parsedJson.billNo || parsedJson.invoiceNo || parsedJson.entity?.billNo || parsedJson.invoiceNumber;
                reason = parsedJson.reason || parsedJson.notes;
                if (parsedJson.amount !== undefined) amount = String(parsedJson.amount);
                else if (parsedJson.amountPaise !== undefined) amount = (Number(parsedJson.amountPaise) / 100).toFixed(2);
                else if (parsedJson.totalPaise !== undefined) amount = (Number(parsedJson.totalPaise) / 100).toFixed(2);
                else if (parsedJson.discountAmount !== undefined) amount = String(parsedJson.discountAmount);
                if (parsedJson.discountPercent !== undefined) percentage = `${parsedJson.discountPercent}%`;
                if (parsedJson.targetUsername || parsedJson.targetUser) {
                    targetUser = String(parsedJson.targetUsername || parsedJson.targetUser);
                }

                if (typeof parsedJson.summary === 'string' && parsedJson.summary.trim()) {
                    narrative = parsedJson.summary.trim();
                } else if (act === 'STOCK_ENTRY_SAVED') {
                    const count = Array.isArray(parsedJson.items) ? parsedJson.items.length : 0;
                    narrative = `Saved stock entry "${parsedJson.batchName || 'Direct Entry'}": ${parsedJson.totalPieces ?? 0} piece(s) across ${count} item(s).`;
                } else if (act === 'STOCK_AUDIT_PREPARED') {
                    const count = Array.isArray(parsedJson.sourceRowIds) ? parsedJson.sourceRowIds.length : 0;
                    narrative = `Prepared ${count} audited variant(s) in batch ${parsedJson.draftId ? `#${String(parsedJson.draftId).slice(0, 8)}` : ''}.`;
                } else if (act === 'STOCK_BATCH_POSTED') {
                    narrative = `Posted ${parsedJson.totalPieces ?? 0} audited piece(s) into tracked stock.`;
                } else if (act === 'TRACKED_STOCK_ADJUSTED') {
                    const delta = Number(parsedJson.delta || 0);
                    narrative = `${parsedJson.kind || 'ADJUSTMENT'}: Stock changed ${parsedJson.previousStock ?? '?'} → ${parsedJson.stock ?? '?'} (${delta >= 0 ? '+' : ''}${delta})${parsedJson.reason ? ` · ${parsedJson.reason}` : ''}`;
                } else if (act === 'STOCK_AUDIT_SETUP_CHANGED') {
                    narrative = `Stock audit setup updated (Revision ${parsedJson.revision ?? '?'} · ${parsedJson.categories ?? '?'} categories).`;
                } else if (act === 'RETURN_STOCK_ROUTE') {
                    narrative = `${parsedJson.kind || 'Return'} stock disposition (${parsedJson.disposition || 'RESTOCK'}) x${parsedJson.quantity ?? 1}${parsedJson.reason ? ` · ${parsedJson.reason}` : ''}`;
                } else if (parsedJson.message || parsedJson.description) {
                    narrative = String(parsedJson.message || parsedJson.description);
                } else {
                    const cleanEntries = Object.entries(parsedJson)
                        .filter(([k]) => !['version', 'type', 'id', 'requestId', 'userId', 'sessionId', 'isSynced', 'lastSyncedAt', 'fileHash', 'operationId'].includes(k))
                        .map(([k, v]) => {
                            const cleanKey = k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim().toLowerCase();
                            let valStr = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
                            if (valStr.length > 60) valStr = valStr.slice(0, 57) + '...';
                            return `${cleanKey}: ${valStr}`;
                        });
                    narrative = cleanEntries.length > 0
                        ? `${formatActionTitle(log.action)}: ${cleanEntries.join(' · ')}`
                        : `${formatActionTitle(log.action)} recorded by ${operator}.`;
                }
            }
        } catch {
            // Fall through to legacy string parser
        }
    }

    // IMPORTANT: Only run legacy regex fallback for non-JSON plain strings
    if (!rawJson && !diff && !cashDetails) {
        const explicitBillMatch = det.match(/(?:Bill|Sale|Invoice|Receipt)\s*#\s*([A-Za-z0-9-]+)/i);
        if (explicitBillMatch) {
            invoiceNo = explicitBillMatch[1];
        } else {
            const genericMatch = det.match(/(?:Bill|Sale|Invoice)\s+(?:#\s*)?([A-Za-z0-9-]+)/i);
            if (genericMatch && !['ID', 'NO', 'NUMBER'].includes(genericMatch[1].toUpperCase())) {
                invoiceNo = genericMatch[1];
            }
        }

        const amtMatch = det.match(/(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)/i) || det.match(/Amount:?\s*₹?\s*([\d,]+(?:\.\d{1,2})?)/i);
        amount = amtMatch ? amtMatch[1] : undefined;

        const pctMatch = det.match(/(\d+(?:\.\d+)?\s*%)/);
        percentage = pctMatch ? pctMatch[1] : undefined;

        const reasonMatch = det.match(/Reason:\s*([^.\n]+)/i);
        reason = reasonMatch ? reasonMatch[1].trim() : undefined;

        const userMatch = det.match(/(?:user|User)\s*["']?([A-Za-z0-9_ -]+)["']?/);
        targetUser = userMatch ? userMatch[1].trim() : undefined;

        if (act === 'EXCHANGE') {
            const replMatch = det.match(/Replacement\s+Sale\s*#?([A-Za-z0-9-]+)/i);
            const diffMatch = det.match(/Diff:\s*(?:Rs\.?|₹)?\s*([-\d,.]+)/i);
            const replBillNo = replMatch ? replMatch[1] : undefined;
            const diffVal = diffMatch ? parseFloat(diffMatch[1].replace(/,/g, '')) : undefined;
            if (replBillNo) invoiceNo = replBillNo;
            const diffStr = diffVal !== undefined
                ? (diffVal > 0 ? ` (+₹${fmtIn(diffVal)} paid)` : diffVal < 0 ? ` (-₹${fmtIn(Math.abs(diffVal))} refunded)` : ' (Equal Value: ₹0.00)')
                : '';
            narrative = replBillNo
                ? `Item exchange processed by ${operator} resulting in Replacement Bill #${replBillNo}${diffStr}.`
                : `Item exchange processed by ${operator}${diffStr}.`;
            if (diffVal !== undefined) amount = Math.abs(diffVal).toFixed(2);
        } else if (act === 'SALE_UPDATE') {
            const oldTotalMatch = det.match(/Old Total:\s*(?:Rs\.?|₹)?\s*([\d,.]+)/i);
            const newTotalMatch = det.match(/New Total:\s*(?:Rs\.?|₹)?\s*([\d,.]+)/i);
            const oldTotal = oldTotalMatch ? parseFloat(oldTotalMatch[1].replace(/,/g, '')) : undefined;
            const newTotal = newTotalMatch ? parseFloat(newTotalMatch[1].replace(/,/g, '')) : undefined;
            const pipeIndex = det.indexOf('|');
            const changesText = pipeIndex !== -1 ? det.slice(pipeIndex + 1).trim() : '';

            const parsedItemChanges: ItemChangeDetail[] = [];
            if (changesText) {
                changesText.split(';').forEach((chunk) => {
                    const c = chunk.trim();
                    if (!c) return;
                    if (c.startsWith('added ')) parsedItemChanges.push({ type: 'ADDED', name: c.replace('added ', '') });
                    else if (c.startsWith('removed ')) parsedItemChanges.push({ type: 'REMOVED', name: c.replace('removed ', '') });
                    else if (c.includes(' qty ')) {
                        const m = c.match(/(.+)\s+qty\s+(\d+)\s*->\s*(\d+)/i);
                        if (m) parsedItemChanges.push({ type: 'QTY_CHANGED', name: m[1].trim(), oldQty: Number(m[2]), newQty: Number(m[3]) });
                        else parsedItemChanges.push({ type: 'QTY_CHANGED', name: c });
                    } else if (c.includes(' rate ')) {
                        const m = c.match(/(.+)\s+rate\s+Rs\.?([\d.]+)\s*->\s*Rs\.?([\d.]+)/i);
                        if (m) parsedItemChanges.push({ type: 'RATE_CHANGED', name: m[1].trim(), oldRate: Number(m[2]), newRate: Number(m[3]) });
                        else parsedItemChanges.push({ type: 'RATE_CHANGED', name: c });
                    }
                });
            }

            diff = {
                type: 'SALE_UPDATE',
                invoiceNo,
                totals: (oldTotal !== undefined || newTotal !== undefined)
                    ? { before: { grandTotal: oldTotal }, after: { grandTotal: newTotal } }
                    : undefined,
                itemChanges: parsedItemChanges.length > 0 ? parsedItemChanges : undefined,
            };

            const delta = newTotal !== undefined && oldTotal !== undefined ? newTotal - oldTotal : 0;
            const deltaStr = delta !== 0 ? ` (${delta > 0 ? '+' : '-'}₹${fmtIn(Math.abs(delta))})` : '';
            narrative = `Bill #${invoiceNo || ''} was modified by ${operator}: Total ₹${oldTotal?.toFixed(2) || '?'} → ₹${newTotal?.toFixed(2) || '?'}${deltaStr}${changesText ? ` • ${changesText}` : ''}`;
        } else if (act === 'PAYMENT_UPDATE') {
            const oldMethodMatch = det.match(/Old Method:\s*([A-Za-z0-9_-]+)/i);
            const newMethodMatch = det.match(/New Method:\s*([A-Za-z0-9_-]+)/i);
            const oldMethod = oldMethodMatch ? oldMethodMatch[1] : 'N/A';
            const newMethod = newMethodMatch ? newMethodMatch[1] : 'N/A';
            diff = {
                type: 'PAYMENT_UPDATE',
                invoiceNo,
                payment: { before: { method: oldMethod }, after: { method: newMethod } },
            };
            narrative = `Payment method for Bill #${invoiceNo || ''} updated by ${operator}: ${oldMethod} → ${newMethod}`;
        } else if (act === 'SALE_VOID' && !det) {
            narrative = `A sale was voided by ${operator}.`;
        } else if (act === 'USER_LOGIN' && !det) {
            narrative = `${operator} logged into the POS terminal.`;
        } else if (act === 'USER_LOGOUT' && !det) {
            narrative = `${operator} logged out from the POS terminal.`;
        } else if (act === 'LOGIN_FAILED' && !det) {
            narrative = `Unsuccessful login attempt blocked by security layer.`;
        } else if (!det) {
            narrative = `${formatActionTitle(act)} recorded by ${operator}.`;
        }
    }

    return {
        narrative,
        invoiceNo,
        amount,
        percentage,
        reason,
        targetUser,
        diff,
        cashDetails,
        structured,
        rawJson,
    };
}
