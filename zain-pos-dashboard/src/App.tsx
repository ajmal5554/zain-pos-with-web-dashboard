import * as React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DateFilterProvider } from './contexts/DateFilterContext';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { hasRouteAccess } from './lib/permissions';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Sales from './pages/Sales';
import CashDrawerPage from './pages/CashDrawer';
import Inventory from './pages/Inventory';
import Reports from './pages/Reports';
import ActivityPage from './pages/Activity';
import ProductsPage from './pages/Products';
import CustomersPage from './pages/Customers';
import ForecastingPage from './pages/Forecasting';
import StoreManagerPage from './pages/StoreManager';
import UsersPage from './pages/Users';
import PermissionsPage from './pages/Permissions';
import SettingsPage from './pages/Settings';
import SocialAutoPostPage from './pages/SocialAutoPost';
import WhatsAppInboxPage from './pages/WhatsAppInbox';
import BroadcastLogsPage from './pages/BroadcastLogs';
import NotificationsPage from './pages/Notifications';
import './index.css';

function AppBootScreen() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 px-6">
      <div className="flex flex-col items-center gap-6 w-full max-w-xs">
        {/* App Icon */}
        <div className="h-16 w-16 flex items-center justify-center rounded-[1.25rem] bg-slate-950 p-3 shadow-sm dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <img src="/icon.ico" className="h-full w-full object-contain rounded-lg" alt="Zain POS Logo" />
        </div>
        
        {/* Black/White Loading Bar */}
        <div className="w-28 h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-slate-950 dark:bg-slate-50" />
        </div>
      </div>
    </div>
  );
}

function PrivateRoute({ children, routePath }: { children: React.ReactNode; routePath?: string }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AppBootScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (routePath && !hasRouteAccess(user, routePath)) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border bg-white p-10 text-center max-w-md mx-auto mt-12">
        <ShieldAlert className="h-10 w-10 text-amber-600 mb-3" />
        <h2 className="text-lg font-semibold text-slate-900">Access Restricted</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Your account does not have permission to view this section. Ask the store owner to enable access in Permissions.
        </p>
      </div>
    );
  }

  return <>{children}</>;
}

function AppRoutes() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route
        path="/login"
        element={user ? <Navigate to="/" /> : <Login />}
      />
      <Route
        path="/"
        element={
          <PrivateRoute>
            <DashboardLayout>
              <Dashboard />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/sales"
        element={
          <PrivateRoute routePath="/sales">
            <DashboardLayout>
              <Sales />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/cash-drawer"
        element={
          <PrivateRoute routePath="/cash-drawer">
            <DashboardLayout>
              <CashDrawerPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/inventory"
        element={
          <PrivateRoute routePath="/inventory">
            <DashboardLayout>
              <Inventory />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/products"
        element={
          <PrivateRoute routePath="/products">
            <DashboardLayout>
              <ProductsPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/customers"
        element={
          <PrivateRoute routePath="/customers">
            <DashboardLayout>
              <CustomersPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/social"
        element={
          <PrivateRoute routePath="/social">
            <DashboardLayout>
              <SocialAutoPostPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/whatsapp-inbox"
        element={
          <PrivateRoute routePath="/whatsapp-inbox">
            <DashboardLayout>
              <WhatsAppInboxPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/broadcast-logs"
        element={
          <PrivateRoute routePath="/broadcast-logs">
            <DashboardLayout>
              <BroadcastLogsPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/notifications"
        element={
          <PrivateRoute>
            <DashboardLayout>
              <NotificationsPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/invoices"
        element={
          <PrivateRoute routePath="/invoices">
            <DashboardLayout>
              <Sales />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/reports"
        element={
          <PrivateRoute routePath="/reports">
            <DashboardLayout>
              <Reports />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/forecasting"
        element={
          <PrivateRoute routePath="/forecasting">
            <DashboardLayout>
              <ForecastingPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/manager"
        element={
          <PrivateRoute routePath="/manager">
            <DashboardLayout>
              <StoreManagerPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/users"
        element={
          <PrivateRoute routePath="/users">
            <DashboardLayout>
              <UsersPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/permissions"
        element={
          <PrivateRoute routePath="/permissions">
            <DashboardLayout>
              <PermissionsPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <PrivateRoute routePath="/settings">
            <DashboardLayout>
              <SettingsPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route
        path="/activity"
        element={
          <PrivateRoute routePath="/activity">
            <DashboardLayout>
              <ActivityPage />
            </DashboardLayout>
          </PrivateRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

import { Toaster } from 'react-hot-toast';
import { NotificationProvider } from './contexts/NotificationContext';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <NotificationProvider>
          <DateFilterProvider>
            <Toaster position="top-right" />
            <AppRoutes />
          </DateFilterProvider>
        </NotificationProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
