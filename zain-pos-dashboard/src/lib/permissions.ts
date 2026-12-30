export interface PermissionUser {
    role?: string;
    permViewReports?: boolean;
    permEditSettings?: boolean;
    permManageProducts?: boolean;
    permViewSales?: boolean;
    permViewGstReports?: boolean;
    permManageInventory?: boolean;
    permManageUsers?: boolean;
    permViewCostPrice?: boolean;
    permViewInsights?: boolean;
    permManageCashDrawer?: boolean;
    permDeleteAudit?: boolean;
}

const ROUTE_PERMISSION_MAP: Record<string, keyof PermissionUser | 'ADMIN_OR_MANAGE_USERS'> = {
    '/sales': 'permViewSales',
    '/invoices': 'permViewSales',
    '/inventory': 'permManageInventory',
    '/products': 'permManageProducts',
    '/reports': 'permViewGstReports',
    '/forecasting': 'permViewInsights',
    '/manager': 'permViewInsights',
    '/cash-drawer': 'permManageCashDrawer',
    '/users': 'permManageUsers',
    '/permissions': 'ADMIN_OR_MANAGE_USERS',
    '/activity': 'permDeleteAudit',
    '/settings': 'permEditSettings',
};

/**
 * Determines whether the authenticated operator can access a monitor route.
 */
export function hasRouteAccess(user: PermissionUser | null | undefined, href: string): boolean {
    if (!user) return false;
    if (user.role === 'ADMIN') return true;

    const requirement = ROUTE_PERMISSION_MAP[href];
    if (!requirement) return true;
    if (requirement === 'ADMIN_OR_MANAGE_USERS') {
        return Boolean(user.permManageUsers);
    }
    return Boolean(user[requirement]);
}
