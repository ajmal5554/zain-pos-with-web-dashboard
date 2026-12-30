import { printService } from '../services/print.service';
import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
    Save,
    Trash2,
    Download,
    Upload,
    FileSpreadsheet,
    Cloud,
    RefreshCw,
    Monitor,
    Printer,
    Database,
    Package,
    Globe,
    Info,
    Tag,
    Wifi,
    CreditCard,
    MessageSquare,
    Eye,
    EyeOff,
    Copy
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { showToast } from '../components/ui/Toast';
import { ReceiptDesigner } from '../components/settings/ReceiptDesigner';
import { LabelDesigner } from '../components/settings/LabelDesigner';
import { VersionInfo } from '../components/settings/VersionInfo';
import { MessagingSettings } from '../components/settings/MessagingSettings';
import { db } from '../lib/db';
import { useAuthStore } from '../store/authStore';
import { getStoredPaymentMethods, saveStoredPaymentMethods, PaymentMethodsConfig } from '../lib/paymentMethods';
import { usePersistedState, useRestoreScroll } from '../lib/pageState';
import packageInfo from '../../package.json';

type SettingsTab = 'general' | 'sync' | 'print' | 'messaging' | 'data' | 'version';

export const Settings: React.FC = () => {
    const { user } = useAuthStore();
    const location = useLocation();
    const hasSyncTabOverride = new URLSearchParams(location.search).get('tab') === 'sync';
    const [activeTab, setActiveTab] = usePersistedState<SettingsTab>('settings', 'activeTab', 'general', {
        hasOverride: hasSyncTabOverride,
        overrideValue: 'sync',
    });
    useRestoreScroll(true);
    useEffect(() => {
        if (new URLSearchParams(location.search).get('tab') === 'sync') setActiveTab('sync');
    }, [location.search]);
    const [shopSettings, setShopSettings] = useState({
        shopName: 'ZAIN GENTS PALACE',
        address: 'CHIRAMMAL TOWER, BEHIND CANARA BANK\nRAJA ROAD, NILESHWAR',
        phone: '9037106449, 7907026827',
        gstin: '32PVGPS0686J1ZV',
        email: '',
        logo: '',
        reviewUrl: '',
        website: '',
    });

    const [printerSettings, setPrinterSettings] = useState({
        receiptPrinter: '',
        labelPrinter: 'TSC TTP-244 Plus',
        pageSize: '80mm',
        contentWidth: 72,
        fontFamily: 'sans-serif',
        fontSize: 12,
        isBold: false,
        showMRP: false,
        showRate: false,
        showRateSubline: false,
        showItemDiscount: false,
        showPaidLine: false,
        showChangeLine: false,
    });

    const [detectedPrinters, setDetectedPrinters] = useState<Array<{ name: string; isDefault: boolean }>>([]);
    const [refreshingPrinters, setRefreshingPrinters] = useState(false);
    const [receiptTestStatus, setReceiptTestStatus] = useState('');
    const [testingReceipt, setTestingReceipt] = useState(false);
    const refreshPrinters = async () => {
        setRefreshingPrinters(true);
        try {
            const result = await window.electronAPI.print.listPrinters();
            if (!result.success) throw new Error(result.error || 'Could not detect printers');
            setDetectedPrinters(result.data || []);
            if (!result.data?.length) showToast('No Windows printers detected. Check the driver and connection.', 'warning');
        } catch (error) { showToast(error instanceof Error ? error.message : 'Printer discovery failed', 'error'); }
        finally { setRefreshingPrinters(false); }
    };
    useEffect(() => { if (activeTab === 'print') void refreshPrinters(); }, [activeTab]);

    const [backupConfig, setBackupConfig] = useState({
        enabled: true,
        intervalMinutes: 0
    });

    const [syncConfig, setSyncConfig] = useState({
        apiUrl: '',
        syncSecret: '',
        intervalMinutes: 0
    });
    const [showSyncSecret, setShowSyncSecret] = useState(false);

    const [paymentMethods, setPaymentMethods] = useState<PaymentMethodsConfig>(getStoredPaymentMethods);

    const [syncing, setSyncing] = useState(false);
    const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'success' | 'error'>('idle');

    // Bulk sync state
    const [bulkSyncing, setBulkSyncing] = useState(false);
    const [bulkCancelling, setBulkCancelling] = useState(false);
    const [bulkSyncOutcome, setBulkSyncOutcome] = useState<'idle' | 'completed' | 'cancelled' | 'error'>('idle');
    const [bulkSyncProgress, setBulkSyncProgress] = useState({ total: 0, synced: 0, percentage: 0, message: '' });
    const [showBulkSyncConfirm, setShowBulkSyncConfirm] = useState(false);
    const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
    const [showTaxUpdateConfirm, setShowTaxUpdateConfirm] = useState(false);

    useEffect(() => {
        loadSettings();
        let active = true;

        const applyBulkStatus = (status: any) => {
            if (!active || !status) return;
            if (status.running) {
                setBulkSyncing(true);
                setBulkSyncOutcome('idle');
                setBulkSyncProgress({
                    total: status.total || 0,
                    synced: status.synced || 0,
                    percentage: status.percentage || 0,
                    message: status.message || 'Resuming bulk sync...'
                });
                return;
            }
            setBulkSyncing(false);
            setBulkCancelling(false);
            if (status.error) {
                setBulkSyncOutcome('error');
                setBulkSyncProgress({
                    total: status.total || 0,
                    synced: status.synced || 0,
                    percentage: status.percentage || 0,
                    message: status.error
                });
            } else if (status.cancelled) {
                setBulkSyncOutcome('cancelled');
                setBulkSyncProgress({
                    total: status.total || 0,
                    synced: status.synced || 0,
                    percentage: status.percentage || 0,
                    message: status.message || 'Bulk sync paused.'
                });
            } else if (status.completed) {
                setBulkSyncOutcome('completed');
                setBulkSyncProgress({
                    total: status.total || 0,
                    synced: status.synced || 0,
                    percentage: status.percentage ?? 100,
                    message: status.message || 'Bulk sync complete!'
                });
            }
        };

        window.electronAPI?.db?.getBulkSyncStatus?.().then(applyBulkStatus).catch(() => undefined);

        const unsubscribe = window.electronAPI?.db?.onBulkSyncProgress?.((progress: any) => {
            if (!active || !progress) return;
            if (progress.running === false) {
                applyBulkStatus(progress);
            } else {
                setBulkSyncing(true);
                setBulkSyncOutcome('idle');
                setBulkSyncProgress({
                    total: progress.total || 0,
                    synced: progress.synced || 0,
                    percentage: progress.percentage || 0,
                    message: progress.message || ''
                });
            }
        });

        return () => {
            active = false;
            if (typeof unsubscribe === 'function') unsubscribe();
        };
    }, []);

    useEffect(() => {
        if (!bulkSyncing) return;
        let cancelled = false;
        const timer = setInterval(async () => {
            try {
                const status = await window.electronAPI?.db?.getBulkSyncStatus?.();
                if (cancelled || !status) return;
                if (!status.running) {
                    setBulkSyncing(false);
                    setBulkCancelling(false);
                    if (status.error) {
                        setBulkSyncOutcome('error');
                        setBulkSyncProgress({
                            total: status.total || 0,
                            synced: status.synced || 0,
                            percentage: status.percentage || 0,
                            message: status.error
                        });
                        showToast('Bulk sync stopped: ' + status.error, 'error');
                    } else if (status.cancelled) {
                        setBulkSyncOutcome('cancelled');
                        setBulkSyncProgress({
                            total: status.total || 0,
                            synced: status.synced || 0,
                            percentage: status.percentage || 0,
                            message: status.message || 'Bulk sync paused.'
                        });
                    } else if (status.message) {
                        setBulkSyncOutcome('completed');
                        setBulkSyncProgress({
                            total: status.total || 0,
                            synced: status.synced || 0,
                            percentage: status.percentage || 100,
                            message: status.message
                        });
                    }
                }
            } catch {
                // Ignore transient status poll errors
            }
        }, 2000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [bulkSyncing]);

    const loadSettings = async () => {
        try {
            const shopResult = await window.electronAPI.settings.get({ key: 'SHOP_SETTINGS' });
            if (shopResult?.success && shopResult.data) {
                setShopSettings(prev => ({ ...prev, ...JSON.parse(shopResult.data as string) }));
            }

            const printerResult = await window.electronAPI.settings.get({ key: 'PRINTER_CONFIG' });
            if (printerResult?.success && printerResult.data) {
                setPrinterSettings(prev => ({ ...prev, ...JSON.parse(printerResult.data as string) }));
            }

            const apiResult = await window.electronAPI.settings.get({ key: 'CLOUD_API_URL' });
            const secretResult = await window.electronAPI.settings.get({ key: 'CLOUD_SYNC_SECRET' });
            const configResult = await window.electronAPI.settings.get({ key: 'CLOUD_SYNC_CONFIG' });

            const interval = configResult?.success && configResult.data ? JSON.parse(configResult.data as string).intervalMinutes : 0;
            const apiUrl = apiResult?.success ? apiResult.data || '' : '';
            const syncSecret = secretResult?.success ? secretResult.data || '' : '';

            setSyncConfig({ apiUrl, syncSecret, intervalMinutes: interval });

            const backupResult = await window.electronAPI.settings.get({ key: 'BACKUP_CONFIG' });
            if (backupResult?.success && backupResult.data) {
                setBackupConfig(JSON.parse(backupResult.data as string));
            }

            const pmResult = await window.electronAPI.settings.get({ key: 'PAYMENT_METHODS' });
            if (pmResult?.success && pmResult.data) {
                try {
                    const parsed = JSON.parse(pmResult.data as string);
                    const merged = saveStoredPaymentMethods(parsed);
                    setPaymentMethods(merged);
                } catch (e) {
                    console.error('Failed to parse PAYMENT_METHODS setting:', e);
                }
            }
        } catch (error) {
            console.error('Failed to load settings:', error);
        }
    };

    const handleSaveShopSettings = async () => {
        try {
            const trimmedReviewUrl = (shopSettings.reviewUrl || '').trim();
            if (trimmedReviewUrl && !/^https?:\/\/\S+$/i.test(trimmedReviewUrl)) {
                showToast('Google Review Link must start with https:// or http://', 'warning');
                return;
            }
            const trimmedWebsite = (shopSettings.website || '').trim();
            if (trimmedWebsite && !/^https?:\/\/\S+$/i.test(trimmedWebsite)) {
                showToast('Shop Website must start with https:// or http://', 'warning');
                return;
            }
            const normalizedShopSettings = { ...shopSettings, reviewUrl: trimmedReviewUrl, website: trimmedWebsite };
            setShopSettings(normalizedShopSettings);
            saveStoredPaymentMethods(paymentMethods);
            const userId = user?.id || 'default-user';
            const results = await Promise.all([
                window.electronAPI.settings.set({
                    key: 'SHOP_SETTINGS',
                    value: JSON.stringify(normalizedShopSettings),
                    userId
                }),
                window.electronAPI.settings.set({
                    key: 'PAYMENT_METHODS',
                    value: JSON.stringify(paymentMethods),
                    userId
                })
            ]);
            const failed = results.find((result: { success?: boolean; error?: string }) => !result?.success);
            if (failed) {
                throw new Error(failed.error || 'Failed to save shop settings');
            }
            window.dispatchEvent(new CustomEvent('shop-brand-updated', {
                detail: {
                    shopName: shopSettings.shopName || 'Zain POS',
                    logo: shopSettings.logo || '',
                }
            }));
            window.dispatchEvent(new CustomEvent('payment-methods-updated', {
                detail: paymentMethods
            }));
            showToast('Shop settings saved!', 'success');
        } catch (error) {
            showToast('Failed to save shop settings', 'error');
        }
    };

    const handleSavePrinterSettings = async () => {
        // Validate printer names before saving
        if (!printerSettings.receiptPrinter?.trim()) {
            showToast('Receipt Printer Name cannot be empty', 'warning');
            return;
        }
        if (!printerSettings.labelPrinter?.trim()) {
            showToast('Label Printer Name cannot be empty', 'warning');
            return;
        }

        try {
            const userId = user?.id || 'default-user';
            const result = await window.electronAPI.settings.set({
                key: 'PRINTER_CONFIG',
                value: JSON.stringify(printerSettings),
                userId
            });
            if (!result?.success) {
                throw new Error(result?.error || 'Failed to save printer settings');
            }
            showToast('Printer settings saved successfully!', 'success');
        } catch (error) {
            showToast(`Failed to save printer settings: ${(error as Error).message}`, 'error');
        }
    };

    const handlePrintTestReceipt = async () => {
        if (testingReceipt) return;
        setReceiptTestStatus('Preparing test receipt…');
        setTestingReceipt(true);
        try {
            if (!printerSettings.receiptPrinter?.trim()) {
                showToast('Please set a Receipt Printer Name first', 'warning');
                setReceiptTestStatus('Select a receipt printer above first.');
                return;
            }

            await printService.printReceipt({
                shopName: shopSettings.shopName, shopAddress: shopSettings.address, shopPhone: shopSettings.phone,
                gstin: shopSettings.gstin, logo: shopSettings.logo, reviewUrl: shopSettings.reviewUrl, billNo: 'TEST-001', date: new Date(),
                customerName: 'TEST RECEIPT — NOT A SALE', items: [{ name: 'Test item', quantity: 1, mrp: 100, rate: 100, total: 100 }],
                subtotal: 100, discount: 0, cgst: 2.38, sgst: 2.38, grandTotal: 100,
                paymentMethod: 'CASH', paidAmount: 100, changeAmount: 0, userName: user?.name || 'Test'
            }, printerSettings, { mode: 'TEST', source: 'Settings → Printing' });
            showToast('Test job accepted by Windows. Please check the printed receipt.', 'success');
            setReceiptTestStatus('Windows accepted the test job. This does not confirm physical printing. Check the receipt and Windows queue.');
        } catch (error) {
            showToast(`Failed to print test receipt: ${(error as Error).message}`, 'error');
            setReceiptTestStatus(`Test failed: ${(error as Error).message}`);
        } finally {
            setTestingReceipt(false);
        }
    };

    const handlePrintTestLabel = async () => {
        try {
            if (!printerSettings.labelPrinter?.trim()) {
                showToast('Please set a Label Printer Name first', 'warning');
                return;
            }

            const testData = {
                shopName: shopSettings.shopName || 'Zain POS',
                productName: 'Test Product',
                productCode: 'TEST-001',
                price: 'Rs.999.00',
                barcode: '1234567890123'
            };

            const result = await window.electronAPI.print.testLabel({
                data: testData,
                printer: printerSettings.labelPrinter
            });

            if (result?.success) {
                showToast('Test label sent to printer!', 'success');
            } else {
                throw new Error(result?.error || 'Unknown error');
            }
        } catch (error) {
            showToast(`Failed to print test label: ${(error as Error).message}`, 'error');
        }
    };

    const handleTestReceiptConnection = async () => {
        try {
            const result = await window.electronAPI.print.testConnection({
                printer: printerSettings.receiptPrinter,
                type: 'receipt'
            });

            if (result?.success) {
                showToast(`Receipt printer ready: ${printerSettings.receiptPrinter} (${result.data?.status || 'Ready'}).`, 'success');
            } else {
                throw new Error(result?.error || 'Cannot connect to printer');
            }
        } catch (error) {
            showToast(`Receipt printer connection failed: ${(error as Error).message}`, 'error');
        }
    };

    const handleTestLabelConnection = async () => {
        try {
            const result = await window.electronAPI.print.testConnection({
                printer: printerSettings.labelPrinter,
                type: 'label'
            });

            if (result?.success) {
                showToast(`Label printer ready: ${printerSettings.labelPrinter} (${result.data?.status || 'Ready'}).`, 'success');
            } else {
                throw new Error(result?.error || 'Cannot connect to printer');
            }
        } catch (error) {
            showToast(`Label printer connection failed: ${(error as Error).message}`, 'error');
        }
    };

    const handleSaveSyncSettings = async () => {
        try {
            setSyncing(true);
            const userId = user?.id || 'default-user';
            const apiSaveResult = await window.electronAPI.settings.set({
                key: 'CLOUD_API_URL',
                value: syncConfig.apiUrl,
                userId
            });
            if (!apiSaveResult?.success) {
                throw new Error(apiSaveResult?.error || 'Failed to save cloud API URL');
            }
            const secretSaveResult = await window.electronAPI.settings.set({
                key: 'CLOUD_SYNC_SECRET',
                value: syncConfig.syncSecret,
                userId
            });
            if (!secretSaveResult?.success) {
                throw new Error(secretSaveResult?.error || 'Failed to save cloud sync secret');
            }
            await window.electronAPI.db.configureSync({ intervalMinutes: syncConfig.intervalMinutes });
            showToast('Cloud Sync configured successfully!', 'success');
        } catch (error) {
            showToast('Failed to save sync settings', 'error');
        } finally {
            setSyncing(false);
        }
    };

    const handleSyncNow = async () => {
        if (syncStatus !== 'idle') return; // Prevent multiple syncs

        try {
            setSyncStatus('syncing');
            const res = await window.electronAPI.db.syncNow();

            if (res.success) {
                setSyncStatus('success');
                showToast(res.message || 'Sync completed successfully!', 'success');
            } else {
                setSyncStatus('error');
                showToast(res.error || 'Sync failed', 'error');
                console.error('Sync failed:', res.error);
            }
        } catch (error: any) {
            setSyncStatus('error');
            showToast(error.message || 'Sync failed', 'error');
            console.error('Sync error:', error);
        }

        // Reset status after 3 seconds
        setTimeout(() => {
            setSyncStatus('idle');
        }, 3000);
    };

    const handleBulkSync = () => {
        if (bulkSyncing) return;
        setShowBulkSyncConfirm(true);
    };

    const handleCancelBulkSync = async () => {
        if (!bulkSyncing || bulkCancelling) return;
        setBulkCancelling(true);
        try {
            await window.electronAPI.db.cancelBulkSync?.();
            setBulkSyncProgress(prev => ({ ...prev, message: 'Stopping after current batch...' }));
        } catch (err: any) {
            showToast('Could not cancel bulk sync: ' + (err?.message || 'Unknown error'), 'error');
            setBulkCancelling(false);
        }
    };

    const executeBulkSync = async () => {
        setShowBulkSyncConfirm(false);
        try {
            setBulkSyncing(true);
            setBulkCancelling(false);
            setBulkSyncOutcome('idle');
            setBulkSyncProgress({ total: 0, synced: 0, percentage: 0, message: 'Starting bulk sync...' });

            const res: any = await window.electronAPI.db.bulkSyncAll();

            if (res?.alreadyRunning) {
                const status = await window.electronAPI.db.getBulkSyncStatus?.();
                if (status?.running) {
                    setBulkSyncProgress({
                        total: status.total || 0,
                        synced: status.synced || 0,
                        percentage: status.percentage || 0,
                        message: status.message || 'Bulk sync is already running...'
                    });
                    return;
                }
            }

            if (res?.success) {
                showToast(res.message || 'Bulk sync completed successfully!', 'success');
                setBulkSyncOutcome('completed');
                setBulkSyncProgress(prev => ({ ...prev, percentage: 100, message: res.message || 'Complete!' }));
            } else if (res?.cancelled) {
                showToast(res.error || 'Bulk sync paused. Click Start Initial Sync anytime to resume.', 'warning');
                setBulkSyncOutcome('cancelled');
                setBulkSyncProgress(prev => ({ ...prev, message: res.error || 'Paused.' }));
            } else {
                const errMsg = res?.error || 'Unknown error';
                showToast('Bulk sync failed: ' + errMsg, 'error');
                setBulkSyncOutcome('error');
                setBulkSyncProgress(prev => ({ ...prev, message: errMsg }));
            }
        } catch (error: any) {
            console.error('Bulk sync error:', error);
            showToast('Bulk sync failed: ' + error.message, 'error');
            setBulkSyncOutcome('error');
            setBulkSyncProgress(prev => ({ ...prev, message: error.message }));
        } finally {
            setBulkCancelling(false);
            const liveStatus = await window.electronAPI.db.getBulkSyncStatus?.().catch(() => null);
            if (!liveStatus?.running) {
                setBulkSyncing(false);
            }
        }
    };

    const handleSaveBackupConfig = async () => {
        try {
            const res = await window.electronAPI.db.configureBackup(backupConfig);
            if (res.success) showToast('Backup configuration updated!', 'success');
            else showToast(res.error || 'Failed to update backup config', 'error');
        } catch (e: any) {
            showToast('Error saving backup config: ' + (e?.message || ''), 'error');
        }
    };

    const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onloadend = () => {
                setShopSettings({ ...shopSettings, logo: reader.result as string });
            };
            reader.readAsDataURL(file);
        }
    };

    const TabButton: React.FC<{ id: SettingsTab; label: string; icon: any }> = ({ id, label, icon: Icon }) => (
        <button
            onClick={() => setActiveTab(id)}
            className={`flex items-center gap-2 px-6 py-3 font-medium transition-all border-b-2 ${activeTab === id
                ? 'border-blue-600 text-blue-600 bg-blue-50/50 dark:bg-blue-900/10'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/50'
                }`}
        >
            <Icon className="w-4 h-4" />
            {label}
        </button>
    );

    return (
        <div className="space-y-6">
            <div className="bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border rounded-xl shadow-sm overflow-hidden flex flex-col">
                {/* Tabs Header */}
                <div className="flex items-center justify-between border-b border-gray-200 dark:border-dark-border overflow-x-auto no-scrollbar">
                    <div className="flex">
                        <TabButton id="general" label="Shop Info" icon={Monitor} />
                        <TabButton id="sync" label="Cloud & Backup" icon={Globe} />
                        <TabButton id="print" label="Printer & Design" icon={Printer} />
                        <TabButton id="messaging" label="Messaging & SMS" icon={MessageSquare} />
                        <TabButton id="data" label="Data Tools" icon={Package} />
                        <TabButton id="version" label="Version Info" icon={Tag} />
                    </div>
                </div>

                {/* Tab Content */}
                <div className="p-8">
                    {activeTab === 'general' && (
                        <div className="w-full animate-in fade-in slide-in-from-bottom-2 duration-300">
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                                {/* Left Column: Business Identity Form (7 cols) */}
                                <div className="lg:col-span-7 xl:col-span-7 space-y-6">
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-100 dark:border-dark-border p-6 shadow-xs space-y-6">
                                        <div className="border-b border-gray-100 dark:border-dark-border pb-4">
                                            <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                                                <Info className="w-5 h-5 text-primary-600 dark:text-primary-400" />
                                                Business Identity &amp; Contact Details
                                            </h3>
                                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                                These details are automatically printed on thermal receipts, customer invoices, and reports.
                                            </p>
                                        </div>

                                        {/* Logo Upload Card */}
                                        <div className="flex items-center gap-5 p-4 bg-gray-50 dark:bg-gray-800/40 rounded-xl border border-gray-100 dark:border-gray-800">
                                            <div className="relative group shrink-0">
                                                <div className="w-20 h-20 rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-600 flex items-center justify-center overflow-hidden bg-white dark:bg-gray-900 shadow-2xs">
                                                    {shopSettings.logo ? (
                                                        <img src={shopSettings.logo} alt="Logo" className="w-full h-full object-contain p-1" />
                                                    ) : (
                                                        <Monitor className="w-8 h-8 text-gray-300 dark:text-gray-600" />
                                                    )}
                                                </div>
                                                <label className="absolute inset-0 flex items-center justify-center bg-black/60 text-white opacity-0 group-hover:opacity-100 cursor-pointer transition-opacity rounded-xl text-xs font-semibold text-center p-1">
                                                    Change Logo
                                                    <input type="file" className="hidden" accept="image/*" onChange={handleLogoChange} />
                                                </label>
                                            </div>
                                            <div className="flex-1 min-w-0 space-y-1">
                                                <p className="font-bold text-sm text-gray-900 dark:text-white">Official Shop Logo</p>
                                                <p className="text-xs text-gray-500 dark:text-gray-400">High contrast PNG or JPEG. Prints at the top of digital and physical bills.</p>
                                                {shopSettings.logo && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setShopSettings({ ...shopSettings, logo: '' })}
                                                        className="text-xs font-medium text-red-500 hover:text-red-600 hover:underline pt-0.5"
                                                    >
                                                        Remove Logo
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <Input
                                                label="Shop Name"
                                                value={shopSettings.shopName}
                                                onChange={(e) => setShopSettings({ ...shopSettings, shopName: e.target.value })}
                                                placeholder="e.g. ZAIN GENTS PALACE"
                                            />
                                            <Input
                                                label="Email Address"
                                                type="email"
                                                value={shopSettings.email}
                                                onChange={(e) => setShopSettings({ ...shopSettings, email: e.target.value })}
                                                placeholder="shop@example.com"
                                            />
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <Input
                                                label="Phone Numbers"
                                                value={shopSettings.phone}
                                                onChange={(e) => setShopSettings({ ...shopSettings, phone: e.target.value })}
                                                placeholder="e.g. 9037106449, 7907026827"
                                            />
                                            <Input
                                                label="GSTIN"
                                                value={shopSettings.gstin}
                                                onChange={(e) => setShopSettings({ ...shopSettings, gstin: e.target.value })}
                                                placeholder="e.g. 32PVGPS0686J1ZV"
                                            />
                                        </div>

                                        <div>
                                            <label className="label">Full Address</label>
                                            <textarea
                                                value={shopSettings.address}
                                                onChange={(e) => setShopSettings({ ...shopSettings, address: e.target.value })}
                                                className="input min-h-[96px] py-2 leading-relaxed"
                                                placeholder="Shop location, building, street, city, pin..."
                                            />
                                        </div>

                                        <div>
                                            <Input
                                                label="Shop Website (Optional)"
                                                type="url"
                                                value={shopSettings.website || ''}
                                                onChange={(e) => setShopSettings({ ...shopSettings, website: e.target.value })}
                                                placeholder="https://yourshop.com"
                                            />
                                            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                                                Appears as a clickable link on WhatsApp invoice PDFs.
                                            </p>
                                        </div>

                                        <div>
                                            <Input
                                                label="Google Review Link"
                                                type="url"
                                                value={shopSettings.reviewUrl || ''}
                                                onChange={(e) => setShopSettings({ ...shopSettings, reviewUrl: e.target.value })}
                                                placeholder="https://g.page/r/your-shop-id/review"
                                            />
                                            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                                                Paste your Google Business Profile “Ask for reviews” link. It prints as a QR code on receipts and attaches to WhatsApp invoices.
                                            </p>
                                        </div>

                                        <div className="pt-2">
                                            <Button variant="primary" onClick={handleSaveShopSettings} className="w-full sm:w-auto px-8">
                                                <Save className="w-4 h-4" />
                                                Save General Settings
                                            </Button>
                                        </div>
                                    </div>
                                </div>

                                {/* Right Column: Accepted Payment Methods (5 cols) */}
                                <div className="lg:col-span-5 xl:col-span-5 space-y-6">
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-100 dark:border-dark-border p-6 shadow-xs space-y-4">
                                        <div className="border-b border-gray-100 dark:border-dark-border pb-3">
                                            <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                                                <CreditCard className="w-5 h-5 text-indigo-500" />
                                                Accepted Payment Methods
                                            </h3>
                                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                                Toggle methods allowed at checkout and displayed on dashboard payment breakdowns.
                                            </p>
                                        </div>

                                        <div className="grid grid-cols-2 gap-2.5">
                                            {([
                                                { key: 'CASH', label: 'Cash', onCls: 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300', dotCls: 'bg-emerald-500' },
                                                { key: 'UPI', label: 'UPI / QR', onCls: 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/30 dark:text-sky-300', dotCls: 'bg-sky-500' },
                                                { key: 'CARD', label: 'Card (Swipe)', onCls: 'border-purple-500 bg-purple-50 text-purple-700 dark:bg-purple-950/30 dark:text-purple-300', dotCls: 'bg-purple-500' },
                                                { key: 'SPLIT', label: 'Split Payment', onCls: 'border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300', dotCls: 'bg-amber-500' },
                                            ] as const).map(({ key, label, onCls, dotCls }) => {
                                                const enabled = paymentMethods[key];
                                                const enabledCount = Object.values(paymentMethods).filter(Boolean).length;
                                                const isLastEnabled = enabled && enabledCount === 1;
                                                return (
                                                    <button
                                                        key={key}
                                                        type="button"
                                                        disabled={isLastEnabled}
                                                        onClick={async () => {
                                                            const updated = saveStoredPaymentMethods({ [key]: !paymentMethods[key] });
                                                            setPaymentMethods(updated);
                                                            try {
                                                                const userId = user?.id || 'default-user';
                                                                await window.electronAPI.settings.set({
                                                                    key: 'PAYMENT_METHODS',
                                                                    value: JSON.stringify(updated),
                                                                    userId
                                                                });
                                                                window.dispatchEvent(new CustomEvent('payment-methods-updated', {
                                                                    detail: updated
                                                                }));
                                                            } catch (err) {
                                                                console.error('Failed to auto-save payment method toggle:', err);
                                                            }
                                                        }}
                                                        className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl border-2 font-semibold text-xs sm:text-sm transition-all
                                                            ${enabled ? onCls : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-400 dark:text-gray-500'}
                                                            ${isLastEnabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:opacity-90 active:scale-[0.98]'}`}
                                                    >
                                                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${enabled ? dotCls : 'bg-gray-300 dark:bg-gray-600'}`} />
                                                        <span className="truncate">{label}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        <p className="text-[11px] text-gray-400 dark:text-gray-500 leading-tight">
                                            Tip: Turning off <strong>Card</strong> hides card payment in POS checkout, Sales History payment filters/modals, and removes 0-value card columns from Dashboard audit tables.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'sync' && (
                        <div className="w-full space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
                                {/* Cloud Sync Section */}
                                <div className="space-y-6 p-6 bg-blue-50/30 dark:bg-blue-900/5 rounded-2xl border border-blue-100 dark:border-blue-900/30 shadow-2xs">
                                    <div className="flex items-center gap-3">
                                        <div className="p-2.5 bg-blue-600 rounded-xl shadow-md shadow-blue-200 dark:shadow-none">
                                            <Cloud className="w-6 h-6 text-white" />
                                        </div>
                                        <div>
                                            <h3 className="font-bold text-lg text-gray-900 dark:text-white">Cloud Sync</h3>
                                            <p className="text-xs text-gray-500 italic">Connected Cloud Dashboard</p>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <Input
                                            label="Cloud API URL"
                                            value={syncConfig.apiUrl}
                                            placeholder="https://your-api.railway.app"
                                            onChange={(e) => setSyncConfig({ ...syncConfig, apiUrl: e.target.value })}
                                        />
                                        <div className="space-y-1">
                                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                                                Cloud Sync Secret
                                            </label>
                                            <div className="flex items-center gap-2">
                                                <div className="flex-1">
                                                    <Input
                                                        type={showSyncSecret ? 'text' : 'password'}
                                                        value={syncConfig.syncSecret}
                                                        placeholder="Enter the same CLOUD_SYNC_SECRET used by your hosted API"
                                                        onChange={(e) => setSyncConfig({ ...syncConfig, syncSecret: e.target.value })}
                                                    />
                                                </div>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => setShowSyncSecret(!showSyncSecret)}
                                                    title={showSyncSecret ? 'Hide secret' : 'Show secret'}
                                                    className="h-10 px-3"
                                                >
                                                    {showSyncSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        if (!syncConfig.syncSecret) return;
                                                        navigator.clipboard.writeText(syncConfig.syncSecret).then(() => showToast('Cloud Sync Secret copied!', 'success'));
                                                    }}
                                                    title="Copy secret"
                                                    className="h-10 px-3"
                                                >
                                                    <Copy className="w-4 h-4" />
                                                </Button>
                                            </div>
                                        </div>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 -mt-1">
                                            This must exactly match the API server `CLOUD_SYNC_SECRET`. The API URL alone is not enough for sync.
                                        </p>
                                        <div>
                                            <label className="label">Background Sync Interval</label>
                                            <select
                                                className="input"
                                                value={syncConfig.intervalMinutes}
                                                onChange={(e) => setSyncConfig({ ...syncConfig, intervalMinutes: parseInt(e.target.value) })}
                                            >
                                                <option value="0">Real-time Only (On Sales)</option>
                                                <option value="5">Every 5 Minutes</option>
                                                <option value="15">Every 15 Minutes</option>
                                                <option value="60">Every 1 hour</option>
                                            </select>
                                        </div>
                                        <Button variant="primary" onClick={handleSaveSyncSettings} disabled={syncing} className="w-full">
                                            {syncing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                                            {syncing ? 'Connecting...' : 'Update Cloud Settings'}
                                        </Button>
                                        <Button
                                            variant="secondary"
                                            onClick={handleSyncNow}
                                            disabled={syncStatus !== 'idle'}
                                            className={`w-full ${syncStatus === 'success' ? 'bg-green-100 border-green-300 text-green-700' :
                                                    syncStatus === 'error' ? 'bg-red-100 border-red-300 text-red-700' : ''
                                                }`}
                                        >
                                            <RefreshCw className={`w-4 h-4 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
                                            {syncStatus === 'syncing' ? 'Syncing...' :
                                                syncStatus === 'success' ? 'Sync Complete!' :
                                                    syncStatus === 'error' ? 'Sync Failed - Retry' :
                                                        'Sync Now (Manual)'}
                                        </Button>

                                        {/* Bulk Sync Section */}
                                        <div className="pt-4 border-t border-blue-200 dark:border-blue-900/30">
                                            <div className="mb-3">
                                                <h4 className="font-semibold text-sm flex items-center gap-2">
                                                    <Upload className="w-4 h-4" />
                                                    Initial Bulk Sync
                                                </h4>
                                                <p className="text-xs text-gray-500 mt-1">
                                                    Upload ALL unsynced historical data to cloud. Run this once after configuring cloud settings.
                                                </p>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                <Button
                                                    variant="outline"
                                                    onClick={handleBulkSync}
                                                    disabled={bulkSyncing || !syncConfig.apiUrl || !syncConfig.syncSecret}
                                                    className="flex-1"
                                                >
                                                    {bulkSyncing ? (
                                                        <>
                                                            <RefreshCw className="w-4 h-4 animate-spin" />
                                                            Syncing... {bulkSyncProgress.percentage}%
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Upload className="w-4 h-4" />
                                                            Start Initial Sync
                                                        </>
                                                    )}
                                                </Button>
                                                {bulkSyncing && (
                                                    <Button
                                                        variant="outline"
                                                        onClick={handleCancelBulkSync}
                                                        disabled={bulkCancelling}
                                                        className="border-red-300 text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/30"
                                                    >
                                                        {bulkCancelling ? 'Stopping...' : 'Stop'}
                                                    </Button>
                                                )}
                                            </div>

                                            {(bulkSyncing || bulkSyncOutcome !== 'idle') && (
                                                <div className={`mt-3 space-y-2 rounded-xl border p-3 ${
                                                    bulkSyncOutcome === 'error'
                                                        ? 'border-red-200 bg-red-50/70 dark:border-red-900/50 dark:bg-red-950/20'
                                                        : bulkSyncOutcome === 'cancelled'
                                                            ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/20'
                                                            : bulkSyncOutcome === 'completed'
                                                                ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                                                                : 'border-blue-100 bg-white/70 dark:border-blue-900/40 dark:bg-gray-900/30'
                                                }`}>
                                                    {(bulkSyncing || bulkSyncProgress.total > 0) && (
                                                        <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2.5 overflow-hidden">
                                                            <div
                                                                className={`h-2.5 rounded-full transition-all duration-300 ${
                                                                    bulkSyncOutcome === 'error'
                                                                        ? 'bg-red-500'
                                                                        : bulkSyncOutcome === 'cancelled'
                                                                            ? 'bg-amber-500'
                                                                            : bulkSyncOutcome === 'completed'
                                                                                ? 'bg-emerald-500'
                                                                                : 'bg-blue-600'
                                                                }`}
                                                                style={{ width: `${bulkSyncProgress.percentage}%` }}
                                                            />
                                                        </div>
                                                    )}
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div className="space-y-0.5 min-w-0">
                                                            <p className={`text-xs font-medium ${
                                                                bulkSyncOutcome === 'error'
                                                                    ? 'text-red-700 dark:text-red-300'
                                                                    : bulkSyncOutcome === 'cancelled'
                                                                        ? 'text-amber-700 dark:text-amber-300'
                                                                        : bulkSyncOutcome === 'completed'
                                                                            ? 'text-emerald-700 dark:text-emerald-300'
                                                                            : 'text-gray-600 dark:text-gray-300'
                                                            }`}>
                                                                {bulkSyncProgress.message}
                                                            </p>
                                                            {bulkSyncProgress.total > 0 && (
                                                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                                                    {bulkSyncProgress.synced.toLocaleString()} / {bulkSyncProgress.total.toLocaleString()} records ({bulkSyncProgress.percentage}%)
                                                                </p>
                                                            )}
                                                        </div>
                                                        {!bulkSyncing && bulkSyncOutcome !== 'idle' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setBulkSyncOutcome('idle');
                                                                    setBulkSyncProgress({ total: 0, synced: 0, percentage: 0, message: '' });
                                                                }}
                                                                className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 px-1.5 py-0.5 rounded"
                                                                title="Dismiss status"
                                                            >
                                                                Dismiss
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            )}

                                            {!syncConfig.apiUrl || !syncConfig.syncSecret && (
                                                <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
                                                    ⚠️ Configure API URL and Secret first
                                                </p>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {/* Backup Section */}
                                <div className="space-y-6 p-6 bg-purple-50/30 dark:bg-purple-900/5 rounded-2xl border border-purple-100 dark:border-purple-900/30 shadow-2xs">
                                    <div className="flex items-center gap-3">
                                        <div className="p-2.5 bg-purple-600 rounded-xl shadow-md shadow-purple-200 dark:shadow-none">
                                            <Database className="w-6 h-6 text-white" />
                                        </div>
                                        <div>
                                            <h3 className="font-bold text-lg text-gray-900 dark:text-white">Auto Backup</h3>
                                            <p className="text-xs text-gray-500 italic">Local Safety Net</p>
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <div>
                                            <label className="label">Frequency</label>
                                            <select
                                                className="input"
                                                value={backupConfig.intervalMinutes}
                                                onChange={(e) => setBackupConfig({ ...backupConfig, intervalMinutes: parseInt(e.target.value) })}
                                            >
                                                <option value="0">Only on Application Close</option>
                                                <option value="60">Hourly</option>
                                                <option value="1440">Daily (24 Hours)</option>
                                            </select>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            <Button variant="secondary" onClick={handleSaveBackupConfig} className="w-full">
                                                Update
                                            </Button>
                                            <Button variant="outline" onClick={async () => {
                                                const res = await window.electronAPI.db.backup();
                                                if (res.success) {
                                                    showToast('Manual Backup Created!', 'success');
                                                } else if (res.error) {
                                                    showToast(res.error, 'error');
                                                }
                                            }} className="w-full">
                                                Run Now
                                            </Button>
                                        </div>
                                        <Button variant="outline" className="w-full text-red-500 border-red-200 hover:bg-red-50 transition-colors" onClick={() => setShowRestoreConfirm(true)}>
                                            <RefreshCw className="w-4 h-4" />
                                            Restore from Backup
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'print' && (
                        <div className="w-full space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
                            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                                {/* Left Column: Printers & Typography (6 cols) */}
                                <div className="lg:col-span-6 space-y-6">
                                    {/* Printers card */}
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-100 dark:border-dark-border p-6 shadow-xs space-y-4">
                                        <div className="flex items-center justify-between border-b border-gray-100 dark:border-dark-border pb-3">
                                            <div>
                                                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Windows Printers</h3>
                                                <p className="text-xs text-gray-500 dark:text-gray-400">Select connected printers for thermal receipts and barcode stickers.</p>
                                            </div>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => void refreshPrinters()}
                                                disabled={refreshingPrinters}
                                                className="flex items-center gap-1.5"
                                            >
                                                <RefreshCw className={`w-3.5 h-3.5 ${refreshingPrinters ? 'animate-spin' : ''}`} />
                                                <span>{refreshingPrinters ? 'Detecting...' : 'Refresh'}</span>
                                            </Button>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div>
                                                <label className="label" htmlFor="receipt-printer">Receipt Printer</label>
                                                <select
                                                    id="receipt-printer"
                                                    className="input"
                                                    value={printerSettings.receiptPrinter}
                                                    onChange={e => setPrinterSettings({ ...printerSettings, receiptPrinter: e.target.value })}
                                                >
                                                    <option value="">Select a Windows printer</option>
                                                    {printerSettings.receiptPrinter && !detectedPrinters.some(p => p.name === printerSettings.receiptPrinter) && (
                                                        <option value={printerSettings.receiptPrinter}>{printerSettings.receiptPrinter} (not detected)</option>
                                                    )}
                                                    {detectedPrinters.map(p => (
                                                        <option key={p.name} value={p.name}>{p.name}{p.isDefault ? ' (Windows default)' : ''}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="label" htmlFor="label-printer">Label Printer</label>
                                                <select
                                                    id="label-printer"
                                                    className="input"
                                                    value={printerSettings.labelPrinter}
                                                    onChange={e => setPrinterSettings({ ...printerSettings, labelPrinter: e.target.value })}
                                                >
                                                    <option value="">Select a Windows printer</option>
                                                    {printerSettings.labelPrinter && !detectedPrinters.some(p => p.name === printerSettings.labelPrinter) && (
                                                        <option value={printerSettings.labelPrinter}>{printerSettings.labelPrinter} (not detected)</option>
                                                    )}
                                                    {detectedPrinters.map(p => (
                                                        <option key={p.name} value={p.name}>{p.name}{p.isDefault ? ' (Windows default)' : ''}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Paper & Font card */}
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-100 dark:border-dark-border p-6 shadow-xs space-y-4">
                                        <div className="border-b border-gray-100 dark:border-dark-border pb-3">
                                            <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Paper &amp; Typography</h3>
                                            <p className="text-xs text-gray-500 dark:text-gray-400">Configure roll width and receipt text font family.</p>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div>
                                                <label className="label">Paper Size</label>
                                                <select
                                                    className="input"
                                                    value={printerSettings.pageSize}
                                                    onChange={(e) => setPrinterSettings({ ...printerSettings, pageSize: e.target.value, contentWidth: e.target.value === '80mm' ? 72 : 48 })}
                                                >
                                                    <option value="80mm">Thermal 80mm (3 Inch)</option>
                                                    <option value="58mm">Thermal 58mm (2 Inch)</option>
                                                </select>
                                            </div>
                                            <div>
                                                <label className="label">Receipt Font</label>
                                                <select
                                                    className="input"
                                                    value={printerSettings.fontFamily}
                                                    onChange={(e) => setPrinterSettings({ ...printerSettings, fontFamily: e.target.value })}
                                                >
                                                    <option value="sans-serif">Modern Sans-Serif</option>
                                                    <option value="monospace">Classic Mono (Speedy)</option>
                                                </select>
                                            </div>
                                        </div>

                                        <div className="pt-2">
                                            <Button variant="primary" size="sm" onClick={handleSavePrinterSettings} className="px-5">
                                                <Save className="w-4 h-4" />
                                                Save Print Configuration
                                            </Button>
                                        </div>
                                    </div>
                                </div>

                                {/* Right Column: Receipt Content & Hardware Test Actions (6 cols) */}
                                <div className="lg:col-span-6 space-y-6">
                                    {/* Receipt Content Fields */}
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-100 dark:border-dark-border p-6 shadow-xs space-y-4">
                                        <div className="border-b border-gray-100 dark:border-dark-border pb-3">
                                            <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Receipt Content Switches</h3>
                                            <p className="text-xs text-gray-500 dark:text-gray-400">Choose optional columns and summary lines on customer receipts.</p>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-gray-50 dark:bg-gray-800/40 rounded-xl border border-gray-100 dark:border-gray-800">
                                            <label className="flex items-center gap-2.5 cursor-pointer select-none">
                                                <input type="checkbox" className="w-4 h-4 rounded text-blue-600" checked={printerSettings.showPaidLine} onChange={(e) => setPrinterSettings({ ...printerSettings, showPaidLine: e.target.checked })} />
                                                <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">Show Paid Line</span>
                                            </label>
                                            <label className="flex items-center gap-2.5 cursor-pointer select-none">
                                                <input type="checkbox" className="w-4 h-4 rounded text-blue-600" checked={printerSettings.showChangeLine} onChange={(e) => setPrinterSettings({ ...printerSettings, showChangeLine: e.target.checked })} />
                                                <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">Show Change Line</span>
                                            </label>
                                            <label className="flex items-start gap-2.5 cursor-pointer select-none">
                                                <input type="checkbox" className="mt-0.5 w-4 h-4 rounded text-blue-600" checked={printerSettings.showRate} onChange={(e) => setPrinterSettings({ ...printerSettings, showRate: e.target.checked })} />
                                                <div>
                                                    <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">Rate Column</span>
                                                    <p className="text-[11px] text-gray-500">Item | Rate | Qty | Amt</p>
                                                </div>
                                            </label>
                                            <label className="flex items-start gap-2.5 cursor-pointer select-none">
                                                <input type="checkbox" className="mt-0.5 w-4 h-4 rounded text-blue-600" checked={printerSettings.showRateSubline} onChange={(e) => setPrinterSettings({ ...printerSettings, showRateSubline: e.target.checked })} />
                                                <div>
                                                    <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">Rate Subline (Qty &gt; 1)</span>
                                                    <p className="text-[11px] text-gray-500">&quot;2 @ ₹700.00&quot; under item</p>
                                                </div>
                                            </label>
                                        </div>
                                    </div>

                                    {/* Hardware Testing & Diagnostic Actions */}
                                    <div className="bg-white dark:bg-dark-card rounded-2xl border border-gray-100 dark:border-dark-border p-6 shadow-xs space-y-4">
                                        <div className="border-b border-gray-100 dark:border-dark-border pb-3">
                                            <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">Printer Diagnostics &amp; Tests</h3>
                                            <p className="text-xs text-gray-500 dark:text-gray-400">Verify USB/Network printer connectivity and test print outputs.</p>
                                        </div>

                                        <div className="flex gap-2.5 flex-wrap">
                                            <Button variant="secondary" size="sm" onClick={handlePrintTestReceipt} disabled={testingReceipt} className="px-3">
                                                <Printer className="w-4 h-4" />
                                                {testingReceipt ? 'Testing...' : 'Test Receipt'}
                                            </Button>
                                            <Button variant="secondary" size="sm" onClick={handlePrintTestLabel} className="px-3">
                                                <Tag className="w-4 h-4" />
                                                Test Label
                                            </Button>
                                            <Button variant="outline" size="sm" onClick={handleTestReceiptConnection} className="px-3">
                                                <Wifi className="w-4 h-4" />
                                                Receipt Status
                                            </Button>
                                            <Button variant="outline" size="sm" onClick={handleTestLabelConnection} className="px-3">
                                                <Wifi className="w-4 h-4" />
                                                Label Status
                                            </Button>
                                        </div>
                                        {receiptTestStatus && <p role="status" className="p-2.5 rounded-lg border text-xs bg-gray-50 dark:bg-gray-800/40">{receiptTestStatus}</p>}
                                    </div>
                                </div>
                            </div>

                            {/* Full-Width Designers */}
                            <div className="grid grid-cols-1 gap-8 pt-8 border-t border-gray-200 dark:border-dark-border">
                                <div className="space-y-4">
                                    <h4 className="font-bold flex items-center gap-2">
                                        <FileSpreadsheet className="w-4 h-4 text-green-500" />
                                        Invoice Template
                                    </h4>
                                    <ReceiptDesigner printerSettings={printerSettings} />
                                </div>
                                <div className="space-y-4">
                                    <h4 className="font-bold flex items-center gap-2">
                                        <Package className="w-4 h-4 text-orange-500" />
                                        Sticker/Barcode Template
                                    </h4>
                                    <LabelDesigner />
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'data' && (
                        <div className="w-full space-y-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">
                                <div className="p-5 bg-white dark:bg-dark-card border border-gray-100 dark:border-dark-border rounded-2xl hover:shadow-md transition-shadow flex flex-col items-center text-center gap-3.5 shadow-2xs">
                                    <div className="p-3 bg-green-100 dark:bg-green-900/30 text-green-600 rounded-2xl">
                                        <FileSpreadsheet className="w-6 h-6" />
                                    </div>
                                    <div>
                                        <h4 className="font-bold text-sm text-gray-900 dark:text-white">Excel Template</h4>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Download ready-to-fill product spreadsheet.</p>
                                    </div>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full mt-auto"
                                        onClick={async () => {
                                            try {
                                                const res = await window.electronAPI.data.downloadProductTemplate();
                                                if (!res?.success) {
                                                    showToast(res?.error || 'Failed to download template.', 'error');
                                                } else if (res?.path) {
                                                    showToast(`Template saved: ${res.path}`, 'success');
                                                }
                                            } catch (e: any) {
                                                showToast(e?.message || 'Failed to download template.', 'error');
                                            }
                                        }}
                                    >
                                        Download
                                    </Button>
                                </div>

                                <div className="p-5 bg-white dark:bg-dark-card border border-gray-100 dark:border-dark-border rounded-2xl hover:shadow-md transition-shadow flex flex-col items-center text-center gap-3.5 shadow-2xs">
                                    <div className="p-3 bg-blue-100 dark:bg-blue-900/30 text-blue-600 rounded-2xl">
                                        <Upload className="w-6 h-6" />
                                    </div>
                                    <div>
                                        <h4 className="font-bold text-sm text-gray-900 dark:text-white">Bulk Import</h4>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Upload filled template to bulk add products.</p>
                                    </div>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full mt-auto"
                                        onClick={async () => {
                                            try {
                                                const res = await window.electronAPI.data.importAll();
                                                if (res?.success === false) {
                                                    showToast(res?.error || 'Import failed.', 'error');
                                                }
                                            } catch (e: any) {
                                                showToast(e?.message || 'Import failed.', 'error');
                                            }
                                        }}
                                    >
                                        Import Data
                                    </Button>
                                </div>

                                <div className="p-5 bg-white dark:bg-dark-card border border-gray-100 dark:border-dark-border rounded-2xl hover:shadow-md transition-shadow flex flex-col items-center text-center gap-3.5 shadow-2xs">
                                    <div className="p-3 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 rounded-2xl">
                                        <Upload className="w-6 h-6" />
                                    </div>
                                    <div>
                                        <h4 className="font-bold text-sm text-gray-900 dark:text-white">Excel Backup Restore</h4>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Restore sales &amp; items from GST export. Skips existing bills.</p>
                                    </div>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full mt-auto"
                                        onClick={async () => {
                                            try {
                                                const res = await window.electronAPI.data.restoreFromExcelBackup();
                                                if (res?.success === false) {
                                                    showToast(res?.error || 'Restore failed.', 'error');
                                                }
                                            } catch (e: any) {
                                                showToast(e?.message || 'Restore failed.', 'error');
                                            }
                                        }}
                                    >
                                        Restore Sales
                                    </Button>
                                </div>

                                <div className="p-5 bg-white dark:bg-dark-card border border-gray-100 dark:border-dark-border rounded-2xl hover:shadow-md transition-shadow flex flex-col items-center text-center gap-3.5 shadow-2xs">
                                    <div className="p-3 bg-purple-100 dark:bg-purple-900/30 text-purple-600 rounded-2xl">
                                        <Download className="w-6 h-6" />
                                    </div>
                                    <div>
                                        <h4 className="font-bold text-sm text-gray-900 dark:text-white">Full Export</h4>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Export Sales, Products, &amp; Customers to Excel.</p>
                                    </div>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full mt-auto"
                                        onClick={async () => {
                                            try {
                                                const res = await window.electronAPI.data.exportAll();
                                                if (!res?.success) {
                                                    showToast(res?.error || 'Export failed.', 'error');
                                                } else if (res?.path) {
                                                    showToast(`Export saved: ${res.path}`, 'success');
                                                }
                                            } catch (e: any) {
                                                showToast(e?.message || 'Export failed.', 'error');
                                            }
                                        }}
                                    >
                                        Export All
                                    </Button>
                                </div>

                                <div className="p-5 bg-orange-50/40 dark:bg-orange-900/10 border border-orange-200/60 dark:border-orange-900/30 rounded-2xl hover:shadow-md transition-shadow flex flex-col items-center text-center gap-3.5 shadow-2xs">
                                    <div className="p-3 bg-orange-100 dark:bg-orange-900/30 text-orange-600 rounded-2xl">
                                        <Database className="w-6 h-6" />
                                    </div>
                                    <div>
                                        <h4 className="font-bold text-sm text-gray-900 dark:text-white">Bulk 5% GST</h4>
                                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Update all existing products to 5% tax rate.</p>
                                    </div>
                                    <Button
                                        variant="danger"
                                        size="sm"
                                        className="w-full mt-auto"
                                        onClick={() => setShowTaxUpdateConfirm(true)}
                                    >
                                        Apply 5% Tax
                                    </Button>
                                </div>
                            </div>

                            <div className="p-4 bg-gray-50 dark:bg-gray-800/40 rounded-xl border border-gray-100 dark:border-gray-700/60 text-xs text-gray-600 dark:text-gray-300">
                                <p className="font-bold mb-1.5 text-gray-900 dark:text-white">Import/Export Tips:</p>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>Ensure barcode is unique for every product during import.</li>
                                    <li>The product importer supports both <code className="font-mono">.xlsx</code> and <code className="font-mono">.xls</code> workbook formats.</li>
                                    <li>Exported files can be saved as off-site backups or opened in Excel for custom tax accountant audits.</li>
                                </ul>
                            </div>
                        </div>
                    )}

                    {activeTab === 'messaging' && <MessagingSettings />}

                    {activeTab === 'version' && <VersionInfo />}
                </div>
            </div>

            {/* Bulk Sync Confirmation */}
            <ConfirmDialog
                isOpen={showBulkSyncConfirm}
                title="Bulk Cloud Sync"
                message="This will upload ALL unsynced data to the cloud. This may take several minutes. Do you want to continue?"
                confirmText="Start Bulk Sync"
                confirmVariant="primary"
                onClose={() => setShowBulkSyncConfirm(false)}
                onConfirm={executeBulkSync}
            />

            {/* Restore from Backup Confirmation */}
            <ConfirmDialog
                isOpen={showRestoreConfirm}
                title="Restore from Backup"
                message="CRITICAL: This will overwrite ALL your current shop data with the selected backup file. This cannot be undone. Are you sure you want to continue?"
                confirmText="Overwrite & Restore"
                confirmVariant="danger"
                onClose={() => setShowRestoreConfirm(false)}
                onConfirm={async () => {
                    setShowRestoreConfirm(false);
                    try {
                        const res = await window.electronAPI.db.restore();
                        if (res?.success === false && res?.error) {
                            showToast(res.error, 'error');
                        } else if (res?.success) {
                            showToast('Database restored successfully! Reloading...', 'success');
                            setTimeout(() => window.location.reload(), 1500);
                        }
                    } catch (e: any) {
                        showToast(e?.message || 'Restore failed', 'error');
                    }
                }}
            />

            {/* Bulk Apply 5% GST Confirmation */}
            <ConfirmDialog
                isOpen={showTaxUpdateConfirm}
                title="Apply 5% Tax to All Products"
                message="Are you sure you want to set 5% tax to ALL products in your inventory? This cannot be undone."
                confirmText="Apply 5% Tax"
                confirmVariant="warning"
                onClose={() => setShowTaxUpdateConfirm(false)}
                onConfirm={async () => {
                    setShowTaxUpdateConfirm(false);
                    try {
                        const res = await db.products.updateMany({
                            data: { taxRate: 5.0 }
                        });
                        showToast(`Successfully updated ${res.count} products to 5% GST!`, 'success');
                    } catch (e: any) {
                        showToast('Error performing bulk update', 'error');
                    }
                }}
            />
        </div>
    );
};
