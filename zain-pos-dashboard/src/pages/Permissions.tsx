import { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, ShieldCheck, Percent, Search } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { adminService, type AdminUser } from '@/features/admin/services/admin.service';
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
import { Switch } from '@/components/ui/switch';

const permissionColumns: Array<{ key: keyof AdminUser; label: string }> = [
    { key: 'permAddItem', label: 'POS Entry' },
    { key: 'permDeleteProduct', label: 'Del Item' },
    { key: 'permPrintSticker', label: 'Stickers' },
    { key: 'permManageProducts', label: 'Products' },
    { key: 'permEditSales', label: 'Edit Bill' },
    { key: 'permVoidSale', label: 'Void Bill' },
    { key: 'permChangePayment', label: 'Pay Mode' },
    { key: 'permBackDateSale', label: 'Backdate' },
    { key: 'permViewReports', label: 'Stats' },
    { key: 'permViewSales', label: 'Sales' },
    { key: 'permViewGstReports', label: 'GST' },
    { key: 'permManageInventory', label: 'Stock' },
    { key: 'permBulkUpdate', label: 'Bulk Edit' },
    { key: 'permManageCashDrawer', label: 'Drawer' },
    { key: 'permViewCostPrice', label: 'Cost' },
    { key: 'permViewInsights', label: 'Forecast' },
    { key: 'permEditSettings', label: 'Config' },
    { key: 'permDeleteAudit', label: 'Activity Log' },
    { key: 'permManageUsers', label: 'Users' }
];

export default function PermissionsPage() {
    const [users, setUsers] = useState<AdminUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [savingKey, setSavingKey] = useState<string | null>(null);
    const [discountDrafts, setDiscountDrafts] = useState<Record<string, string>>({});

    useEffect(() => {
        void loadUsers();
    }, []);

    async function loadUsers() {
        try {
            setLoading(true);
            const list = await adminService.getUsers();
            setUsers(list);
            setDiscountDrafts(Object.fromEntries(list.map((u) => [u.id, String(u.maxDiscount ?? 0)])));
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to load permissions');
        } finally {
            setLoading(false);
        }
    }

    const sortedUsers = useMemo(() => {
        const term = search.trim().toLowerCase();
        return [...users]
            .filter((u) => !term || u.name.toLowerCase().includes(term) || u.username.toLowerCase().includes(term))
            .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
    }, [users, search]);

    async function togglePermission(user: AdminUser, key: keyof AdminUser) {
        if (user.role === 'ADMIN') return;
        const cellKey = `${user.id}-${String(key)}`;
        if (savingKey === cellKey) return;

        const updatedValue = !Boolean(user[key]);
        const previous = users;
        setSavingKey(cellKey);
        setUsers((current) => current.map((entry) => entry.id === user.id ? { ...entry, [key]: updatedValue } : entry));
        try {
            const updated = await adminService.updateUser(user.id, { [key]: updatedValue } as Partial<AdminUser>);
            setUsers((current) => current.map((entry) => entry.id === user.id ? updated : entry));
        } catch (error: any) {
            setUsers(previous);
            toast.error(error?.response?.data?.error || 'Failed to update permission');
        } finally {
            setSavingKey(null);
        }
    }

    async function commitDiscount(user: AdminUser) {
        if (user.role === 'ADMIN') return;
        const raw = discountDrafts[user.id] ?? String(user.maxDiscount ?? 0);
        const parsed = parseFloat(raw);
        const clamped = Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(100, parsed));
        setDiscountDrafts((prev) => ({ ...prev, [user.id]: String(clamped) }));

        if (clamped === Number(user.maxDiscount ?? 0)) {
            return;
        }

        try {
            const updated = await adminService.updateUser(user.id, { maxDiscount: clamped });
            setUsers((current) => current.map((entry) => entry.id === user.id ? updated : entry));
            toast.success(`Discount limit for ${user.name} set to ${clamped}%`);
        } catch (error: any) {
            setDiscountDrafts((prev) => ({ ...prev, [user.id]: String(user.maxDiscount ?? 0) }));
            toast.error(error?.response?.data?.error || 'Failed to update max discount');
        }
    }

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Access & Permissions</h2>
                    <p className="text-muted-foreground text-xs sm:text-sm">
                        Control granular POS and Web Monitor permissions per staff account.
                    </p>
                </div>
                <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <input
                        type="text"
                        placeholder="Filter staff..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full h-9 rounded-md border border-input bg-background pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                </div>
            </div>

            {/* Mobile Card View */}
            <div className="md:hidden space-y-3">
                {loading ? (
                    <Card>
                        <CardContent className="p-8 text-center text-sm text-muted-foreground">Loading users...</CardContent>
                    </Card>
                ) : sortedUsers.length === 0 ? (
                    <Card>
                        <CardContent className="p-8 text-center text-sm text-muted-foreground">No users found.</CardContent>
                    </Card>
                ) : sortedUsers.map((user) => (
                    <Card key={user.id} className="overflow-hidden">
                        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3 border-b bg-muted/40">
                            <div className="min-w-0">
                                <CardTitle className="text-sm font-semibold truncate">{user.name}</CardTitle>
                                <CardDescription className="text-xs truncate">@{user.username}</CardDescription>
                            </div>
                            <Badge variant={user.role === 'ADMIN' ? 'default' : 'secondary'} className="font-normal text-[10px] shrink-0">
                                {user.role}
                            </Badge>
                        </CardHeader>
                        <CardContent className="p-4 space-y-4">
                            {user.role === 'ADMIN' ? (
                                <div className="flex items-center justify-between text-xs text-muted-foreground py-1">
                                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                                        <ShieldCheck className="h-4 w-4 text-primary" />
                                        Full Admin Access
                                    </span>
                                    <span>Unlimited Discount</span>
                                </div>
                            ) : (
                                <>
                                    <div className="grid grid-cols-2 gap-2.5">
                                        {permissionColumns.map((column) => (
                                            <div
                                                key={column.key}
                                                className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-2.5 py-2"
                                            >
                                                <span className="text-xs font-medium truncate">{column.label}</span>
                                                <Switch
                                                    checked={Boolean(user[column.key])}
                                                    disabled={savingKey === `${user.id}-${String(column.key)}`}
                                                    aria-label={`${column.label} for ${user.name}`}
                                                    onCheckedChange={() => void togglePermission(user, column.key)}
                                                />
                                            </div>
                                        ))}
                                    </div>

                                    <div className="flex items-center justify-between gap-3 pt-2 border-t">
                                        <span className="text-xs font-medium text-muted-foreground">Max Discount (0–100%)</span>
                                        <div className="relative flex items-center w-28">
                                            <input
                                                type="number"
                                                min={0}
                                                max={100}
                                                value={discountDrafts[user.id] ?? String(user.maxDiscount ?? 0)}
                                                onChange={(e) => setDiscountDrafts((prev) => ({ ...prev, [user.id]: e.target.value }))}
                                                onBlur={() => void commitDiscount(user)}
                                                onKeyDown={(e) => e.key === 'Enter' && void commitDiscount(user)}
                                                className="w-full h-8 rounded-md border border-input bg-background pl-2 pr-6 text-sm tabular-nums text-right focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                            />
                                            <div className="absolute right-2 text-muted-foreground pointer-events-none">
                                                <Percent className="h-3 w-3" />
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}
                        </CardContent>
                    </Card>
                ))}
            </div>

            {/* Desktop Matrix Table */}
            <Card className="hidden md:block overflow-hidden">
                <CardHeader className="flex-row items-center justify-between space-y-0 pb-2 border-b bg-muted/50">
                    <div>
                        <CardTitle className="text-base font-semibold">User Permissions Matrix</CardTitle>
                        <CardDescription className="text-xs">Toggles save immediately for Desktop & Web Monitor.</CardDescription>
                    </div>
                </CardHeader>
                <CardContent className="p-0 border-t-0">
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow className="bg-muted/50">
                                    <TableHead className="min-w-[170px] font-medium sticky left-0 bg-muted shadow-sm z-10">User / Role</TableHead>
                                    {permissionColumns.map((col) => (
                                        <TableHead key={col.key} className="text-center font-medium min-w-[78px] text-xs px-2">
                                            {col.label}
                                        </TableHead>
                                    ))}
                                    <TableHead className="text-right font-medium min-w-[130px] pr-4">Max Discount (%)</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {loading ? (
                                    <TableRow>
                                        <TableCell colSpan={permissionColumns.length + 2} className="h-24 text-center text-muted-foreground">
                                            Loading users...
                                        </TableCell>
                                    </TableRow>
                                ) : sortedUsers.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={permissionColumns.length + 2} className="h-24 text-center text-muted-foreground">
                                            No matching users.
                                        </TableCell>
                                    </TableRow>
                                ) : sortedUsers.map((user) => (
                                    <TableRow key={user.id} className="hover:bg-muted/20 transition-colors">
                                        <TableCell className="font-medium sticky left-0 bg-card z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.05)]">
                                            <div className="text-sm">{user.name}</div>
                                            <Badge variant={user.role === 'ADMIN' ? 'default' : 'secondary'} className="mt-1 font-normal text-[10px]">
                                                {user.role}
                                            </Badge>
                                        </TableCell>
                                        {permissionColumns.map((column) => (
                                            <TableCell key={column.key} className="text-center">
                                                {user.role === 'ADMIN' ? (
                                                    <div className="flex justify-center text-muted-foreground/30">
                                                        <ShieldCheck className="h-4 w-4" />
                                                    </div>
                                                ) : (
                                                    <div className="flex justify-center">
                                                        <Switch
                                                            checked={Boolean(user[column.key])}
                                                            disabled={savingKey === `${user.id}-${String(column.key)}`}
                                                            aria-label={`${column.label} for ${user.name}`}
                                                            onCheckedChange={() => void togglePermission(user, column.key)}
                                                        />
                                                    </div>
                                                )}
                                            </TableCell>
                                        ))}
                                        <TableCell className="text-right pr-4">
                                            {user.role === 'ADMIN' ? (
                                                <span className="text-xs text-muted-foreground font-medium">Unlimited</span>
                                            ) : (
                                                <div className="flex justify-end relative items-center max-w-[100px] ml-auto">
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={100}
                                                        value={discountDrafts[user.id] ?? String(user.maxDiscount ?? 0)}
                                                        onChange={(e) => setDiscountDrafts((prev) => ({ ...prev, [user.id]: e.target.value }))}
                                                        onBlur={() => void commitDiscount(user)}
                                                        onKeyDown={(e) => e.key === 'Enter' && void commitDiscount(user)}
                                                        className="w-full h-8 rounded-md border border-input bg-background pl-2 pr-6 text-sm tabular-nums text-right focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                                    />
                                                    <div className="absolute right-2 text-muted-foreground pointer-events-none">
                                                        <Percent className="h-3 w-3" />
                                                    </div>
                                                </div>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>

            <div className="rounded-md border bg-card p-3.5 sm:p-4 flex items-start gap-3 sm:gap-4 text-xs sm:text-sm text-muted-foreground">
                <ShieldAlert className="h-5 w-5 mt-0.5 text-accent-foreground shrink-0" />
                <div className="min-w-0">
                    <p className="font-semibold text-foreground">Note on Permissions</p>
                    <p className="mt-1">Permissions save immediately. Signed-in users receive updated permissions automatically on their next page load.</p>
                </div>
            </div>
        </div>
    );
}
