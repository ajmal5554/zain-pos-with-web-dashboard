import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Edit, Trash2, Key, UserCheck, UserX, Search, Eye, EyeOff, Shield } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { showToast } from '../components/ui/Toast';
import { useAuthStore } from '../store/authStore';
import { usePersistedState, useRestoreScroll } from '../lib/pageState';

// Helper Component for Password Input
const PasswordInput = ({ label, value, onChange, disabled = false }: { label: string, value: string, onChange: (e: any) => void, disabled?: boolean }) => {
    const [show, setShow] = useState(false);
    return (
        <div className="relative">
            <Input
                label={label}
                type={show ? 'text' : 'password'}
                value={value}
                onChange={onChange}
                disabled={disabled}
            />
            <button
                type="button"
                className="absolute right-3 top-[34px] text-gray-500 hover:text-gray-700"
                onClick={() => setShow(!show)}
                tabIndex={-1}
            >
                {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
        </div>
    );
};

export const Users: React.FC = () => {
    const navigate = useNavigate();
    const currentUser = useAuthStore((state) => state.user);
    const [users, setUsers] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = usePersistedState('users', 'searchQuery', '');
    useRestoreScroll(!loading);

    // Modals
    const [showUserModal, setShowUserModal] = useState(false);
    const [showPasswordModal, setShowPasswordModal] = useState(false);
    const [editingUser, setEditingUser] = useState<any>(null);
    const [userToToggleStatus, setUserToToggleStatus] = useState<any | null>(null);

    // Form States
    const [formData, setFormData] = useState({
        username: '',
        password: '',
        name: '',
        role: 'CASHIER'
    });

    const [passwordData, setPasswordData] = useState({
        userId: '',
        newPassword: '',
        confirmPassword: ''
    });

    useEffect(() => {
        if (currentUser?.id) {
            loadUsers();
        }
    }, [currentUser?.id]);

    const loadUsers = async () => {
        if (!currentUser?.id) return;
        setLoading(true);
        try {
            const res = await window.electronAPI.users.list({ requestingUserId: currentUser?.id });
            if (res.success) {
                setUsers(res.data);
            }
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleSaveUser = async () => {
        if (!formData.username || !formData.name || (!editingUser && !formData.password)) {
            showToast('Please fill all required fields', 'warning');
            return;
        }

        try {
            let res;
            if (editingUser) {
                // Update (excluding password)
                res = await window.electronAPI.users.update(editingUser.id, {
                    data: {
                        name: formData.name,
                        username: formData.username,
                        role: formData.role
                    },
                    updatedBy: currentUser?.id || ''
                });
            } else {
                // Create
                res = await window.electronAPI.users.create({
                    userData: formData,
                    createdBy: currentUser?.id || ''
                });
            }

            if (res.success) {
                setShowUserModal(false);
                setEditingUser(null);
                setFormData({ username: '', password: '', name: '', role: 'CASHIER' });
                loadUsers();
                showToast(editingUser ? 'User updated successfully' : 'User created successfully', 'success');
            } else {
                showToast('Error: ' + res.error, 'error');
            }
        } catch (error) {
            console.error(error);
            showToast('Failed to save user: ' + (error as Error).message, 'error');
        }
    };

    const handleSavePassword = async () => {
        if (!passwordData.newPassword || passwordData.newPassword !== passwordData.confirmPassword) {
            showToast('Passwords do not match or are empty', 'warning');
            return;
        }

        try {
            const res = await window.electronAPI.users.changePassword({
                id: passwordData.userId,
                password: passwordData.newPassword,
                changedBy: currentUser?.id || ''
            });
            if (res.success) {
                setShowPasswordModal(false);
                setPasswordData({ userId: '', newPassword: '', confirmPassword: '' });
                showToast('Password updated successfully', 'success');
            } else {
                showToast('Error: ' + res.error, 'error');
            }
        } catch (error) {
            console.error(error);
            showToast('Failed to change password: ' + (error as Error).message, 'error');
        }
    };

    const handleToggleStatus = (user: any) => {
        setUserToToggleStatus(user);
    };

    const confirmToggleStatus = async () => {
        if (!userToToggleStatus) return;
        try {
            const res = await window.electronAPI.users.update(userToToggleStatus.id, {
                data: { isActive: !userToToggleStatus.isActive },
                updatedBy: currentUser?.id || ''
            });
            if (res.success) {
                loadUsers();
                showToast(`User ${userToToggleStatus.isActive ? 'deactivated' : 'activated'} successfully`, 'success');
            } else {
                showToast('Error: ' + res.error, 'error');
            }
        } catch (error) {
            console.error(error);
            showToast('Failed to update status: ' + (error as Error).message, 'error');
        } finally {
            setUserToToggleStatus(null);
        }
    };

    const openEditModal = (user: any) => {
        setEditingUser(user);
        setFormData({
            username: user.username,
            name: user.name,
            role: user.role,
            password: '' // Password not editable here
        });
        setShowUserModal(true);
    };

    const openPasswordModal = (user: any) => {
        setPasswordData({
            userId: user.id,
            newPassword: '',
            confirmPassword: ''
        });
        setShowPasswordModal(true);
    };

    const filteredUsers = users.filter(u =>
        u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        u.username.toLowerCase().includes(searchQuery.toLowerCase())
    );

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h1 className="text-2xl font-bold">User Management</h1>
                <div className="flex items-center gap-2">
                    <Button 
                        variant="secondary" 
                        onClick={() => navigate('/permissions')}
                        className="flex items-center gap-1.5 text-sm font-medium"
                    >
                        <Shield className="w-4 h-4 text-indigo-600" />
                        Staff Permissions
                    </Button>
                    <Button onClick={() => {
                        setEditingUser(null);
                        setFormData({ username: '', password: '', name: '', role: 'CASHIER' });
                        setShowUserModal(true);
                    }}>
                        <Plus className="w-5 h-5" />
                        Add User
                    </Button>
                </div>
            </div>

            <div className="bg-white dark:bg-gray-800 rounded-lg shadow">
                <div className="p-4 border-b border-gray-200 dark:border-gray-700">
                    <div className="relative max-w-sm">
                        <Search className="absolute left-3 top-3 w-4 h-4 text-gray-400" />
                        <Input
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search users..."
                            className="pl-10"
                        />
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead className="bg-gray-50 dark:bg-gray-700">
                            <tr>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Name</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Username</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Role</th>
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
                                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                            {loading ? (
                                Array.from({ length: 3 }).map((_, i) => (
                                    <tr key={i} className="animate-pulse">
                                        <td className="px-6 py-4"><div className="h-4 w-28 bg-gray-200 dark:bg-gray-700 rounded" /></td>
                                        <td className="px-6 py-4"><div className="h-4 w-24 bg-gray-200 dark:bg-gray-700 rounded" /></td>
                                        <td className="px-6 py-4"><div className="h-5 w-16 bg-gray-200 dark:bg-gray-700 rounded-full" /></td>
                                        <td className="px-6 py-4"><div className="h-5 w-16 bg-gray-200 dark:bg-gray-700 rounded-full" /></td>
                                        <td className="px-6 py-4 text-right"><div className="h-6 w-20 bg-gray-200 dark:bg-gray-700 rounded ml-auto" /></td>
                                    </tr>
                                ))
                            ) : filteredUsers.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-8 text-center text-gray-500">
                                        No users found
                                    </td>
                                </tr>
                            ) : (
                                filteredUsers.map((user) => (
                                <tr key={user.id} className="hover:bg-gray-50 dark:hover:bg-gray-700">
                                    <td className="px-6 py-4 whitespace-nowrap font-medium">{user.name}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-gray-500">{user.username}</td>
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <span className={`px-2 py-1 text-xs rounded-full ${user.role === 'ADMIN' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}`}>
                                            {user.role}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        <span className={`px-2 py-1 text-xs rounded-full flex items-center gap-1 w-fit ${user.isActive ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                                            {user.isActive ? <UserCheck className="w-3 h-3" /> : <UserX className="w-3 h-3" />}
                                            {user.isActive ? 'Active' : 'Inactive'}
                                        </span>
                                    </td>
                                    <td className="px-6 py-4 whitespace-nowrap text-right space-x-2">
                                        <button
                                            onClick={() => navigate('/permissions')}
                                            className="p-1 hover:bg-indigo-50 dark:hover:bg-indigo-900/40 rounded text-indigo-600 dark:text-indigo-400"
                                            title="Configure Permissions"
                                        >
                                            <Shield className="w-4 h-4" />
                                        </button>
                                        <button
                                            onClick={() => openPasswordModal(user)}
                                            className="p-1 hover:bg-gray-200 rounded text-gray-600"
                                            title="Change Password"
                                        >
                                            <Key className="w-4 h-4" />
                                        </button>
                                        <button
                                            onClick={() => openEditModal(user)}
                                            className="p-1 hover:bg-blue-100 rounded text-blue-600"
                                            title="Edit User"
                                        >
                                            <Edit className="w-4 h-4" />
                                        </button>
                                        <button
                                            onClick={() => handleToggleStatus(user)}
                                            className={`p-1 hover:bg-opacity-20 rounded ${user.isActive ? 'hover:bg-red-100 text-red-600' : 'hover:bg-green-100 text-green-600'}`}
                                            title={user.isActive ? "Deactivate" : "Activate"}
                                        >
                                            {user.isActive ? <Trash2 className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                                        </button>
                                    </td>
                                </tr>
                            )))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* User Modal */}
            <Modal
                isOpen={showUserModal}
                onClose={() => setShowUserModal(false)}
                title={editingUser ? 'Edit User' : 'Add New User'}
            >
                <div className="space-y-4">
                    <Input
                        label="Full Name"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    />
                    <Input
                        label="Username"
                        value={formData.username}
                        onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                        disabled={!!editingUser} // Cannot change username once created
                    />
                    {!editingUser && (
                        <PasswordInput
                            label="Password"
                            value={formData.password}
                            onChange={(e: any) => setFormData({ ...formData, password: e.target.value })}
                        />
                    )}
                    <div>
                        <label className="label">Role</label>
                        <select
                            className="input w-full"
                            value={formData.role}
                            onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                        >
                            <option value="CASHIER">Cashier</option>
                            <option value="ADMIN">Administrator</option>
                        </select>
                    </div>
                </div>
                <div className="mt-6 flex justify-end gap-3">
                    <Button variant="secondary" onClick={() => setShowUserModal(false)}>Cancel</Button>
                    <Button variant="primary" onClick={handleSaveUser}>{editingUser ? 'Update' : 'Create'}</Button>
                </div>
            </Modal>

            {/* Password Modal */}
            <Modal
                isOpen={showPasswordModal}
                onClose={() => setShowPasswordModal(false)}
                title="Change Password"
            >
                <div className="space-y-4">
                    <PasswordInput
                        label="New Password"
                        value={passwordData.newPassword}
                        onChange={(e: any) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                    />
                    <PasswordInput
                        label="Confirm Password"
                        value={passwordData.confirmPassword}
                        onChange={(e: any) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                    />
                </div>
                <div className="mt-6 flex justify-end gap-3">
                    <Button variant="secondary" onClick={() => setShowPasswordModal(false)}>Cancel</Button>
                    <Button variant="primary" onClick={handleSavePassword}>Update Password</Button>
                </div>
            </Modal>
            {/* Toggle User Status Confirmation */}
            <ConfirmDialog
                isOpen={!!userToToggleStatus}
                title={userToToggleStatus?.isActive ? 'Deactivate User' : 'Activate User'}
                message={`Are you sure you want to ${userToToggleStatus?.isActive ? 'deactivate' : 'activate'} user "${userToToggleStatus?.name || userToToggleStatus?.username}"?`}
                confirmText={userToToggleStatus?.isActive ? 'Deactivate' : 'Activate'}
                confirmVariant={userToToggleStatus?.isActive ? 'danger' : 'primary'}
                onClose={() => setUserToToggleStatus(null)}
                onConfirm={confirmToggleStatus}
            />
        </div>
    );
};
