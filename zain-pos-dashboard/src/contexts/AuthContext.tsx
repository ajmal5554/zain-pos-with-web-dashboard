import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import api from '../lib/api';
import { API_URL } from '../lib/config';
import { socket } from '../lib/socket';

export interface User {
    id: string;
    username: string;
    name: string;
    role: string;
    permPrintSticker?: boolean;
    permAddItem?: boolean;
    permDeleteProduct?: boolean;
    permVoidSale?: boolean;
    permViewReports?: boolean;
    permEditSettings?: boolean;
    permManageProducts?: boolean;
    permViewSales?: boolean;
    permViewGstReports?: boolean;
    permEditSales?: boolean;
    permManageInventory?: boolean;
    permManageUsers?: boolean;
    permViewCostPrice?: boolean;
    permChangePayment?: boolean;
    permDeleteAudit?: boolean;
    permBulkUpdate?: boolean;
    permBackDateSale?: boolean;
    permViewInsights?: boolean;
    permManageCashDrawer?: boolean;
    maxDiscount?: number;
}

interface AuthContextType {
    user: User | null;
    token: string | null;
    login: (username: string, password: string) => Promise<boolean>;
    logout: () => void;
    isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [token, setToken] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        let active = true;
        const savedToken = localStorage.getItem('token');
        const savedUser = localStorage.getItem('user');

        if (savedToken && savedUser) {
            try {
                setUser(JSON.parse(savedUser));
                setToken(savedToken);
                // Refresh latest permissions & active status silently
                api.get<{ user: User }>('/auth/me')
                    .then((res) => {
                        if (!active || !res.data?.user) return;
                        setUser(res.data.user);
                        localStorage.setItem('user', JSON.stringify(res.data.user));
                    })
                    .catch(() => {
                        // 401 is handled by api interceptor
                    });
            } catch (e) {
                console.error('Failed to parse saved user', e);
                localStorage.removeItem('user');
                localStorage.removeItem('token');
            }
        }
        setIsLoading(false);
        return () => { active = false; };
    }, []);

    const login = async (username: string, password: string) => {
        const response = await api.post('/auth/login', { username, password });
        const { token: nextToken, user: nextUser } = response.data;

        localStorage.setItem('token', nextToken);
        localStorage.setItem('user', JSON.stringify(nextUser));
        setUser(nextUser);
        setToken(nextToken);
        if (!socket.connected) socket.connect();
        return true;
    };

    const logout = () => {
        const currentToken = localStorage.getItem('token');
        if (currentToken && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            navigator.serviceWorker.ready
                .then((reg) => reg.pushManager.getSubscription())
                .then((sub) => {
                    if (!sub?.endpoint) return;
                    return fetch(`${API_URL}/api/notifications/subscribe`, {
                        method: 'DELETE',
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${currentToken}`
                        },
                        body: JSON.stringify({ endpoint: sub.endpoint }),
                        keepalive: true
                    });
                })
                .catch(() => {});
        }
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        setUser(null);
        setToken(null);
        if (socket.connected) socket.disconnect();
    };

    return (
        <AuthContext.Provider value={{ user, token, login, logout, isLoading }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}
