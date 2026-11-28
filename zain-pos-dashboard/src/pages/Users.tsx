import { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Plus, Search, AlertTriangle, User, RefreshCw } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { adminService, type AdminUser } from '@/features/admin/services/admin.service';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@/components/ui/table';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export default function UsersPage() {
    const [users, setUsers] = useState<AdminUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [formOpen, setFormOpen] = useState(false);
    const [savingUser, setSavingUser] = useState(false);

    const [passwordOpenFor, setPasswordOpenFor] = useState<AdminUser | null>(null);
    const [showPassword, setShowPassword] = useState(false);
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [savingPassword, setSavingPassword] = useState(false);

    const [statusConfirmUser, setStatusConfirmUser] = useState<AdminUser | null>(null);
    const [togglingStatus, setTogglingStatus] = useState(false);

    const [form, setForm] = useState({ username: '', password: '', name: '', role: 'CASHIER' as 'ADMIN' | 'CASHIER' });
    const [newPassword, setNewPassword] = useState('');

    useEffect(() => {
        void loadUsers();
    }, []);

    async function loadUsers() {
        try {
            setLoading(true);
            setUsers(await adminService.getUsers());
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to load users');
        } finally {
            setLoading(false);
        }
    }

    const filteredUsers = useMemo(() => users.filter((user) =>
        user.name.toLowerCase().includes(search.toLowerCase()) ||
        user.username.toLowerCase().includes(search.toLowerCase())
    ), [search, users]);

    async function handleCreateUser() {
        if (!form.name.trim() || !form.username.trim()) {
            toast.error('Full name and username are required');
            return;
        }
        if (form.password.length < 4) {
            toast.error('Password must be at least 4 characters');
            return;
        }
        try {
            setSavingUser(true);
            const created = await adminService.createUser({
                name: form.name.trim(),
                username: form.username.trim(),
                password: form.password,
                role: form.role
            });
            setUsers((current) => [created as AdminUser, ...current]);
            setForm({ username: '', password: '', name: '', role: 'CASHIER' });
            setShowPassword(false);
            setFormOpen(false);
            toast.success('User created');
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to create user');
        } finally {
            setSavingUser(false);
        }
    }

    async function confirmToggleActive() {
        if (!statusConfirmUser) return;
        try {
            setTogglingStatus(true);
            const updated = await adminService.updateUser(statusConfirmUser.id, { isActive: !statusConfirmUser.isActive });
            setUsers((current) => current.map((item) => item.id === statusConfirmUser.id ? updated : item));
            toast.success(updated.isActive ? `${updated.name} activated` : `${updated.name} deactivated`);
            setStatusConfirmUser(null);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to update user');
        } finally {
            setTogglingStatus(false);
        }
    }

    async function handlePasswordChange() {
        if (!passwordOpenFor) return;
        if (newPassword.length < 4) {
            toast.error('Password must be at least 4 characters');
            return;
        }
        try {
            setSavingPassword(true);
            await adminService.updatePassword(passwordOpenFor.id, newPassword);
            setPasswordOpenFor(null);
            setNewPassword('');
            setShowNewPassword(false);
            toast.success('Password updated');
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to update password');
        } finally {
            setSavingPassword(false);
        }
    }

    function openPasswordDialog(user: AdminUser) {
        setNewPassword('');
        setShowNewPassword(false);
        setPasswordOpenFor(user);
    }

    return (
        <div className="flex-1 space-y-4 pb-6 min-w-0 w-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight">Users</h2>
                    <p className="text-muted-foreground text-xs sm:text-sm">
                        Manage staff accounts, passwords, and active status.
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => void loadUsers()} disabled={loading}>
                        <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
                    </Button>
                    <Button onClick={() => { setForm({ username: '', password: '', name: '', role: 'CASHIER' }); setShowPassword(false); setFormOpen(true); }} className="shrink-0">
                        <Plus className="mr-2 h-4 w-4" />
                        Add User
                    </Button>
                </div>
            </div>

            <Card>
                <CardContent className="p-3 sm:p-4">
                    <div className="relative w-full sm:max-w-sm">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <input
                            type="text"
                            placeholder="Search users..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full h-9 rounded-md border border-input bg-background pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                    </div>
                </CardContent>
            </Card>

            {/* Mobile Card View */}
            <div className="md:hidden space-y-3">
                {loading ? (
                    <Card>
                        <CardContent className="p-8 text-center text-sm text-muted-foreground">Loading...</CardContent>
                    </Card>
                ) : filteredUsers.length > 0 ? (
                    filteredUsers.map((user) => (
                        <Card key={user.id} className="overflow-hidden">
                            <CardContent className="p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border bg-muted">
                                            <User className="h-4 w-4" />
                                        </div>
                                        <div className="min-w-0">
                                            <p className="font-semibold text-sm truncate">{user.name}</p>
                                            <p className="text-xs text-muted-foreground truncate">@{user.username}</p>
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap justify-end gap-1.5 shrink-0">
                                        <Badge variant="secondary" className="font-normal text-[11px]">{user.role}</Badge>
                                        <Badge variant={user.isActive ? 'default' : 'destructive'} className="font-normal text-[11px]">
                                            {user.isActive ? 'Active' : 'Deactivated'}
                                        </Badge>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-2 pt-2 border-t">
                                    <Button variant="outline" size="sm" className="h-8 text-xs w-full" onClick={() => openPasswordDialog(user)}>
                                        Change Password
                                    </Button>
                                    <Button
                                        variant={user.isActive ? 'secondary' : 'default'}
                                        size="sm"
                                        className="h-8 text-xs w-full"
                                        onClick={() => setStatusConfirmUser(user)}
                                    >
                                        {user.isActive ? 'Deactivate' : 'Activate'}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    ))
                ) : (
                    <Card>
                        <CardContent className="p-8 text-center text-sm text-muted-foreground">No users found.</CardContent>
                    </Card>
                )}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block rounded-md border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="w-[30%]">Name</TableHead>
                                <TableHead>Username</TableHead>
                                <TableHead>Role</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (
                                <TableRow>
                                    <TableCell colSpan={5} className="h-24 text-center">Loading...</TableCell>
                                </TableRow>
                            ) : filteredUsers.length > 0 ? (
                                filteredUsers.map((user) => (
                                    <TableRow key={user.id}>
                                        <TableCell>
                                            <div className="flex items-center gap-3">
                                                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border bg-muted">
                                                    <User className="h-4 w-4" />
                                                </div>
                                                <span className="font-medium text-sm">{user.name}</span>
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            <div className="text-sm text-muted-foreground">{user.username}</div>
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant="secondary" className="font-normal text-xs">{user.role}</Badge>
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant={user.isActive ? 'default' : 'destructive'} className="font-normal text-xs">
                                                {user.isActive ? 'Active' : 'Deactivated'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <Button variant="outline" size="sm" className="h-8 whitespace-nowrap" onClick={() => openPasswordDialog(user)}>
                                                    Change Password
                                                </Button>
                                                <Button
                                                    variant={user.isActive ? 'secondary' : 'default'}
                                                    size="sm"
                                                    className="h-8 whitespace-nowrap"
                                                    onClick={() => setStatusConfirmUser(user)}
                                                >
                                                    {user.isActive ? 'Deactivate' : 'Activate'}
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))
                            ) : (
                                <TableRow>
                                    <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">No users found.</TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </div>
            </div>

            {/* Add User Modal */}
            <Dialog open={formOpen} onOpenChange={(open) => { if (!savingUser) setFormOpen(open); }}>
                <DialogContent className="sm:max-w-[425px]">
                    <DialogHeader>
                        <DialogTitle>Add User</DialogTitle>
                        <DialogDescription>Create a new user to access the dashboard.</DialogDescription>
                    </DialogHeader>

                    <div className="grid gap-4 py-4">
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Full Name</label>
                            <input
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                placeholder="Enter full name"
                                value={form.name}
                                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Username</label>
                            <input
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                placeholder="Enter username"
                                value={form.username}
                                onChange={(e) => setForm((prev) => ({ ...prev, username: e.target.value }))}
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Password</label>
                            <div className="relative">
                                <input
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pr-10"
                                    type={showPassword ? 'text' : 'password'}
                                    placeholder="Min 4 characters"
                                    value={form.password}
                                    onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                                />
                                <button
                                    type="button"
                                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                                    onClick={() => setShowPassword(!showPassword)}
                                >
                                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Role</label>
                            <select
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                value={form.role}
                                onChange={(e) => setForm((prev) => ({ ...prev, role: e.target.value as 'ADMIN' | 'CASHIER' }))}
                            >
                                <option value="CASHIER">Cashier</option>
                                <option value="ADMIN">Admin</option>
                            </select>
                        </div>
                    </div>

                    <DialogFooter>
                        <Button variant="outline" onClick={() => setFormOpen(false)} disabled={savingUser}>Cancel</Button>
                        <Button onClick={() => void handleCreateUser()} disabled={savingUser}>
                            {savingUser ? 'Creating...' : 'Save User'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Change Password Modal */}
            <Dialog
                open={!!passwordOpenFor}
                onOpenChange={(open) => {
                    if (!open && !savingPassword) {
                        setPasswordOpenFor(null);
                        setNewPassword('');
                        setShowNewPassword(false);
                    }
                }}
            >
                <DialogContent className="sm:max-w-[425px]">
                    <DialogHeader>
                        <DialogTitle>Change Password</DialogTitle>
                        <DialogDescription>Update password for {passwordOpenFor?.name}.</DialogDescription>
                    </DialogHeader>

                    <div className="py-4 space-y-4">
                        <div className="space-y-2">
                            <label className="text-sm font-medium">New Password</label>
                            <div className="relative">
                                <input
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pr-10 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    type={showNewPassword ? 'text' : 'password'}
                                    placeholder="Min 4 characters"
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                />
                                <button
                                    type="button"
                                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                                    onClick={() => setShowNewPassword((v) => !v)}
                                >
                                    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                            </div>
                        </div>
                        <div className="p-3 rounded-md bg-amber-50 text-amber-800 flex items-start gap-2 border border-amber-200">
                            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                            <p className="text-sm">Warning: Changing the password will require this user to sign in again.</p>
                        </div>
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => { setPasswordOpenFor(null); setNewPassword(''); }}
                            disabled={savingPassword}
                        >
                            Cancel
                        </Button>
                        <Button onClick={() => void handlePasswordChange()} disabled={savingPassword || newPassword.length < 4}>
                            {savingPassword ? 'Updating...' : 'Save Password'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Activate / Deactivate Confirmation Modal */}
            <Dialog open={!!statusConfirmUser} onOpenChange={(open) => { if (!open && !togglingStatus) setStatusConfirmUser(null); }}>
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle>{statusConfirmUser?.isActive ? 'Deactivate User?' : 'Activate User?'}</DialogTitle>
                        <DialogDescription>
                            {statusConfirmUser?.isActive
                                ? `Are you sure you want to deactivate ${statusConfirmUser?.name}? They will no longer be able to log in.`
                                : `Re-activate dashboard access for ${statusConfirmUser?.name}?`}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setStatusConfirmUser(null)} disabled={togglingStatus}>Cancel</Button>
                        <Button
                            variant={statusConfirmUser?.isActive ? 'destructive' : 'default'}
                            onClick={() => void confirmToggleActive()}
                            disabled={togglingStatus}
                        >
                            {togglingStatus ? 'Updating...' : statusConfirmUser?.isActive ? 'Deactivate' : 'Activate'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
