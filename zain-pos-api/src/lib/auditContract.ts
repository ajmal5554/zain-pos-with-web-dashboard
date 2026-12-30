export type AuditCategory = 'sales' | 'inventory' | 'financial' | 'messaging' | 'auth' | 'system';
export type CategoryFilter = 'ALL' | AuditCategory;
export type SeverityLevel = 'ALL' | 'CRITICAL' | 'WARNING' | 'FINANCIAL' | 'INFO';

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
            // ignore
        }
    }
    const exact = EXACT_ACTION_TO_CATEGORY.get(act);
    if (exact) return exact;
    if (act.includes('EXPENSE') || act.includes('REGISTER') || act.includes('DRAWER') || act.includes('SHIFT') || act === 'PURCHASE_PAY' || act === 'PURCHASE_REFUND') return 'financial';
    if (act.includes('CAMPAIGN') || act.includes('MESSAGE_SENT') || act.includes('WHATSAPP')) return 'messaging';
    if (act.includes('LABEL') || act.includes('PRODUCT') || act.includes('STOCK') || act.includes('PURCHASE') || act.includes('SUPPLIER') || act.includes('CATEGORY') || act.includes('EXCEL_AUDIT')) return 'inventory';
    if (act.includes('LOGIN') || act.includes('LOGOUT') || act.includes('PASSWORD') || act.includes('PERMISSION') || act.includes('USER_') || act.includes('SESSION') || act.includes('OAUTH') || act.includes('TOKEN')) return 'auth';
    if (act.includes('SALE') || act.includes('REFUND') || act.includes('EXCHANGE') || act.includes('PAYMENT') || act.includes('DISCOUNT') || act.includes('OVERRIDE') || act.includes('CUSTOMER') || act.includes('CREDIT_NOTE') || act.includes('REPRINT')) return 'sales';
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

export function formatAuditNotificationMessage(userName: string, rawDetails: unknown): string {
    const text = String(rawDetails ?? '').trim();
    if (!text) return `${userName} recorded an event`;
    if (text.startsWith('{') || text.startsWith('[')) {
        try {
            const parsed = JSON.parse(text);
            if (typeof parsed?.summary === 'string' && parsed.summary.trim()) {
                return `${userName}: ${parsed.summary.trim()}`;
            }
            if (typeof parsed?.details === 'string' && parsed.details.trim()) {
                return `${userName}: ${parsed.details.trim()}`;
            }
            if (typeof parsed?.reason === 'string' && parsed.reason.trim()) {
                return `${userName}: ${parsed.reason.trim()}`;
            }
            if (parsed?.billNo || parsed?.invoiceNo) {
                return `${userName} updated Bill #${parsed.billNo || parsed.invoiceNo}`;
            }
        } catch {
            // Fall through
        }
    }
    return `${userName}: ${text}`;
}
