import {Profit} from './pages/Profit';
import React from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { POS } from './pages/POS';
import { Products } from './pages/Products';
import { Customers } from './pages/Customers';
import { Sales } from './pages/Sales';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { ActivityPage } from './pages/Activity';
import { Users } from './pages/Users';
import { Permissions } from './pages/Permissions';
import { Forecasting } from './pages/Forecasting';
import { StoreManager } from './pages/StoreManager';
import { CashDrawerPage } from './pages/CashDrawer';
import { Stock } from './pages/Stock';
import { Purchases } from './pages/Purchases';
import { Expenses } from './pages/Expenses';
import { MarketingCampaigns } from './pages/MarketingCampaigns';
import { MainLayout } from './components/Layout/MainLayout';
import { WindowTitleBar } from './components/Layout/WindowTitleBar';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastContainer } from './components/ui/Toast';
import { useAuthStore } from './store/authStore';

type UserPermKey = 'permViewReports' | 'permManageProducts' | 'permViewSales' |
    'permViewGstReports' | 'permEditSettings' | 'permManageUsers' | 'permViewInsights' | 'permManageCashDrawer' | 'permManageInventory' | 'permDeleteAudit';

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
    return isAuthenticated ? <>{children}</> : <Navigate to="/login" />;
};

const InsightsRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const user = useAuthStore((state) => state.user);
    const allowed = !!user && (user.role === 'ADMIN' || user.permViewInsights);
    return allowed ? <>{children}</> : <Navigate to="/pos" replace />;
};

const PermissionRoute: React.FC<{ children: React.ReactNode; perm?: UserPermKey }> = ({ children, perm }) => {
    const user = useAuthStore((state) => state.user);
    const allowed = !!user && (user.role === 'ADMIN' || (perm ? !!user[perm] : false));
    return allowed ? <>{children}</> : <Navigate to="/pos" replace />;
};

// Wraps each page in its own error boundary so one crash doesn't bring down the whole app
const PageBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <ErrorBoundary>{children}</ErrorBoundary>
);

function App() {
    return (
        <div className="h-screen flex flex-col bg-gray-50 dark:bg-dark-bg">
            <WindowTitleBar />
            <ToastContainer />
            <div className="flex-1 min-h-0">
                <HashRouter>
                    <Routes>
                        <Route path="/login" element={<Login />} />
                        <Route
                            path="/"
                            element={
                                <ProtectedRoute>
                                    <MainLayout />
                                </ProtectedRoute>
                            }
                        >
                            <Route
                                index
                                element={
                                    <PageBoundary><Dashboard /></PageBoundary>
                                }
                            />
                            <Route path="pos" element={<PageBoundary><POS /></PageBoundary>} />
                            <Route
                                path="products"
                                element={
                                    <PermissionRoute perm="permManageProducts">
                                        <PageBoundary><Products /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="stock"
                                element={
                                    <PermissionRoute perm="permManageInventory">
                                        <PageBoundary><Stock /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route path="profit" element={<PageBoundary><Profit /></PageBoundary>} />
                            <Route path="expenses" element={<PermissionRoute perm="permManageCashDrawer"><PageBoundary><Expenses /></PageBoundary></PermissionRoute>} />
                            <Route path="purchases" element={<PermissionRoute perm="permManageInventory"><PageBoundary><Purchases /></PageBoundary></PermissionRoute>} />
                            <Route path="customers" element={<PageBoundary><Customers /></PageBoundary>} />
                            <Route
                                path="sales"
                                element={
                                    <PermissionRoute perm="permViewSales">
                                        <PageBoundary><Sales /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="reports"
                                element={
                                    <PermissionRoute perm="permViewGstReports">
                                        <PageBoundary><Reports /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="settings"
                                element={
                                    <PermissionRoute perm="permEditSettings">
                                        <PageBoundary><Settings /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="campaigns"
                                element={
                                    <PermissionRoute perm="permEditSettings">
                                        <PageBoundary><MarketingCampaigns /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="users"
                                element={
                                    <PermissionRoute perm="permManageUsers">
                                        <PageBoundary><Users /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="permissions"
                                element={
                                    <PermissionRoute perm="permManageUsers">
                                        <PageBoundary><Permissions /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="activity"
                                element={
                                    <PermissionRoute perm="permDeleteAudit">
                                        <PageBoundary><ActivityPage /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="cash-drawer"
                                element={
                                    <PermissionRoute perm="permManageCashDrawer">
                                        <PageBoundary><CashDrawerPage /></PageBoundary>
                                    </PermissionRoute>
                                }
                            />
                            <Route
                                path="forecasting"
                                element={
                                    <InsightsRoute>
                                        <PageBoundary><Forecasting /></PageBoundary>
                                    </InsightsRoute>
                                }
                            />
                            <Route
                                path="manager"
                                element={
                                    <InsightsRoute>
                                        <PageBoundary><StoreManager /></PageBoundary>
                                    </InsightsRoute>
                                }
                            />
                        </Route>
                    </Routes>
                </HashRouter>
            </div>
        </div>
    );
}

export default App;

