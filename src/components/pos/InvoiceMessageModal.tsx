import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { showToast } from '../ui/Toast';
import { messagingService } from '../../services/messaging.service';
import { formatIndianCurrency } from '../../lib/format';
import type { InvoiceMessagePayload, MessageResult, MessagingConfig } from '../../types/messaging';
import { db } from '../../lib/db';
import { useAuthStore } from '../../store/authStore';
import {
    MessageSquare,
    Smartphone,
    Send,
    CheckCircle,
    AlertCircle,
    Copy,
    Tag,
    Gift,
    ExternalLink,
    RefreshCw,
    User,
    Phone,
    Pencil,
    Search,
    Check,
    X,
    UserCheck,
} from 'lucide-react';

interface InvoiceMessageModalProps {
    isOpen: boolean;
    onClose: () => void;
    sale: any;
    shopSettings?: {
        shopName?: string;
        address?: string;
        phone?: string;
        gstin?: string;
        reviewUrl?: string;
        website?: string;
    };
    appliedCredits?: Array<{ code: string; amount: number }>;
    activeStoreCreditBalance?: number;
    activeStoreCreditCodes?: string[];
    customerHasWhatsApp?: boolean;
    onStatusChange?: (result: MessageResult) => void;
    onCustomerUpdated?: (updatedSale: any) => void;
    draftCustomerName?: string;
    draftCustomerPhone?: string;
}

export const InvoiceMessageModal: React.FC<InvoiceMessageModalProps> = ({
    isOpen,
    onClose,
    sale,
    shopSettings,
    appliedCredits = [],
    activeStoreCreditBalance = 0,
    activeStoreCreditCodes = [],
    customerHasWhatsApp: initialHasWhatsApp = true,
    onStatusChange,
    onCustomerUpdated,
    draftCustomerName,
    draftCustomerPhone,
}) => {
    const { user } = useAuthStore();
    const [selectedTab, setSelectedTab] = useState<'whatsapp' | 'sms'>('whatsapp');
    const [hasWhatsApp, setHasWhatsApp] = useState<boolean>(initialHasWhatsApp);
    const [sending, setSending] = useState(false);
    const [lastResult, setLastResult] = useState<MessageResult | null>(null);
    const [messagingConfig, setMessagingConfig] = useState<MessagingConfig | null>(null);
    const [fallbackReviewUrl, setFallbackReviewUrl] = useState<string>('');

    // Customer recipient state
    const [customerName, setCustomerName] = useState<string>('');
    const [customerPhone, setCustomerPhone] = useState<string>('');
    const [isEditingCustomer, setIsEditingCustomer] = useState<boolean>(false);
    const [updateSaleRecord, setUpdateSaleRecord] = useState<boolean>(true);
    const [isSavingCustomer, setIsSavingCustomer] = useState<boolean>(false);

    // Customer directory search & autocomplete
    const [customerDirectory, setCustomerDirectory] = useState<Array<{ id: string; name: string; phone?: string | null }>>([]);
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [showSuggestions, setShowSuggestions] = useState<boolean>(false);
    const searchDropdownRef = useRef<HTMLDivElement>(null);

    // Dynamic store credit state when phone is entered/changed
    const [dynamicStoreCreditBalance, setDynamicStoreCreditBalance] = useState<number>(0);
    const [dynamicStoreCreditCodes, setDynamicStoreCreditCodes] = useState<string[]>([]);

    // Sync initial state when modal opens
    useEffect(() => {
        if (isOpen && sale) {
            const initialPhone = (draftCustomerPhone || sale.customerPhone || '').trim();
            const initialName = (draftCustomerName || sale.customerName || '').trim();
            setCustomerPhone(initialPhone);
            setCustomerName(initialName);
            // If sale has no phone, open in editing mode immediately so cashier can enter it
            setIsEditingCustomer(!initialPhone);
            setUpdateSaleRecord(true);
            setHasWhatsApp(initialHasWhatsApp !== false);
            setSelectedTab(initialHasWhatsApp === false ? 'sms' : 'whatsapp');
            setLastResult(null);
            setSearchQuery('');
            setShowSuggestions(false);
            setDynamicStoreCreditBalance(0);
            setDynamicStoreCreditCodes([]);

            void messagingService.getConfig().then(cfg => setMessagingConfig(cfg));

            // Preload customer directory for autocomplete
            try {
                void db.customers.findMany({
                    orderBy: { createdAt: 'desc' },
                    take: 100,
                }).then((res: any) => {
                    if (Array.isArray(res)) setCustomerDirectory(res);
                }).catch(() => {});
            } catch {}

            if (!shopSettings?.reviewUrl && window.electronAPI?.settings?.get) {
                void window.electronAPI.settings.get({ key: 'SHOP_SETTINGS' }).then((res) => {
                    if (res?.success && res.data) {
                        try {
                            const parsed = JSON.parse(res.data as string);
                            if (typeof parsed?.reviewUrl === 'string') {
                                setFallbackReviewUrl(parsed.reviewUrl.trim());
                            }
                        } catch { }
                    }
                });
            }
        }
    }, [isOpen, sale, initialHasWhatsApp, shopSettings?.reviewUrl, draftCustomerName, draftCustomerPhone]);

    // Query active store credits dynamically whenever a valid 10-digit phone is present
    useEffect(() => {
        const cleanPhone = (customerPhone || '').replace(/\D/g, '').slice(-10);
        if (cleanPhone.length === 10 && window.electronAPI?.creditNotes?.getActiveForCustomer) {
            let isCurrent = true;
            window.electronAPI.creditNotes.getActiveForCustomer(cleanPhone).then((res: any) => {
                if (isCurrent && res?.success && res?.data) {
                    setDynamicStoreCreditBalance(res.data.totalAvailable || 0);
                    setDynamicStoreCreditCodes((res.data.creditNotes || []).map((c: any) => c.code).filter(Boolean));
                }
            }).catch(() => {});
            return () => { isCurrent = false; };
        } else {
            setDynamicStoreCreditBalance(0);
            setDynamicStoreCreditCodes([]);
        }
    }, [customerPhone]);

    // Handle clicking outside suggestions dropdown
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (searchDropdownRef.current && !searchDropdownRef.current.contains(e.target as Node)) {
                setShowSuggestions(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Filtered customer suggestions
    const filteredSuggestions = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return [];
        const digits = q.replace(/\D/g, '');
        return customerDirectory.filter(c => {
            const matchName = (c.name || '').toLowerCase().includes(q);
            const matchPhone = digits && (c.phone || '').replace(/\D/g, '').includes(digits);
            return matchName || matchPhone;
        }).slice(0, 5);
    }, [customerDirectory, searchQuery]);

    // Effective active store credit calculation
    const effectiveActiveCredit = dynamicStoreCreditBalance > 0 ? dynamicStoreCreditBalance : activeStoreCreditBalance;
    const effectiveCreditCodes = dynamicStoreCreditCodes.length > 0 ? dynamicStoreCreditCodes : activeStoreCreditCodes;

    // Build the payload
    const payload: InvoiceMessagePayload = useMemo(() => {
        if (!sale) {
            return {
                billNo: '',
                customerPhone: '',
                items: [],
                subtotal: 0,
                grandTotal: 0,
                paymentMethod: 'CASH',
            };
        }

        const items = (sale.items || []).map((item: any) => ({
            name: item.name || item.productName || 'Item',
            variantInfo: item.variantInfo,
            hsn: item.hsn || item.hsnCode,
            taxRate: item.taxRate,
            taxAmount: item.taxAmount,
            mrp: item.mrp,
            discount: item.discount,
            quantity: item.quantity || 1,
            sellingPrice: item.rate || item.sellingPrice || 0,
            total: item.total || ((item.rate || item.sellingPrice || 0) * (item.quantity || 1)),
        }));

        const cleanPhone = (customerPhone || '').trim();
        const cleanName = (customerName || '').trim();

        return {
            saleId: sale.id,
            billNo: sale.billNo,
            date: sale.actualSaleDate || sale.createdAt || new Date(),
            customerName: cleanName || (cleanPhone ? `Customer ${cleanPhone}` : 'Walk-in Customer'),
            customerPhone: cleanPhone,
            customerGstin: sale.customer?.gstin || undefined,
            items,
            subtotal: sale.subtotal || 0,
            discount: sale.discount || 0,
            taxAmount: sale.taxAmount,
            cgst: sale.cgst,
            sgst: sale.sgst,
            taxableAmount:
                typeof sale.grandTotal === 'number' && typeof sale.taxAmount === 'number'
                    ? Number((sale.grandTotal - sale.taxAmount).toFixed(2))
                    : undefined,
            grandTotal: sale.grandTotal || 0,
            paymentMethod: sale.paymentMethod || 'CASH',
            paidAmount: sale.paidAmount,
            changeAmount: sale.changeAmount,
            remarks: sale.remarks,
            appliedStoreCredit: appliedCredits.length > 0 ? appliedCredits : undefined,
            activeStoreCreditBalance: effectiveActiveCredit > 0 ? effectiveActiveCredit : undefined,
            activeStoreCreditCodes: effectiveCreditCodes.length > 0 ? effectiveCreditCodes : undefined,
            shopName: shopSettings?.shopName,
            shopAddress: shopSettings?.address,
            shopPhone: shopSettings?.phone,
            gstin: shopSettings?.gstin,
            website: shopSettings?.website,
            reviewUrl: messagingConfig?.includeReviewLink !== false
                ? ((shopSettings?.reviewUrl || fallbackReviewUrl || '').trim() || undefined)
                : undefined,
            customerHasWhatsApp: hasWhatsApp,
        };
    }, [
        sale,
        customerName,
        customerPhone,
        shopSettings,
        appliedCredits,
        effectiveActiveCredit,
        effectiveCreditCodes,
        hasWhatsApp,
        messagingConfig?.includeReviewLink,
        fallbackReviewUrl
    ]);

    const { whatsappText, smsText } = useMemo(() => {
        return messagingService.previewInvoice(payload);
    }, [payload]);

    const handleToggleWhatsApp = async (val: boolean) => {
        setHasWhatsApp(val);
        if (!val) {
            setSelectedTab('sms');
        }
        if (payload.customerPhone) {
            await messagingService.updateCustomerWhatsAppStatus(payload.customerPhone, val);
        }
    };

    // Save customer details to the sale record via IPC
    const saveCustomerToSale = async (): Promise<boolean> => {
        if (!sale?.id) return false;
        const cleanPhone = (customerPhone || '').trim();
        const digits = cleanPhone.replace(/\D/g, '');
        if (cleanPhone && digits.length < 10) {
            showToast('Customer phone number must be at least 10 digits', 'error');
            return false;
        }

        setIsSavingCustomer(true);
        try {
            if (window.electronAPI?.sales?.updateCustomer) {
                const res = await window.electronAPI.sales.updateCustomer({
                    saleId: sale.id,
                    customerName: customerName.trim(),
                    customerPhone: digits.length >= 10 ? cleanPhone : undefined,
                    userId: user?.id || ''
                });

                if (res.success && res.data) {
                    showToast(`Customer details attached to Bill #${sale.billNo}`, 'success');
                    if (onCustomerUpdated) {
                        onCustomerUpdated(res.data);
                    }
                    setIsEditingCustomer(false);
                    return true;
                } else {
                    showToast(res.error || 'Failed to update customer details on bill', 'error');
                    return false;
                }
            }
            return false;
        } catch (err: any) {
            showToast(err.message || 'Error updating customer details', 'error');
            return false;
        } finally {
            setIsSavingCustomer(false);
        }
    };

    const handleSendMessage = async (forceChannel?: 'WHATSAPP' | 'SMS') => {
        const cleanPhone = (payload.customerPhone || '').replace(/\D/g, '');
        if (!cleanPhone || cleanPhone.length < 10) {
            showToast('Customer phone number must be at least 10 digits', 'error');
            return;
        }

        // If customer details were edited or entered, and updateSaleRecord is enabled, update the bill
        const phoneChanged = (customerPhone || '').trim() !== (sale.customerPhone || '').trim();
        const nameChanged = (customerName || '').trim() !== (sale.customerName || '').trim();

        if (updateSaleRecord && (phoneChanged || nameChanged)) {
            await saveCustomerToSale();
        }

        setSending(true);
        try {
            const sendPayload: InvoiceMessagePayload = {
                ...payload,
                forceChannel,
                customerHasWhatsApp: hasWhatsApp,
            };

            const result = await messagingService.sendInvoice(sendPayload);
            setLastResult(result);
            if (onStatusChange) onStatusChange(result);

            if (result.success) {
                if (result.fallback) {
                    showToast(`No WhatsApp account found. Invoice delivered via SMS to ${payload.customerPhone}`, 'warning');
                } else {
                    showToast(`Invoice messaged via ${result.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}!`, 'success');
                }
            } else {
                showToast(result.error || 'Failed to dispatch invoice message.', 'error');
            }
        } catch (err: any) {
            showToast(err.message || 'Error sending message', 'error');
        } finally {
            setSending(false);
        }
    };

    const handleSelectSuggestion = (c: { id: string; name: string; phone?: string | null }) => {
        setCustomerName(c.name || '');
        setCustomerPhone(c.phone || '');
        setShowSuggestions(false);
        setSearchQuery('');
        showToast(`Selected customer "${c.name}"`, 'info');
    };

    const handleCopy = () => {
        const textToCopy = selectedTab === 'whatsapp' ? whatsappText : smsText;
        navigator.clipboard.writeText(textToCopy);
        showToast('Message text copied to clipboard', 'success');
    };

    if (!isOpen || !sale) return null;

    const phoneDigits = (customerPhone || '').replace(/\D/g, '');
    const isPhoneValid = phoneDigits.length >= 10;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Message Invoice #${sale.billNo}`}
            size="lg"
        >
            <div className="space-y-4 py-1 text-sm">
                {/* Customer Information & WhatsApp Availability Banner */}
                <div className="bg-gray-50 dark:bg-gray-800/60 p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                                <Phone className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                                    <span>{customerName || sale.customerName || 'Walk-in Customer'}</span>
                                    <span className={`${customerPhone ? 'text-gray-500 font-medium' : 'text-amber-600 dark:text-amber-400 font-bold'}`}>
                                        ({customerPhone ? customerPhone : 'No Phone Number Added'})
                                    </span>
                                    {!isEditingCustomer && (
                                        <button
                                            type="button"
                                            onClick={() => setIsEditingCustomer(true)}
                                            className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 font-normal ml-1"
                                            title="Edit customer or phone"
                                        >
                                            <Pencil className="w-3 h-3" />
                                            <span>{customerPhone ? 'Edit' : 'Add Phone'}</span>
                                        </button>
                                    )}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                    Total Bill: <span className="font-bold text-gray-900 dark:text-white">{formatIndianCurrency(Number(sale.grandTotal))}</span> ({sale.paymentMethod || 'CASH'})
                                </div>
                            </div>
                        </div>

                        {/* WhatsApp Account Toggle */}
                        <div className="flex items-center gap-2 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 shadow-2xs">
                            <span className="text-xs font-medium text-gray-600 dark:text-gray-300">Has WhatsApp?</span>
                            <div className="flex rounded-md p-0.5 bg-gray-100 dark:bg-gray-700">
                                <button
                                    type="button"
                                    onClick={() => handleToggleWhatsApp(true)}
                                    className={`px-2.5 py-1 text-xs font-semibold rounded ${
                                        hasWhatsApp
                                            ? 'bg-emerald-600 text-white shadow-xs'
                                            : 'text-gray-600 dark:text-gray-300 hover:text-black'
                                    }`}
                                >
                                    Yes
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleToggleWhatsApp(false)}
                                    className={`px-2.5 py-1 text-xs font-semibold rounded ${
                                        !hasWhatsApp
                                            ? 'bg-blue-600 text-white shadow-xs'
                                            : 'text-gray-600 dark:text-gray-300 hover:text-black'
                                    }`}
                                >
                                    No (SMS)
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Interactive Customer Details & Autocomplete Form */}
                    {isEditingCustomer && (
                        <div className="pt-3 border-t border-gray-200 dark:border-gray-700 space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                                    <UserCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                                    Assign / Update Customer for Bill #{sale.billNo}
                                </span>
                                {Boolean((sale.customerPhone || '').trim()) && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCustomerPhone(sale.customerPhone || '');
                                            setCustomerName(sale.customerName || '');
                                            setIsEditingCustomer(false);
                                        }}
                                        className="text-xs text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 flex items-center gap-1"
                                    >
                                        <X className="w-3 h-3" />
                                        <span>Cancel</span>
                                    </button>
                                )}
                            </div>

                            {/* Autocomplete / Search Existing Customer */}
                            <div className="relative" ref={searchDropdownRef}>
                                <div className="relative">
                                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5" />
                                    <input
                                        type="text"
                                        placeholder="Search customer directory by name or phone..."
                                        value={searchQuery}
                                        onChange={(e) => {
                                            setSearchQuery(e.target.value);
                                            setShowSuggestions(true);
                                        }}
                                        onFocus={() => setShowSuggestions(true)}
                                        className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                    />
                                </div>

                                {showSuggestions && filteredSuggestions.length > 0 && (
                                    <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg overflow-hidden">
                                        <div className="p-1">
                                            {filteredSuggestions.map((c) => (
                                                <button
                                                    key={c.id}
                                                    type="button"
                                                    onClick={() => handleSelectSuggestion(c)}
                                                    className="w-full text-left px-3 py-1.5 rounded hover:bg-indigo-50 dark:hover:bg-indigo-950/40 flex items-center justify-between text-xs transition-colors"
                                                >
                                                    <span className="font-semibold text-gray-900 dark:text-gray-100">{c.name}</span>
                                                    <span className="text-gray-500 font-mono text-[11px]">{c.phone || 'No phone'}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Direct Name and Phone Inputs */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                    <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">
                                        Customer Name
                                    </label>
                                    <div className="relative">
                                        <User className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5" />
                                        <input
                                            type="text"
                                            placeholder="Customer Name (e.g. John Doe)"
                                            value={customerName}
                                            onChange={(e) => setCustomerName(e.target.value)}
                                            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <div className="flex justify-between items-center mb-1">
                                        <label className="text-[11px] font-medium text-gray-600 dark:text-gray-400">
                                            Mobile Number (10 digits)
                                        </label>
                                        <span className={`text-[10px] font-mono ${isPhoneValid ? 'text-emerald-600 font-bold' : 'text-gray-400'}`}>
                                            {phoneDigits.length}/10 digits
                                        </span>
                                    </div>
                                    <div className="relative">
                                        <Phone className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5" />
                                        <input
                                            type="tel"
                                            placeholder="10-digit Mobile Number"
                                            value={customerPhone}
                                            onChange={(e) => {
                                                const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                                                setCustomerPhone(val);
                                            }}
                                            className={`w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border ${
                                                customerPhone && !isPhoneValid
                                                    ? 'border-amber-400 focus:ring-amber-500'
                                                    : 'border-gray-300 dark:border-gray-600 focus:ring-indigo-500'
                                            } bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 font-mono font-medium focus:outline-none focus:ring-2`}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Checkbox to update sale record */}
                            <div className="flex items-center justify-between pt-1">
                                <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-gray-700 dark:text-gray-300">
                                    <input
                                        type="checkbox"
                                        checked={updateSaleRecord}
                                        onChange={(e) => setUpdateSaleRecord(e.target.checked)}
                                        className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                                    />
                                    <span>Update customer details on Bill #{sale.billNo}</span>
                                </label>

                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={isSavingCustomer || (!isPhoneValid && !customerName.trim())}
                                    onClick={saveCustomerToSale}
                                    className="text-xs h-7 px-2.5"
                                >
                                    <Check className="w-3 h-3 text-emerald-600 mr-1" />
                                    {isSavingCustomer ? 'Saving...' : 'Save to Bill'}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>

                {/* Notice if customer has NO phone number */}
                {!isPhoneValid && (
                    <div className="flex items-center gap-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 p-3 rounded-lg text-xs">
                        <AlertCircle className="w-4 h-4 flex-shrink-0" />
                        <div>
                            <strong>Phone Number Required:</strong> Please enter a 10-digit mobile number above to enable WhatsApp and SMS invoice dispatch.
                        </div>
                    </div>
                )}

                {/* Notice if customer has NO WhatsApp account */}
                {isPhoneValid && !hasWhatsApp && (
                    <div className="flex items-center gap-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 p-3 rounded-lg text-xs">
                        <AlertCircle className="w-4 h-4 flex-shrink-0" />
                        <div>
                            <strong>No WhatsApp Account:</strong> Invoice will be delivered via <strong>SMS</strong> directly to {payload.customerPhone}.
                        </div>
                    </div>
                )}

                {/* Store Credit Highlight Banner */}
                {((appliedCredits && appliedCredits.length > 0) || (effectiveActiveCredit > 0)) && (
                    <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/80 p-3.5 rounded-xl space-y-1.5 text-xs text-indigo-900 dark:text-indigo-200">
                        <div className="flex items-center gap-2 font-bold text-indigo-800 dark:text-indigo-300">
                            <Gift className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                            <span>Store Credit Information Attached to Invoice</span>
                        </div>
                        <div className="flex flex-wrap gap-4 pl-6 text-gray-700 dark:text-gray-300">
                            {appliedCredits && appliedCredits.length > 0 && (
                                <div>
                                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">Redeemed:</span>{' '}
                                    {formatIndianCurrency(appliedCredits.reduce((s, c) => s + c.amount, 0))} ({appliedCredits.map(c => c.code).join(', ')})
                                </div>
                            )}
                            {effectiveActiveCredit > 0 && (
                                <div>
                                    <span className="font-semibold text-indigo-600 dark:text-indigo-400">Available Balance:</span>{' '}
                                    {formatIndianCurrency(effectiveActiveCredit)}
                                    {effectiveCreditCodes.length > 0 && (
                                        <span className="text-gray-500"> (Code: {effectiveCreditCodes.join(', ')})</span>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Delivery Result Banner if sent */}
                {lastResult && (
                    <div
                        className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                            lastResult.success
                                ? lastResult.fallback
                                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 text-amber-900 dark:text-amber-200'
                                : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 text-emerald-900 dark:text-emerald-200'
                                : 'bg-red-50 dark:bg-red-950/30 border-red-300 text-red-900 dark:text-red-200'
                        }`}
                    >
                        {lastResult.success ? (
                            <CheckCircle className="w-4 h-4 mt-0.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                        ) : (
                            <AlertCircle className="w-4 h-4 mt-0.5 text-red-600 dark:text-red-400 flex-shrink-0" />
                        )}
                        <div>
                            <div className="font-bold">
                                {lastResult.success
                                    ? lastResult.fallback
                                    ? 'Delivered via SMS Fallback'
                                    : `Dispatched via ${lastResult.channel}`
                                    : 'Message Dispatch Failed'}
                            </div>
                            <div className="mt-0.5">
                                {lastResult.fallbackReason || lastResult.error || `Provider: ${lastResult.provider}`}
                            </div>
                        </div>
                    </div>
                )}

                {/* Preview Tabs */}
                <div>
                    <div className="flex border-b border-gray-200 dark:border-gray-700 mb-2">
                        <button
                            type="button"
                            onClick={() => setSelectedTab('whatsapp')}
                            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
                                selectedTab === 'whatsapp'
                                    ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                                    : 'border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-300'
                            }`}
                        >
                            <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                            WhatsApp Preview
                        </button>
                        <button
                            type="button"
                            onClick={() => setSelectedTab('sms')}
                            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-bold border-b-2 transition-colors ${
                                selectedTab === 'sms'
                                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                                    : 'border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-300'
                            }`}
                        >
                            <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                            SMS Preview ({smsText.length} chars)
                        </button>
                    </div>

                    {/* Preview Box */}
                    <div className="relative">
                        <pre
                            className={`w-full p-4 rounded-xl text-xs font-mono whitespace-pre-wrap break-words max-h-56 overflow-y-auto border shadow-inner ${
                                selectedTab === 'whatsapp'
                                    ? 'bg-[#EFEAE2] dark:bg-[#111B21] text-gray-900 dark:text-[#E9EDEF] border-[#DAD3CC] dark:border-[#222E35]'
                                    : 'bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 border-gray-200 dark:border-gray-700'
                            }`}
                        >
                            {selectedTab === 'whatsapp' ? whatsappText : smsText}
                        </pre>
                        <button
                            type="button"
                            onClick={handleCopy}
                            className="absolute top-2.5 right-2.5 bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 p-1.5 rounded-md border border-gray-200 dark:border-gray-700 shadow-2xs transition-all"
                            title="Copy message text"
                        >
                            <Copy className="w-3.5 h-3.5" />
                        </button>
                    </div>
                </div>

                {/* Footer Action Buttons */}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 dark:border-gray-700">
                    <Button variant="secondary" size="sm" onClick={onClose}>
                        Close
                    </Button>

                    <div className="flex items-center gap-2">
                        {/* Send SMS Button */}
                        <Button
                            variant={hasWhatsApp ? 'outline' : 'primary'}
                            size="sm"
                            disabled={sending || !isPhoneValid}
                            onClick={() => handleSendMessage('SMS')}
                            className="flex items-center gap-1.5"
                        >
                            <Smartphone className="w-4 h-4 text-blue-500" />
                            {sending ? 'Sending...' : 'Send via SMS'}
                        </Button>

                        {/* Send WhatsApp Button */}
                        <Button
                            variant={hasWhatsApp ? 'success' : 'outline'}
                            size="sm"
                            disabled={sending || !isPhoneValid}
                            onClick={() => handleSendMessage('WHATSAPP')}
                            className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                            <Send className="w-4 h-4" />
                            {sending ? 'Sending...' : 'Send via WhatsApp'}
                        </Button>
                    </div>
                </div>
            </div>
        </Modal>
    );
};
