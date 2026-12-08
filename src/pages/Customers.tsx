import React, { useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatIndianCurrency } from '../lib/format';
import {
    Users,
    UserPlus,
    Search,
    Edit2,
    Trash2,
    Phone,
    Mail,
    MapPin,
    ChevronLeft,
    ChevronRight,
    Download,
    Eye,
    ShoppingBag,
    IndianRupee,
    ShieldCheck,
    RefreshCw,
    X,
    Calendar,
    ExternalLink,
    CreditCard,
    Copy,
    Printer,
    MessageSquare,
    CheckSquare,
    Square,
    AlertTriangle,
    Link
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { showToast } from '../components/ui/Toast';
import { Skeleton } from '../components/ui/Skeleton';
import { CreditNotesModal } from '../components/creditNotes/CreditNotesModal';
import { InvoiceMessageModal } from '../components/pos/InvoiceMessageModal';
import { printService } from '../services/print.service';
import { messagingService } from '../services/messaging.service';
import type { CreditNoteRecord } from '../types/creditNote';
import { db } from '../lib/db';
import {
    isSaleCustomerDismissed,
    findExistingCustomerMatches,
    sanitizeCustomerNameInput,
    type DismissedCustomerMap,
} from '../lib/customerDirectory';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';
import * as XLSX from 'xlsx';

export interface CustomerRecord {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    gstin: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface CustomerSaleSummary {
    totalOrders: number;
    totalSpent: number;
    lastOrderDate: string | null;
    firstOrderDate: string | null;
    averageOrderValue: number;
    sales: Array<{
        id: string;
        billNo: string;
        grandTotal: number;
        paymentMethod: string;
        status: string;
        createdAt: string;
    }>;
}

const AVATAR_COLORS = [
    'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300 border-purple-200 dark:border-purple-800',
    'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300 border-teal-200 dark:border-teal-800',
];

function getAvatarColor(name: string) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const index = Math.abs(hash) % AVATAR_COLORS.length;
    return AVATAR_COLORS[index];
}

function getInitials(name: string) {
    if (!name) return 'C';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
        return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
}

export const Customers: React.FC = () => {
    const navigate = useNavigate();
    const [customers, setCustomers] = useState<CustomerRecord[]>([]);
    const [salesSummaryMap, setSalesSummaryMap] = useState<Record<string, CustomerSaleSummary>>({});
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilter, setActiveFilter] = useState<'ALL' | 'REPEAT' | 'WITH_GSTIN' | 'WITH_PHONE' | 'WITH_CREDIT'>('ALL');
    const [sortBy, setSortBy] = useState<'NEWEST' | 'NAME_ASC' | 'NAME_DESC' | 'HIGHEST_SPEND' | 'MOST_ORDERS'>('NEWEST');
    const [allCreditNotes, setAllCreditNotes] = useState<CreditNoteRecord[]>([]);

    // Pagination
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(10);

    // Modal states
    const [showFormModal, setShowFormModal] = useState(false);
    const [showCreditNotesModal, setShowCreditNotesModal] = useState(false);
    const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
    const [formSaving, setFormSaving] = useState(false);
    const [isSendingCreditMessage, setIsSendingCreditMessage] = useState(false);
    const [formData, setFormData] = useState({
        name: '',
        phone: '',
        email: '',
        address: '',
        gstin: '',
        hasWhatsApp: true,
    });
    const [formErrors, setFormErrors] = useState<Record<string, string>>({});

    // Customer 360 / Details Modal
    const [viewingCustomer, setViewingCustomer] = useState<CustomerRecord | null>(null);

    // Delete Confirmation & Multi-Select
    const [customersToDelete, setCustomersToDelete] = useState<CustomerRecord[]>([]);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [deleting, setDeleting] = useState(false);

    // Invoice Messaging from Customer Profile
    const [customerInvoiceModalSale, setCustomerInvoiceModalSale] = useState<any>(null);
    const [isCustomerInvoiceModalOpen, setIsCustomerInvoiceModalOpen] = useState(false);

    // Link Past Bill Modal
    const [isLinkBillModalOpen, setIsLinkBillModalOpen] = useState(false);
    const [linkBillQuery, setLinkBillQuery] = useState('');
    const [linkBillResults, setLinkBillResults] = useState<any[]>([]);
    const [isSearchingBillsToLink, setIsSearchingBillsToLink] = useState(false);
    const [isLinkingBill, setIsLinkingBill] = useState(false);

    const handleMessageInvoiceForCustomer = async (saleSummaryItem: any) => {
        try {
            let fullSale: any = null;
            if (window.electronAPI?.sales?.getSaleById) {
                const res = await window.electronAPI.sales.getSaleById(saleSummaryItem.id);
                if (res.success && res.data) fullSale = res.data;
            }
            if (!fullSale) {
                fullSale = await db.sales.findUnique({
                    where: { id: saleSummaryItem.id },
                    include: { items: true, payments: true }
                });
            }
            if (!fullSale) {
                showToast('Failed to load invoice details', 'error');
                return;
            }
            if (!fullSale.customerPhone && viewingCustomer?.phone) {
                fullSale.customerPhone = viewingCustomer.phone;
            }
            if (!fullSale.customerName && viewingCustomer?.name) {
                fullSale.customerName = viewingCustomer.name;
            }
            setCustomerInvoiceModalSale(fullSale);
            setIsCustomerInvoiceModalOpen(true);
        } catch (err: any) {
            showToast('Error loading bill: ' + err.message, 'error');
        }
    };

    const handlePrintInvoiceForCustomer = async (saleSummaryItem: any) => {
        try {
            let fullSale: any = null;
            if (window.electronAPI?.sales?.getSaleById) {
                const res = await window.electronAPI.sales.getSaleById(saleSummaryItem.id);
                if (res.success && res.data) fullSale = res.data;
            }
            if (!fullSale) {
                fullSale = await db.sales.findUnique({
                    where: { id: saleSummaryItem.id },
                    include: { items: true, payments: true }
                });
            }
            if (!fullSale) {
                showToast('Failed to load invoice for printing', 'error');
                return;
            }
            await printService.printReceipt(fullSale);
            showToast(`Receipt printed for Bill #${fullSale.billNo}`, 'success');
        } catch (err: any) {
            showToast('Print failed. Check printer.', 'error');
        }
    };

    const handleSearchBillsToLink = async (q: string) => {
        setLinkBillQuery(q);
        const trimmed = q.trim();
        setIsSearchingBillsToLink(true);
        try {
            const results = await db.sales.findMany({
                where: trimmed.length >= 1
                    ? {
                        status: 'COMPLETED',
                        billNo: { contains: trimmed }
                    }
                    : {
                        status: 'COMPLETED',
                        OR: [
                            { customerPhone: null },
                            { customerName: null },
                            { customerName: { contains: 'Walk-in' } }
                        ]
                    },
                take: 8,
                orderBy: { createdAt: 'desc' }
            });
            setLinkBillResults(Array.isArray(results) ? results : []);
        } catch {
            setLinkBillResults([]);
        } finally {
            setIsSearchingBillsToLink(false);
        }
    };

    const handleConfirmLinkBill = async (targetSale: any) => {
        if (!viewingCustomer) return;
        const currentUser = useAuthStore.getState().user;
        setIsLinkingBill(true);
        try {
            if (window.electronAPI?.sales?.updateCustomer) {
                const res = await window.electronAPI.sales.updateCustomer({
                    saleId: targetSale.id,
                    customerName: viewingCustomer.name,
                    customerPhone: viewingCustomer.phone || undefined,
                    userId: currentUser?.id || ''
                });

                if (res.success && res.data) {
                    showToast(`Bill #${targetSale.billNo} linked to ${viewingCustomer.name}!`, 'success');
                    setIsLinkBillModalOpen(false);
                    setLinkBillQuery('');
                    setLinkBillResults([]);
                    await loadData(true);
                } else {
                    showToast(res.error || 'Failed to link bill to customer', 'error');
                }
            }
        } catch (err: any) {
            showToast(err.message || 'Error linking bill', 'error');
        } finally {
            setIsLinkingBill(false);
        }
    };

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async (isRefresh = false) => {
        if (isRefresh) setRefreshing(true);
        else setLoading(true);

        try {
            // Load customers, sales, credit notes, and dismissed sale-customer flags concurrently
            const [customerData, salesData, creditNotesRes, dismissedRes] = await Promise.all([
                db.customers.findMany({
                    orderBy: { createdAt: 'desc' }
                }),
                db.sales.findMany({
                    where: { status: 'COMPLETED' },
                    select: {
                        id: true,
                        billNo: true,
                        customerName: true,
                        customerPhone: true,
                        grandTotal: true,
                        paymentMethod: true,
                        status: true,
                        createdAt: true,
                    },
                    orderBy: { createdAt: 'desc' }
                }).catch(() => []),
                window.electronAPI.creditNotes.list({ status: 'ALL' }).catch(() => ({ success: false, data: [] })),
                window.electronAPI?.customers?.getDismissed?.().catch(() => ({ success: false, data: {} })) ??
                    Promise.resolve({ success: false, data: {} }),
            ]);

            if (creditNotesRes?.success && Array.isArray(creditNotesRes.data)) {
                setAllCreditNotes(creditNotesRes.data);
            }

            const dismissedMap: DismissedCustomerMap = dismissedRes?.data || {};

            // Discover any past customers from sales who may not have been saved in db.customers
            const existingPhones = new Set((customerData || []).map((c: any) => c.phone).filter(Boolean));
            const existingNames = new Set((customerData || []).map((c: any) => (c.name || '').trim().toLowerCase()));
            const discoveredFromSales: CustomerRecord[] = [];

            if (Array.isArray(salesData)) {
                salesData.forEach((sale: any) => {
                    if (isSaleCustomerDismissed(sale, dismissedMap)) return;
                    const phone = sale.customerPhone?.trim() || null;
                    const name = sale.customerName?.trim() || null;
                    const isAnon = !name || name.toLowerCase() === 'walk-in customer' || name.toLowerCase() === 'walk-in';

                    if (phone && !existingPhones.has(phone)) {
                        existingPhones.add(phone);
                        const custName = isAnon ? `Customer ${phone}` : name;
                        discoveredFromSales.push({
                            id: `sale-cust-${phone}`,
                            name: custName,
                            phone: phone,
                            email: null,
                            address: null,
                            gstin: null,
                            createdAt: sale.createdAt,
                            updatedAt: sale.createdAt
                        });
                    } else if (!phone && !isAnon && !existingNames.has(name.toLowerCase())) {
                        existingNames.add(name.toLowerCase());
                        discoveredFromSales.push({
                            id: `sale-cust-${encodeURIComponent(name)}`,
                            name: name,
                            phone: null,
                            email: null,
                            address: null,
                            gstin: null,
                            createdAt: sale.createdAt,
                            updatedAt: sale.createdAt
                        });
                    }
                });
            }

            setCustomers([...(customerData || []), ...discoveredFromSales]);

            // Aggregate customer purchase history
            const summaryMap: Record<string, CustomerSaleSummary> = {};
            if (Array.isArray(salesData)) {
                salesData.forEach((sale: any) => {
                    const phoneKey = sale.customerPhone?.trim();
                    const nameKey = sale.customerName?.trim().toLowerCase();

                    const keysToUpdate: string[] = [];
                    if (phoneKey) keysToUpdate.push(`phone:${phoneKey}`);
                    if (nameKey && nameKey !== 'walk-in customer' && nameKey !== 'walk-in') {
                        keysToUpdate.push(`name:${nameKey}`);
                    }

                    keysToUpdate.forEach(k => {
                        if (!summaryMap[k]) {
                            summaryMap[k] = {
                                totalOrders: 0,
                                totalSpent: 0,
                                lastOrderDate: null,
                                firstOrderDate: null,
                                averageOrderValue: 0,
                                sales: []
                            };
                        }
                        const record = summaryMap[k];
                        record.totalOrders += 1;
                        record.totalSpent += Number(sale.grandTotal || 0);
                        if (!record.lastOrderDate) {
                            record.lastOrderDate = sale.createdAt;
                        }
                        record.firstOrderDate = sale.createdAt;
                        record.sales.push({
                            id: sale.id,
                            billNo: sale.billNo,
                            grandTotal: Number(sale.grandTotal || 0),
                            paymentMethod: sale.paymentMethod || 'CASH',
                            status: sale.status || 'COMPLETED',
                            createdAt: sale.createdAt
                        });
                    });
                });

                // Compute averages
                Object.values(summaryMap).forEach(rec => {
                    rec.averageOrderValue = rec.totalOrders > 0 ? rec.totalSpent / rec.totalOrders : 0;
                });
            }

            setSalesSummaryMap(summaryMap);
        } catch (error: any) {
            console.error('Failed to load customers data:', error);
            showToast('Failed to load customers: ' + (error?.message || 'Database error'), 'error');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    const getCustomerSummary = (customer: CustomerRecord): CustomerSaleSummary => {
        if (customer.phone && salesSummaryMap[`phone:${customer.phone.trim()}`]) {
            return salesSummaryMap[`phone:${customer.phone.trim()}`];
        }
        const nameKey = customer.name?.trim().toLowerCase();
        if (nameKey && salesSummaryMap[`name:${nameKey}`]) {
            return salesSummaryMap[`name:${nameKey}`];
        }
        return {
            totalOrders: 0,
            totalSpent: 0,
            lastOrderDate: null,
            firstOrderDate: null,
            averageOrderValue: 0,
            sales: []
        };
    };

    // Store credit mapping by customer phone
    const creditMap = useMemo(() => {
        const map: Record<string, { totalActive: number; notes: CreditNoteRecord[] }> = {};
        allCreditNotes.forEach(cn => {
            const cleanP = (cn.customerPhone || '').replace(/\D/g, '').slice(-10);
            if (!cleanP) return;
            if (!map[cleanP]) {
                map[cleanP] = { totalActive: 0, notes: [] };
            }
            map[cleanP].notes.push(cn);
            if (cn.status === 'ACTIVE' && cn.remainingAmount > 0) {
                map[cleanP].totalActive += cn.remainingAmount;
            }
        });
        return map;
    }, [allCreditNotes]);

    const totalStoreCreditAcrossStore = useMemo(() => {
        return allCreditNotes
            .filter(cn => cn.status === 'ACTIVE' && cn.remainingAmount > 0)
            .reduce((sum, cn) => sum + cn.remainingAmount, 0);
    }, [allCreditNotes]);

    const customersWithCreditCount = useMemo(() => {
        return Object.values(creditMap).filter(item => item.totalActive > 0).length;
    }, [creditMap]);

    // Overall stats
    const stats = useMemo(() => {
        let totalSpentAll = 0;
        let repeatBuyers = 0;
        let gstinCount = 0;

        customers.forEach(c => {
            const sum = getCustomerSummary(c);
            totalSpentAll += sum.totalSpent;
            if (sum.totalOrders >= 2) repeatBuyers += 1;
            if (c.gstin && c.gstin.trim().length > 0) gstinCount += 1;
        });

        return {
            totalCustomers: customers.length,
            repeatBuyers,
            totalRevenue: totalSpentAll,
            gstinCount
        };
    }, [customers, salesSummaryMap]);

    // Existing customer duplicate/match detection inside Add Customer modal
    const addFormMatchResult = useMemo(() => {
        if (!showFormModal || editingCustomer) {
            return { exactMatch: null, matches: [] };
        }
        return findExistingCustomerMatches(customers, formData);
    }, [customers, formData, showFormModal, editingCustomer]);

    // Filter & Sort
    const filteredCustomers = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();

        return customers.filter(c => {
            // Search query filter
            const matchesQuery = !query || (
                (c.name && c.name.toLowerCase().includes(query)) ||
                (c.phone && c.phone.includes(query)) ||
                (c.email && c.email.toLowerCase().includes(query)) ||
                (c.gstin && c.gstin.toLowerCase().includes(query)) ||
                (c.address && c.address.toLowerCase().includes(query))
            );

            if (!matchesQuery) return false;

            // Category filter
            const summary = getCustomerSummary(c);
            if (activeFilter === 'REPEAT' && summary.totalOrders < 2) return false;
            if (activeFilter === 'WITH_GSTIN' && (!c.gstin || c.gstin.trim().length === 0)) return false;
            if (activeFilter === 'WITH_PHONE' && (!c.phone || c.phone.trim().length === 0)) return false;
            if (activeFilter === 'WITH_CREDIT') {
                const cleanP = (c.phone || '').replace(/\D/g, '').slice(-10);
                if (!cleanP || (creditMap[cleanP]?.totalActive || 0) <= 0) return false;
            }

            return true;
        }).sort((a, b) => {
            const sumA = getCustomerSummary(a);
            const sumB = getCustomerSummary(b);

            switch (sortBy) {
                case 'NAME_ASC':
                    return a.name.localeCompare(b.name);
                case 'NAME_DESC':
                    return b.name.localeCompare(a.name);
                case 'HIGHEST_SPEND':
                    return sumB.totalSpent - sumA.totalSpent;
                case 'MOST_ORDERS':
                    return sumB.totalOrders - sumA.totalOrders;
                case 'NEWEST':
                default:
                    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
            }
        });
    }, [customers, searchQuery, activeFilter, sortBy, salesSummaryMap]);

    // Pagination calculations
    const totalPages = Math.ceil(filteredCustomers.length / itemsPerPage) || 1;
    const paginatedCustomers = useMemo(() => {
        const start = (currentPage - 1) * itemsPerPage;
        return filteredCustomers.slice(start, start + itemsPerPage);
    }, [filteredCustomers, currentPage, itemsPerPage]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, activeFilter, sortBy, itemsPerPage]);

    // Modal actions
    const openAddModal = () => {
        setEditingCustomer(null);
        setFormData({ name: '', phone: '', email: '', address: '', gstin: '', hasWhatsApp: true });
        setFormErrors({});
        setShowFormModal(true);
    };

    const openEditModal = (customer: CustomerRecord) => {
        setEditingCustomer(customer);
        setFormData({
            name: customer.name || '',
            phone: customer.phone || '',
            email: customer.email || '',
            address: customer.address || '',
            gstin: customer.gstin || '',
            hasWhatsApp: (customer as any).hasWhatsApp !== false && (customer as any).hasWhatsApp !== 0,
        });
        setFormErrors({});
        setShowFormModal(true);
    };

    const validateForm = () => {
        const errors: Record<string, string> = {};
        if (!formData.name.trim()) {
            errors.name = 'Customer name is required';
        }

        if (formData.phone.trim()) {
            const cleanPhone = formData.phone.trim().replace(/\s+/g, '');
            const digits = cleanPhone.replace(/\D/g, '');
            if (digits.length < 10 || digits.length > 15 || !/^\+?[0-9]{10,15}$/.test(cleanPhone)) {
                errors.phone = 'Please enter a valid 10-digit mobile number';
            } else {
                // Check duplicate phone locally
                const existing = customers.find(c =>
                    c.phone &&
                    c.phone.trim().replace(/\s+/g, '') === cleanPhone &&
                    (!editingCustomer || c.id !== editingCustomer.id)
                );
                if (existing) {
                    errors.phone = `Phone number already used by ${existing.name}`;
                }
            }
        }

        if (formData.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
            errors.email = 'Please enter a valid email address';
        }

        if (formData.gstin.trim() && formData.gstin.trim().length > 15) {
            errors.gstin = 'GSTIN should not exceed 15 characters';
        }

        setFormErrors(errors);
        return Object.keys(errors).length === 0;
    };

    const handleFormSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!validateForm()) return;

        setFormSaving(true);
        try {
            const cleanData = {
                name: formData.name.trim(),
                phone: formData.phone.trim() || null,
                email: formData.email.trim() || null,
                address: formData.address.trim() || null,
                gstin: formData.gstin.trim().toUpperCase() || null,
                isSynced: false,
            };

            const currentUser = useAuthStore.getState().user;
            if (editingCustomer) {
                if (editingCustomer.id.startsWith('sale-cust-')) {
                    await db.customers.create({ data: cleanData });
                } else {
                    await db.customers.update({
                        where: { id: editingCustomer.id },
                        data: cleanData
                    });
                }
                try {
                    await db.auditLogs.create({
                        data: {
                            action: 'CUSTOMER_UPDATE',
                            userId: currentUser?.id,
                            details: JSON.stringify({
                                customerId: editingCustomer.id,
                                customerName: cleanData.name,
                                customerPhone: cleanData.phone,
                                previousName: editingCustomer.name,
                                previousPhone: editingCustomer.phone,
                                summary: `Customer profile updated: "${editingCustomer.name}" (${editingCustomer.phone || 'No phone'}) → "${cleanData.name}" (${cleanData.phone || 'No phone'})`
                            })
                        }
                    });
                } catch (auditErr) {
                    console.warn('Could not record customer update audit log:', auditErr);
                }
                showToast(`Customer "${cleanData.name}" updated successfully`, 'success');
            } else {
                await db.customers.create({ data: cleanData });
                try {
                    await db.auditLogs.create({
                        data: {
                            action: 'CUSTOMER_CREATE',
                            userId: currentUser?.id,
                            details: JSON.stringify({
                                customerName: cleanData.name,
                                customerPhone: cleanData.phone,
                                summary: `New customer registered: "${cleanData.name}" (${cleanData.phone || 'No phone'})`
                            })
                        }
                    });
                } catch (auditErr) {
                    console.warn('Could not record customer create audit log:', auditErr);
                }
                showToast(`Customer "${cleanData.name}" added successfully`, 'success');
            }

            if (cleanData.phone) {
                void messagingService.updateCustomerWhatsAppStatus(cleanData.phone, formData.hasWhatsApp);
            }
            void window.electronAPI?.customers?.restoreDirectoryEntries?.({
                name: cleanData.name,
                phone: cleanData.phone,
            });

            setShowFormModal(false);
            setEditingCustomer(null);
            await loadData(true);
        } catch (error: any) {
            console.error('Failed to save customer:', error);
            const errMsg = error?.message?.includes('UNIQUE constraint failed')
                ? 'A customer with this phone number already exists.'
                : (error?.message || 'Failed to save customer');
            showToast(errMsg, 'error');
        } finally {
            setFormSaving(false);
        }
    };

    const toggleSelectCustomer = (id: string) => {
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleSelectPage = () => {
        const pageIds = paginatedCustomers.map((c) => c.id);
        if (pageIds.length === 0) return;
        const allSelectedOnPage = pageIds.every((id) => selectedIds.has(id));
        setSelectedIds((prev) => {
            const next = new Set(prev);
            pageIds.forEach((id) => {
                if (allSelectedOnPage) next.delete(id);
                else next.add(id);
            });
            return next;
        });
    };

    const handleDeleteConfirm = async () => {
        if (customersToDelete.length === 0) return;
        setDeleting(true);
        try {
            if (window.electronAPI?.customers?.removeFromDirectory) {
                const res = await window.electronAPI.customers.removeFromDirectory({
                    customers: customersToDelete.map((c) => ({
                        id: c.id,
                        name: c.name,
                        phone: c.phone,
                    })),
                });
                if (!res?.success) {
                    throw new Error(res?.error || 'Failed to remove customer(s)');
                }
            } else {
                for (const c of customersToDelete) {
                    if (!c.id.startsWith('sale-cust-')) {
                        await db.customers.delete({ where: { id: c.id } });
                    }
                }
            }

            const removedIds = new Set(customersToDelete.map((c) => c.id));
            setSelectedIds((prev) => {
                const next = new Set(prev);
                removedIds.forEach((id) => next.delete(id));
                return next;
            });

            const msg =
                customersToDelete.length === 1
                    ? `Customer "${customersToDelete[0].name}" removed from Customers & Marketing`
                    : `${customersToDelete.length} customers removed from Customers & Marketing`;
            showToast(msg, 'success');
            setCustomersToDelete([]);
            await loadData(true);
        } catch (error: any) {
            console.error('Failed to delete customer:', error);
            showToast('Failed to delete customer: ' + (error?.message || 'Database error'), 'error');
        } finally {
            setDeleting(false);
        }
    };

    const handleStartSaleForCustomer = (customer: CustomerRecord) => {
        useCartStore.getState().setCustomer(customer.id, customer.name, customer.phone);
        showToast(`Customer "${customer.name}" selected for new sale`, 'info');
        navigate('/pos');
    };

    const handleExportExcel = () => {
        try {
            const exportData = filteredCustomers.map(c => {
                const summary = getCustomerSummary(c);
                return {
                    'Customer Name': c.name,
                    'Phone': c.phone || '',
                    'Email': c.email || '',
                    'GSTIN': c.gstin || '',
                    'Address': c.address || '',
                    'Total Orders': summary.totalOrders,
                    'Total Spent (₹)': summary.totalSpent.toFixed(2),
                    'Average Order Value (₹)': summary.averageOrderValue.toFixed(2),
                    'Last Purchase Date': summary.lastOrderDate ? new Date(summary.lastOrderDate).toLocaleDateString() : 'Never',
                    'Registered Date': c.createdAt ? new Date(c.createdAt).toLocaleDateString() : ''
                };
            });

            const worksheet = XLSX.utils.json_to_sheet(exportData);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'Customers');
            const dateStr = new Date().toISOString().slice(0, 10);
            XLSX.writeFile(workbook, `zain_customers_${dateStr}.xlsx`);
            showToast(`Exported ${exportData.length} customers to Excel`, 'success');
        } catch (err: any) {
            console.error('Export failed:', err);
            showToast('Failed to export to Excel: ' + (err?.message || 'Unknown error'), 'error');
        }
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 bg-white dark:bg-dark-card p-5 rounded-2xl border border-gray-200 dark:border-dark-border shadow-sm">
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5">
                        <div className="p-2.5 rounded-xl bg-primary-100 dark:bg-primary-900/30 text-primary-600 dark:text-primary-400 shrink-0">
                            <Users className="w-6 h-6" />
                        </div>
                        <div className="min-w-0">
                            <h1 className="text-xl font-bold text-gray-900 dark:text-white">Customer Directory</h1>
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                Manage customer profiles, track loyalty, view order histories, and handle GST records.
                            </p>
                        </div>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full xl:w-auto shrink-0">
                    <Button
                        variant="secondary"
                        onClick={() => loadData(true)}
                        disabled={refreshing || loading}
                        className="flex-1 sm:flex-none whitespace-nowrap"
                        title="Refresh customers"
                    >
                        <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                        <span>Refresh</span>
                    </Button>
                    <Button
                        variant="secondary"
                        onClick={handleExportExcel}
                        disabled={filteredCustomers.length === 0}
                        className="flex-1 sm:flex-none whitespace-nowrap"
                    >
                        <Download className="w-4 h-4" />
                        <span>Export</span>
                    </Button>
                    <Button
                        variant="secondary"
                        onClick={() => setShowCreditNotesModal(true)}
                        className="flex-1 sm:flex-none border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 whitespace-nowrap"
                    >
                        <CreditCard className="w-4 h-4" />
                        <span>Store Credit</span>
                    </Button>
                    <Button
                        variant="primary"
                        onClick={openAddModal}
                        className="flex-1 sm:flex-none whitespace-nowrap shadow-sm"
                    >
                        <UserPlus className="w-4 h-4" />
                        <span>Add Customer</span>
                    </Button>
                </div>
            </div>

            {/* Quick Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                <div className="stat-card">
                    <div className="flex items-center justify-between mb-2">
                        <span className="stat-label">Total Customers</span>
                        <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400">
                            <Users className="w-4 h-4" />
                        </div>
                    </div>
                    <div className="stat-value">{stats.totalCustomers}</div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Registered in store</p>
                </div>

                <div className="stat-card">
                    <div className="flex items-center justify-between mb-2">
                        <span className="stat-label">Repeat Buyers</span>
                        <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400">
                            <ShoppingBag className="w-4 h-4" />
                        </div>
                    </div>
                    <div className="stat-value">{stats.repeatBuyers}</div>
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1">
                        {stats.totalCustomers > 0 ? Math.round((stats.repeatBuyers / stats.totalCustomers) * 100) : 0}% repeat rate
                    </p>
                </div>

                <div className="stat-card">
                    <div className="flex items-center justify-between mb-2">
                        <span className="stat-label">Customer Revenue</span>
                        <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400">
                            <IndianRupee className="w-4 h-4" />
                        </div>
                    </div>
                    <div className="stat-value">₹{stats.totalRevenue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Lifetime customer spend</p>
                </div>

                <div className="stat-card">
                    <div className="flex items-center justify-between mb-2">
                        <span className="stat-label">GST Registered</span>
                        <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400">
                            <ShieldCheck className="w-4 h-4" />
                        </div>
                    </div>
                    <div className="stat-value">{stats.gstinCount}</div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">B2B GSTIN profiles</p>
                </div>

                <div className="stat-card border-indigo-100 dark:border-indigo-900/40 bg-indigo-50/20 dark:bg-indigo-950/20">
                    <div className="flex items-center justify-between mb-2">
                        <span className="stat-label text-indigo-900 dark:text-indigo-300">Active Store Credit</span>
                        <div className="p-2 rounded-lg bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400">
                            <CreditCard className="w-4 h-4" />
                        </div>
                    </div>
                    <div className="stat-value text-indigo-700 dark:text-indigo-300">
                        ₹{totalStoreCreditAcrossStore.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                    </div>
                    <p className="text-xs text-indigo-600 dark:text-indigo-400 mt-1 font-medium">
                        {customersWithCreditCount} customer{customersWithCreditCount === 1 ? '' : 's'} hold credit
                    </p>
                </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="card space-y-4 !p-4">
                <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
                    {/* Search Input */}
                    <div className="relative flex-1 max-w-md">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                        <Input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search by name, phone, email, GSTIN..."
                            className="pl-10 pr-9 text-sm"
                        />
                        {searchQuery && (
                            <button
                                onClick={() => setSearchQuery('')}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        )}
                    </div>

                    {/* Quick Filters */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            onClick={() => setActiveFilter('ALL')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                activeFilter === 'ALL'
                                    ? 'bg-primary-600 text-white shadow-sm'
                                    : 'bg-gray-100 dark:bg-dark-card text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                        >
                            All ({customers.length})
                        </button>
                        <button
                            onClick={() => setActiveFilter('WITH_CREDIT')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                activeFilter === 'WITH_CREDIT'
                                    ? 'bg-indigo-600 text-white shadow-sm'
                                    : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800'
                            }`}
                        >
                            With Credit ({customersWithCreditCount})
                        </button>
                        <button
                            onClick={() => setActiveFilter('REPEAT')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                activeFilter === 'REPEAT'
                                    ? 'bg-primary-600 text-white shadow-sm'
                                    : 'bg-gray-100 dark:bg-dark-card text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                        >
                            Repeat ({stats.repeatBuyers})
                        </button>
                        <button
                            onClick={() => setActiveFilter('WITH_GSTIN')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                activeFilter === 'WITH_GSTIN'
                                    ? 'bg-primary-600 text-white shadow-sm'
                                    : 'bg-gray-100 dark:bg-dark-card text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                        >
                            With GSTIN ({stats.gstinCount})
                        </button>
                        <button
                            onClick={() => setActiveFilter('WITH_PHONE')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                                activeFilter === 'WITH_PHONE'
                                    ? 'bg-primary-600 text-white shadow-sm'
                                    : 'bg-gray-100 dark:bg-dark-card text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                        >
                            With Phone
                        </button>
                    </div>

                    {/* Sort Dropdown & Bulk Delete */}
                    <div className="flex items-center gap-2 self-end md:self-auto">
                        {selectedIds.size > 0 && (
                            <Button
                                variant="danger"
                                size="sm"
                                onClick={() => setCustomersToDelete(customers.filter((c) => selectedIds.has(c.id)))}
                                className="whitespace-nowrap"
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete Selected ({selectedIds.size})</span>
                            </Button>
                        )}
                        <span className="text-xs text-gray-500 whitespace-nowrap">Sort:</span>
                        <select
                            value={sortBy}
                            onChange={(e: any) => setSortBy(e.target.value)}
                            className="bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border rounded-lg text-xs py-1.5 px-2.5 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-primary-500"
                        >
                            <option value="NEWEST">Newest Added</option>
                            <option value="NAME_ASC">Name (A-Z)</option>
                            <option value="NAME_DESC">Name (Z-A)</option>
                            <option value="HIGHEST_SPEND">Highest Lifetime Spend</option>
                            <option value="MOST_ORDERS">Most Orders</option>
                        </select>
                    </div>
                </div>
            </div>

            {/* Customers Table */}
            <div className="card overflow-hidden !p-0">
                <div className="overflow-x-auto">
                    <table className="table">
                        <thead>
                            <tr>
                                <th className="w-10">
                                    <button
                                        type="button"
                                        onClick={toggleSelectPage}
                                        className="text-gray-400 hover:text-primary-600 transition-colors flex items-center justify-center"
                                        title="Select/Deselect Page"
                                    >
                                        {paginatedCustomers.length > 0 && paginatedCustomers.every((c) => selectedIds.has(c.id)) ? (
                                            <CheckSquare className="w-4 h-4 text-primary-600" />
                                        ) : (
                                            <Square className="w-4 h-4" />
                                        )}
                                    </button>
                                </th>
                                <th>Customer</th>
                                <th>Contact Details</th>
                                <th>GSTIN</th>
                                <th>Purchases</th>
                                <th>Total Spend</th>
                                <th>Store Credit</th>
                                <th>Last Order</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                Array.from({ length: 5 }).map((_, i) => (
                                    <tr key={i}>
                                        <td colSpan={9} className="py-4 px-4">
                                            <Skeleton className="h-8 w-full" />
                                        </td>
                                    </tr>
                                ))
                            ) : paginatedCustomers.length === 0 ? (
                                <tr>
                                    <td colSpan={9} className="text-center py-12">
                                        <div className="flex flex-col items-center justify-center max-w-sm mx-auto">
                                            <div className="p-3 bg-gray-100 dark:bg-gray-800 rounded-full text-gray-400 mb-3">
                                                <Users className="w-8 h-8" />
                                            </div>
                                            <p className="text-base font-medium text-gray-900 dark:text-white">
                                                {searchQuery ? 'No customers match your search' : 'No customers found'}
                                            </p>
                                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 text-center">
                                                {searchQuery
                                                    ? 'Try searching with a different name, phone number, or GSTIN.'
                                                    : 'Start building your customer base by clicking "Add Customer".'}
                                            </p>
                                            {searchQuery ? (
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    onClick={() => setSearchQuery('')}
                                                    className="mt-4"
                                                >
                                                    Clear Search
                                                </Button>
                                            ) : (
                                                <Button
                                                    variant="primary"
                                                    size="sm"
                                                    onClick={openAddModal}
                                                    className="mt-4"
                                                >
                                                    <UserPlus className="w-4 h-4" />
                                                    Add First Customer
                                                </Button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                paginatedCustomers.map((customer) => {
                                    const summary = getCustomerSummary(customer);
                                    const colorClass = getAvatarColor(customer.name);
                                    const initials = getInitials(customer.name);

                                    return (
                                        <tr key={customer.id} className="group">
                                            <td>
                                                <button
                                                    type="button"
                                                    onClick={() => toggleSelectCustomer(customer.id)}
                                                    className="text-gray-400 hover:text-primary-600 transition-colors flex items-center justify-center"
                                                    title={selectedIds.has(customer.id) ? 'Deselect customer' : 'Select customer'}
                                                >
                                                    {selectedIds.has(customer.id) ? (
                                                        <CheckSquare className="w-4 h-4 text-primary-600" />
                                                    ) : (
                                                        <Square className="w-4 h-4" />
                                                    )}
                                                </button>
                                            </td>
                                            {/* Customer Name & Avatar */}
                                            <td>
                                                <div className="flex items-center gap-3">
                                                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs border ${colorClass} shrink-0`}>
                                                        {initials}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5">
                                                            <button
                                                                onClick={() => setViewingCustomer(customer)}
                                                                className="font-semibold text-gray-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 text-left truncate block transition-colors"
                                                            >
                                                                {customer.name}
                                                            </button>
                                                            {customer.id.startsWith('sale-cust-') && (
                                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 shrink-0">
                                                                    From Bill
                                                                </span>
                                                            )}
                                                        </div>
                                                        <span className="text-[11px] text-gray-400 flex items-center gap-1 mt-0.5">
                                                            <Calendar className="w-3 h-3" />
                                                            {new Date(customer.createdAt).toLocaleDateString('en-IN', {
                                                                day: 'numeric',
                                                                month: 'short',
                                                                year: 'numeric'
                                                            })}
                                                        </span>
                                                    </div>
                                                </div>
                                            </td>

                                            {/* Contact Details */}
                                            <td>
                                                <div className="space-y-1">
                                                    {customer.phone ? (
                                                        <div className="flex items-center gap-1.5 text-xs font-mono text-gray-700 dark:text-gray-300">
                                                            <Phone className="w-3.5 h-3.5 text-gray-400" />
                                                            <span>{customer.phone}</span>
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-gray-400 italic">No phone</span>
                                                    )}
                                                    {customer.email && (
                                                        <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400 truncate max-w-[200px]">
                                                            <Mail className="w-3 h-3 text-gray-400 shrink-0" />
                                                            <span className="truncate">{customer.email}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </td>

                                            {/* GSTIN */}
                                            <td>
                                                {customer.gstin ? (
                                                    <span className="badge badge-info font-mono text-[11px] uppercase tracking-wider">
                                                        {customer.gstin}
                                                    </span>
                                                ) : (
                                                    <span className="text-gray-400 text-xs">—</span>
                                                )}
                                            </td>

                                            {/* Purchases Count */}
                                            <td>
                                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                                                    summary.totalOrders >= 2
                                                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                                        : summary.totalOrders === 1
                                                            ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                                                            : 'bg-gray-100 dark:bg-gray-800 text-gray-500'
                                                }`}>
                                                    {summary.totalOrders === 1 ? '1 Order' : `${summary.totalOrders} Orders`}
                                                </span>
                                            </td>

                                            {/* Total Spend */}
                                            <td className="font-semibold text-gray-900 dark:text-white">
                                                ₹{summary.totalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </td>

                                            {/* Store Credit */}
                                            <td>
                                                {(() => {
                                                    const cleanP = (customer.phone || '').replace(/\D/g, '').slice(-10);
                                                    const creditVal = cleanP ? (creditMap[cleanP]?.totalActive || 0) : 0;
                                                    if (creditVal > 0) {
                                                        return (
                                                            <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setViewingCustomer(customer);
                                                                }}
                                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
                                                                title="Click to view credit notes & voucher codes"
                                                            >
                                                                <CreditCard className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                                                                ₹{creditVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                            </button>
                                                        );
                                                    }
                                                    return <span className="text-gray-400 text-xs">—</span>;
                                                })()}
                                            </td>

                                            {/* Last Order Date */}
                                            <td className="text-xs text-gray-500 dark:text-gray-400">
                                                {summary.lastOrderDate ? (
                                                    new Date(summary.lastOrderDate).toLocaleDateString('en-IN', {
                                                        day: 'numeric',
                                                        month: 'short',
                                                        year: 'numeric'
                                                    })
                                                ) : (
                                                    <span className="text-gray-400 italic">No orders</span>
                                                )}
                                            </td>

                                            {/* Actions */}
                                            <td className="text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <button
                                                        onClick={() => setViewingCustomer(customer)}
                                                        className="p-1.5 rounded-lg text-gray-500 hover:text-primary-600 hover:bg-gray-100 dark:hover:bg-dark-border transition-colors"
                                                        title="View History & Profile"
                                                    >
                                                        <Eye className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        onClick={() => handleStartSaleForCustomer(customer)}
                                                        className="p-1.5 rounded-lg text-gray-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
                                                        title="Start New Sale for Customer"
                                                    >
                                                        <ShoppingBag className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        onClick={() => openEditModal(customer)}
                                                        className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
                                                        title="Edit Customer"
                                                    >
                                                        <Edit2 className="w-4 h-4" />
                                                    </button>
                                                    <button
                                                        onClick={() => setCustomersToDelete([customer])}
                                                        className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                                        title="Delete Customer"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Pagination Controls */}
                {!loading && filteredCustomers.length > 0 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 border-t border-gray-200 dark:border-dark-border bg-gray-50/50 dark:bg-dark-card/50">
                        <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                            <span>
                                Showing{' '}
                                <strong className="font-semibold text-gray-800 dark:text-gray-200">
                                    {(currentPage - 1) * itemsPerPage + 1}
                                </strong>{' '}
                                to{' '}
                                <strong className="font-semibold text-gray-800 dark:text-gray-200">
                                    {Math.min(currentPage * itemsPerPage, filteredCustomers.length)}
                                </strong>{' '}
                                of{' '}
                                <strong className="font-semibold text-gray-800 dark:text-gray-200">
                                    {filteredCustomers.length}
                                </strong>{' '}
                                customers
                            </span>
                            <span className="mx-2">•</span>
                            <label className="flex items-center gap-1.5">
                                <span>Rows:</span>
                                <select
                                    value={itemsPerPage}
                                    onChange={(e) => setItemsPerPage(Number(e.target.value))}
                                    className="bg-white dark:bg-dark-card border border-gray-200 dark:border-dark-border rounded px-2 py-0.5 text-xs text-gray-700 dark:text-gray-300"
                                >
                                    <option value={10}>10</option>
                                    <option value={25}>25</option>
                                    <option value={50}>50</option>
                                </select>
                            </label>
                        </div>

                        <div className="flex items-center gap-1">
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                                disabled={currentPage === 1}
                            >
                                <ChevronLeft className="w-4 h-4" />
                                <span className="hidden sm:inline">Prev</span>
                            </Button>

                            <div className="px-3 text-xs font-medium text-gray-700 dark:text-gray-300">
                                Page {currentPage} of {totalPages}
                            </div>

                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                                disabled={currentPage === totalPages}
                            >
                                <span className="hidden sm:inline">Next</span>
                                <ChevronRight className="w-4 h-4" />
                            </Button>
                        </div>
                    </div>
                )}
            </div>

            {/* Modal 1: Add / Edit Customer Modal */}
            <Modal
                isOpen={showFormModal}
                onClose={() => {
                    if (!formSaving) {
                        setShowFormModal(false);
                        setEditingCustomer(null);
                    }
                }}
                title={editingCustomer ? 'Edit Customer Profile' : 'Add New Customer'}
                size="md"
            >
                <form onSubmit={handleFormSubmit} className="space-y-4">
                    <div>
                        <Input
                            label="Customer Full Name *"
                            value={formData.name}
                            maxLength={50}
                            onChange={(e) => {
                                setFormData({ ...formData, name: sanitizeCustomerNameInput(e.target.value, 50) });
                                if (formErrors.name) setFormErrors({ ...formErrors, name: '' });
                            }}
                            placeholder="e.g. Rahul Sharma"
                            error={formErrors.name}
                            required
                        />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <Input
                                label="Phone Number"
                                value={formData.phone}
                                maxLength={14}
                                onChange={(e) => {
                                    const raw = e.target.value;
                                    const digits = raw.replace(/\D/g, '');
                                    const maxDigits = raw.startsWith('+') ? 13 : 10;
                                    const capped = raw.startsWith('+') ? `+${digits.slice(0, 13)}` : digits.slice(0, 10);
                                    setFormData({ ...formData, phone: capped });
                                    if (formErrors.phone) setFormErrors({ ...formErrors, phone: '' });
                                }}
                                placeholder="e.g. 9876543210"
                                error={formErrors.phone}
                            />
                            <p className="text-[11px] text-gray-400 mt-1">10-digit mobile number for lookups and WhatsApp.</p>
                            {formData.phone.trim() && formData.phone.replace(/\D/g, '').length < 10 && (
                                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium">
                                    Must be at least 10 digits ({formData.phone.replace(/\D/g, '').length}/10)
                                </p>
                            )}

                            <div className="flex items-center justify-between p-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40 mt-2.5">
                                <div>
                                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">Customer has WhatsApp account</div>
                                    <div className="text-[10px] text-gray-500">When disabled, invoices and store credits will be sent directly via SMS</div>
                                </div>
                                <div className="flex rounded-md p-0.5 bg-gray-200 dark:bg-gray-700">
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, hasWhatsApp: true })}
                                        className={`px-2.5 py-1 text-xs font-bold rounded ${
                                            formData.hasWhatsApp ? 'bg-emerald-600 text-white shadow-xs' : 'text-gray-600 dark:text-gray-300'
                                        }`}
                                    >
                                        Yes
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFormData({ ...formData, hasWhatsApp: false })}
                                        className={`px-2.5 py-1 text-xs font-bold rounded ${
                                            !formData.hasWhatsApp ? 'bg-blue-600 text-white shadow-xs' : 'text-gray-600 dark:text-gray-300'
                                        }`}
                                    >
                                        No (SMS)
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div>
                            <Input
                                label="Email Address"
                                type="email"
                                value={formData.email}
                                maxLength={80}
                                onChange={(e) => {
                                    setFormData({ ...formData, email: e.target.value.slice(0, 80) });
                                    if (formErrors.email) setFormErrors({ ...formErrors, email: '' });
                                }}
                                placeholder="customer@example.com"
                                error={formErrors.email}
                            />
                        </div>
                    </div>

                    <div>
                        <Input
                            label="GSTIN (Optional)"
                            value={formData.gstin}
                            maxLength={15}
                            onChange={(e) => {
                                setFormData({ ...formData, gstin: e.target.value.toUpperCase().slice(0, 15) });
                                if (formErrors.gstin) setFormErrors({ ...formErrors, gstin: '' });
                            }}
                            placeholder="e.g. 32AAAAA0000A1Z5"
                            error={formErrors.gstin}
                        />
                        <p className="text-[11px] text-gray-400 mt-1">15-character GSTIN for B2B input tax credit.</p>
                    </div>

                    <div>
                        <label className="label">Address / Landmark</label>
                        <textarea
                            value={formData.address}
                            maxLength={200}
                            onChange={(e) => setFormData({ ...formData, address: e.target.value.slice(0, 200) })}
                            placeholder="Building, street, town, postal code..."
                            rows={3}
                            className="input resize-none text-sm"
                        />
                    </div>

                    {!editingCustomer && addFormMatchResult.matches.length > 0 && (
                        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30 p-3 space-y-2">
                            <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                                <div>
                                    <div className="font-bold">
                                        {addFormMatchResult.exactMatch
                                            ? 'This customer is already in your store database'
                                            : 'Similar customer(s) already in store database'}
                                    </div>
                                    <div className="text-[11px] opacity-90">
                                        Open an existing profile to view/edit instead of creating a duplicate.
                                    </div>
                                </div>
                            </div>
                            <div className="space-y-1.5 max-h-32 overflow-y-auto">
                                {addFormMatchResult.matches.map((m) => (
                                    <div
                                        key={m.customer.id || `${m.customer.name}-${m.customer.phone}`}
                                        className="flex items-center justify-between gap-2 bg-white dark:bg-gray-900 rounded-lg px-2.5 py-1.5 border border-amber-200/80 dark:border-gray-700"
                                    >
                                        <div className="min-w-0">
                                            <div className="text-xs font-bold text-gray-900 dark:text-white truncate">
                                                {m.customer.name}
                                            </div>
                                            <div className="text-[11px] font-mono text-gray-500">
                                                {m.customer.phone || 'No phone'}
                                            </div>
                                        </div>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => {
                                                setShowFormModal(false);
                                                setViewingCustomer(m.customer);
                                            }}
                                            className="h-7 px-2.5 text-[11px] shrink-0"
                                        >
                                            View Profile
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="flex gap-2 pt-4 border-t border-gray-100 dark:border-dark-border">
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={() => setShowFormModal(false)}
                            disabled={formSaving}
                            className="flex-1"
                        >
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            variant="primary"
                            disabled={formSaving}
                            className="flex-1"
                        >
                            {formSaving ? 'Saving...' : editingCustomer ? 'Update Customer' : 'Create Customer'}
                        </Button>
                    </div>
                </form>
            </Modal>

            {/* Modal 2: Customer 360 / Purchase History Modal */}
            {viewingCustomer && (
                <Modal
                    isOpen={Boolean(viewingCustomer)}
                    onClose={() => setViewingCustomer(null)}
                    title="Customer 360 Profile"
                    size="lg"
                >
                    <div className="space-y-6">
                        {/* Customer Header Card */}
                        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl bg-gray-50 dark:bg-dark-card border border-gray-200 dark:border-dark-border">
                            <div className="flex items-center gap-3">
                                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-base border ${getAvatarColor(viewingCustomer.name)} shrink-0`}>
                                    {getInitials(viewingCustomer.name)}
                                </div>
                                <div>
                                    <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                                        {viewingCustomer.name}
                                        {viewingCustomer.gstin && (
                                            <span className="badge badge-info text-[10px] font-mono">
                                                GST: {viewingCustomer.gstin}
                                            </span>
                                        )}
                                    </h3>
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400 mt-1">
                                        {viewingCustomer.phone && (
                                            <span className="flex items-center gap-1 font-mono">
                                                <Phone className="w-3.5 h-3.5 text-gray-400" />
                                                {viewingCustomer.phone}
                                            </span>
                                        )}
                                        {viewingCustomer.email && (
                                            <span className="flex items-center gap-1">
                                                <Mail className="w-3.5 h-3.5 text-gray-400" />
                                                {viewingCustomer.email}
                                            </span>
                                        )}
                                        {viewingCustomer.address && (
                                            <span className="flex items-center gap-1">
                                                <MapPin className="w-3.5 h-3.5 text-gray-400" />
                                                {viewingCustomer.address}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 w-full sm:w-auto">
                                <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => {
                                        handleStartSaleForCustomer(viewingCustomer);
                                        setViewingCustomer(null);
                                    }}
                                    className="flex-1 sm:flex-none"
                                >
                                    <ShoppingBag className="w-4 h-4" />
                                    New Sale
                                </Button>
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => {
                                        const c = viewingCustomer;
                                        setViewingCustomer(null);
                                        openEditModal(c);
                                    }}
                                    className="flex-1 sm:flex-none"
                                >
                                    <Edit2 className="w-4 h-4" />
                                    Edit
                                </Button>
                            </div>
                        </div>

                        {/* Customer Metrics */}
                        {(() => {
                            const summary = getCustomerSummary(viewingCustomer);
                            return (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                    <div className="p-3 bg-white dark:bg-dark-card rounded-xl border border-gray-200 dark:border-dark-border">
                                        <p className="text-xs text-gray-500 dark:text-gray-400">Total Spent</p>
                                        <p className="text-lg font-bold text-gray-900 dark:text-white mt-0.5">
                                            ₹{summary.totalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </p>
                                    </div>
                                    <div className="p-3 bg-white dark:bg-dark-card rounded-xl border border-gray-200 dark:border-dark-border">
                                        <p className="text-xs text-gray-500 dark:text-gray-400">Total Orders</p>
                                        <p className="text-lg font-bold text-gray-900 dark:text-white mt-0.5">
                                            {summary.totalOrders}
                                        </p>
                                    </div>
                                    <div className="p-3 bg-white dark:bg-dark-card rounded-xl border border-gray-200 dark:border-dark-border">
                                        <p className="text-xs text-gray-500 dark:text-gray-400">Avg. Order Value</p>
                                        <p className="text-lg font-bold text-gray-900 dark:text-white mt-0.5">
                                            ₹{summary.averageOrderValue.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                                        </p>
                                    </div>
                                    <div className="p-3 bg-white dark:bg-dark-card rounded-xl border border-gray-200 dark:border-dark-border">
                                        <p className="text-xs text-gray-500 dark:text-gray-400">Last Purchase</p>
                                        <p className="text-xs font-semibold text-gray-900 dark:text-white mt-1.5">
                                            {summary.lastOrderDate ? new Date(summary.lastOrderDate).toLocaleDateString('en-IN', {
                                                day: 'numeric',
                                                month: 'short',
                                                year: 'numeric'
                                            }) : 'None'}
                                        </p>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Store Credit & Credit Notes */}
                        {(() => {
                            const cleanP = (viewingCustomer.phone || '').replace(/\D/g, '').slice(-10);
                            const custCreditData = cleanP ? creditMap[cleanP] : null;
                            const activeBalance = custCreditData?.totalActive || 0;
                            const notes = custCreditData?.notes || [];

                            return (
                                <div className="bg-indigo-50/70 dark:bg-indigo-950/40 p-4 rounded-2xl border border-indigo-200 dark:border-indigo-800 space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                        <div className="flex items-center gap-2.5">
                                            <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-sm">
                                                <CreditCard className="w-5 h-5" />
                                            </div>
                                            <div>
                                                <div className="text-[10px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                                                    Active Store Credit Balance
                                                </div>
                                                <div className="text-2xl font-black text-indigo-900 dark:text-white">
                                                    ₹{activeBalance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            {viewingCustomer.phone && activeBalance > 0 && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    disabled={isSendingCreditMessage}
                                                    onClick={async () => {
                                                        setIsSendingCreditMessage(true);
                                                        try {
                                                            const payload = {
                                                                customerName: viewingCustomer.name,
                                                                customerPhone: viewingCustomer.phone!,
                                                                code: notes[0]?.code || 'Store Credit',
                                                                amount: activeBalance,
                                                                remainingAmount: activeBalance,
                                                                totalActiveBalance: activeBalance,
                                                            };
                                                            const res = await messagingService.sendStoreCredit(payload);
                                                            if (res.success) {
                                                                if (res.fallback) {
                                                                    showToast(`No WhatsApp account. Store credit sent via SMS to ${viewingCustomer.phone}`, 'warning');
                                                                } else {
                                                                    showToast(`Store credit balance messaged via ${res.channel}!`, 'success');
                                                                }
                                                            } else {
                                                                showToast(`Failed to message: ${res.error}`, 'error');
                                                            }
                                                        } catch (e: any) {
                                                            showToast(e.message, 'error');
                                                        } finally {
                                                            setIsSendingCreditMessage(false);
                                                        }
                                                    }}
                                                    className="flex items-center gap-1.5 text-xs bg-white dark:bg-dark-card border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100"
                                                    title="Send store credit statement via WhatsApp (or SMS fallback)"
                                                >
                                                    <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
                                                    <span>{isSendingCreditMessage ? 'Sending...' : 'Send Balance to Phone'}</span>
                                                </Button>
                                            )}
                                            <div className="text-xs text-indigo-700 dark:text-indigo-300 max-w-sm sm:text-right">
                                                Auto-applied at checkout with customer's mobile number. Voucher code can also be transferred to others.
                                            </div>
                                        </div>
                                    </div>

                                    {notes.length > 0 ? (
                                        <div className="border border-indigo-100 dark:border-indigo-900/60 rounded-xl overflow-hidden bg-white dark:bg-dark-card shadow-sm">
                                            <table className="table text-xs">
                                                <thead>
                                                    <tr>
                                                        <th>Voucher Code</th>
                                                        <th>Original Bill</th>
                                                        <th>Issued Date</th>
                                                        <th>Original</th>
                                                        <th>Remaining</th>
                                                        <th>Status</th>
                                                        <th className="text-right">Action</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {notes.map(cn => (
                                                        <tr key={cn.id}>
                                                            <td>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{cn.code}</span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            navigator.clipboard?.writeText(cn.code);
                                                                            showToast(`Copied voucher code ${cn.code}`, 'success');
                                                                        }}
                                                                        title="Copy voucher code"
                                                                        className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded text-gray-400 hover:text-gray-600 transition-colors"
                                                                    >
                                                                        <Copy className="w-3 h-3" />
                                                                    </button>
                                                                </div>
                                                            </td>
                                                            <td className="font-mono text-gray-600 dark:text-gray-400">{cn.originalBillNo || '—'}</td>
                                                            <td className="text-gray-500">
                                                                {new Date(cn.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                                            </td>
                                                            <td>{formatIndianCurrency(cn.amount)}</td>
                                                            <td className="font-bold text-gray-900 dark:text-white">{formatIndianCurrency(cn.remainingAmount)}</td>
                                                            <td>
                                                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                                    cn.status === 'ACTIVE'
                                                                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                                                        : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                                                                }`}>
                                                                    {cn.status}
                                                                </span>
                                                            </td>
                                                            <td className="text-right">
                                                                <div className="flex items-center justify-end gap-1">
                                                                    <Button
                                                                        variant="secondary"
                                                                        size="sm"
                                                                        onClick={async () => {
                                                                            try {
                                                                                await printService.printCreditNote(cn);
                                                                                showToast(`Voucher ${cn.code} printed`, 'success');
                                                                            } catch (err: any) {
                                                                                showToast('Print failed. Check printer.', 'error');
                                                                            }
                                                                        }}
                                                                        title="Print voucher slip"
                                                                        className="p-1.5 h-7 text-xs"
                                                                    >
                                                                        <Printer className="w-3.5 h-3.5" />
                                                                    </Button>
                                                                    {viewingCustomer.phone && (
                                                                        <Button
                                                                            variant="secondary"
                                                                            size="sm"
                                                                            onClick={async () => {
                                                                                try {
                                                                                    const payload = {
                                                                                        customerName: viewingCustomer.name,
                                                                                        customerPhone: viewingCustomer.phone!,
                                                                                        code: cn.code,
                                                                                        amount: cn.amount,
                                                                                        remainingAmount: cn.remainingAmount,
                                                                                        totalActiveBalance: activeBalance,
                                                                                    };
                                                                                    const res = await messagingService.sendStoreCredit(payload);
                                                                                    if (res.success) {
                                                                                        if (res.fallback) {
                                                                                            showToast(`No WhatsApp account. Voucher sent via SMS to ${viewingCustomer.phone}`, 'warning');
                                                                                        } else {
                                                                                            showToast(`Voucher ${cn.code} messaged via ${res.channel}!`, 'success');
                                                                                        }
                                                                                    } else {
                                                                                        showToast(`Failed: ${res.error}`, 'error');
                                                                                    }
                                                                                } catch (err: any) {
                                                                                    showToast(err.message, 'error');
                                                                                }
                                                                            }}
                                                                            title="Message voucher to phone"
                                                                            className="p-1.5 h-7 text-xs hover:text-emerald-600"
                                                                        >
                                                                            <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    ) : (
                                        <p className="text-xs text-gray-500 dark:text-gray-400 italic">No credit notes recorded for this customer.</p>
                                    )}
                                </div>
                            );
                        })()}

                        {/* Recent Invoices Table */}
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <h4 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                                    <ShoppingBag className="w-4 h-4 text-primary-500" />
                                    Purchase History
                                </h4>
                                <div className="flex items-center gap-3">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsLinkBillModalOpen(true);
                                            void handleSearchBillsToLink('');
                                        }}
                                        className="text-xs text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 font-semibold flex items-center gap-1"
                                        title="Link an unlinked walk-in bill to this customer profile"
                                    >
                                        <Link className="w-3.5 h-3.5" />
                                        <span>Link Past Bill</span>
                                    </button>
                                    {(viewingCustomer.phone || viewingCustomer.name) && (
                                        <button
                                            onClick={() => {
                                                const query = viewingCustomer.phone || viewingCustomer.name;
                                                setViewingCustomer(null);
                                                navigate(`/sales?search=${encodeURIComponent(query)}`);
                                            }}
                                            className="text-xs text-primary-600 hover:text-primary-700 dark:text-primary-400 flex items-center gap-1"
                                        >
                                            View in Sales History
                                            <ExternalLink className="w-3 h-3" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {(() => {
                                const summary = getCustomerSummary(viewingCustomer);
                                if (summary.sales.length === 0) {
                                    return (
                                        <div className="text-center py-8 border border-dashed border-gray-200 dark:border-dark-border rounded-xl">
                                            <p className="text-xs text-gray-500">No recorded purchases for this customer yet.</p>
                                            <Button
                                                variant="primary"
                                                size="sm"
                                                onClick={() => {
                                                    handleStartSaleForCustomer(viewingCustomer);
                                                    setViewingCustomer(null);
                                                }}
                                                className="mt-3"
                                            >
                                                <ShoppingBag className="w-3.5 h-3.5" />
                                                Create First Sale
                                            </Button>
                                        </div>
                                    );
                                }

                                return (
                                    <div className="border border-gray-200 dark:border-dark-border rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                                        <table className="table text-xs">
                                            <thead>
                                                <tr>
                                                    <th>Bill #</th>
                                                    <th>Date & Time</th>
                                                    <th>Payment</th>
                                                    <th>Status</th>
                                                    <th className="text-right">Amount</th>
                                                    <th className="text-right">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {summary.sales.map((sale) => (
                                                    <tr key={sale.id}>
                                                        <td className="font-mono font-semibold">#{sale.billNo}</td>
                                                        <td className="text-gray-500">
                                                            {new Date(sale.createdAt).toLocaleString('en-IN', {
                                                                day: 'numeric',
                                                                month: 'short',
                                                                year: 'numeric',
                                                                hour: '2-digit',
                                                                minute: '2-digit'
                                                            })}
                                                        </td>
                                                        <td>
                                                            <span className="badge badge-info text-[10px]">
                                                                {sale.paymentMethod}
                                                            </span>
                                                        </td>
                                                        <td>
                                                            <span className="badge badge-success text-[10px]">
                                                                {sale.status}
                                                            </span>
                                                        </td>
                                                        <td className="text-right font-bold">
                                                            {formatIndianCurrency(sale.grandTotal)}
                                                        </td>
                                                        <td className="text-right">
                                                            <div className="flex items-center justify-end gap-1">
                                                                <Button
                                                                    variant="secondary"
                                                                    size="sm"
                                                                    onClick={() => handlePrintInvoiceForCustomer(sale)}
                                                                    className="p-1 h-6 w-6 shadow-xs"
                                                                    title="Print Receipt"
                                                                >
                                                                    <Printer className="w-3 h-3" />
                                                                </Button>
                                                                <Button
                                                                    variant="secondary"
                                                                    size="sm"
                                                                    onClick={() => handleMessageInvoiceForCustomer(sale)}
                                                                    className="p-1 h-6 w-6 shadow-xs text-emerald-600 hover:text-emerald-700 hover:border-emerald-300"
                                                                    title="Message Invoice (WhatsApp / SMS)"
                                                                >
                                                                    <MessageSquare className="w-3 h-3" />
                                                                </Button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                );
                            })()}
                        </div>

                        <div className="flex justify-end pt-2">
                            <Button variant="secondary" onClick={() => setViewingCustomer(null)}>
                                Close
                            </Button>
                        </div>
                    </div>
                </Modal>
            )}

            {/* Modal 3: Delete Confirmation Dialog (Strict Rule: Zero native confirm) */}
            <ConfirmDialog
                isOpen={customersToDelete.length > 0}
                onClose={() => setCustomersToDelete([])}
                onConfirm={handleDeleteConfirm}
                title={customersToDelete.length > 1 ? `Delete ${customersToDelete.length} Customers` : 'Delete Customer Profile'}
                message={
                    customersToDelete.length > 1
                        ? `Are you sure you want to remove ${customersToDelete.length} selected customers from your Customer Directory and WhatsApp Marketing list?\n\nPast invoices, revenue totals, and GST history will remain intact.`
                        : `Are you sure you want to delete "${customersToDelete[0]?.name}" from your Customer Directory and WhatsApp Marketing list?\n\nThis permanently removes their contact/GST profile while keeping past invoice history and GST totals intact.`
                }
                confirmText={
                    deleting
                        ? 'Deleting...'
                        : customersToDelete.length > 1
                            ? `Delete ${customersToDelete.length} Customers`
                            : 'Delete Customer'
                }
                variant="danger"
                loading={deleting}
            />

            {/* Modal 4: Store Credit / Credit Notes Overview */}
            <CreditNotesModal
                isOpen={showCreditNotesModal}
                onClose={() => setShowCreditNotesModal(false)}
            />

            {/* Modal 5: Invoice Messaging Dialog */}
            {isCustomerInvoiceModalOpen && customerInvoiceModalSale && (
                <InvoiceMessageModal
                    isOpen={isCustomerInvoiceModalOpen}
                    onClose={() => {
                        setIsCustomerInvoiceModalOpen(false);
                        setCustomerInvoiceModalSale(null);
                    }}
                    sale={customerInvoiceModalSale}
                    onCustomerUpdated={async () => {
                        await loadData(true);
                    }}
                />
            )}

            {/* Modal 6: Link Past Walk-in Bill Modal */}
            {isLinkBillModalOpen && viewingCustomer && (
                <Modal
                    isOpen={isLinkBillModalOpen}
                    onClose={() => {
                        setIsLinkBillModalOpen(false);
                        setLinkBillQuery('');
                        setLinkBillResults([]);
                    }}
                    title={`Link Past Bill to ${viewingCustomer.name}`}
                    size="md"
                >
                    <div className="space-y-4 py-1 text-sm">
                        <div className="bg-indigo-50 dark:bg-indigo-950/40 p-3 rounded-xl border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-900 dark:text-indigo-200">
                            Search for an earlier bill (e.g. a walk-in sale or unassigned invoice) to link to <strong>{viewingCustomer.name}</strong> ({viewingCustomer.phone || 'No phone'}).
                        </div>

                        <div>
                            <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-400 mb-1">
                                Search Bill Number
                            </label>
                            <div className="relative">
                                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                                <input
                                    type="text"
                                    placeholder="Type bill number (e.g. 1042)..."
                                    value={linkBillQuery}
                                    onChange={(e) => handleSearchBillsToLink(e.target.value)}
                                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
                                />
                            </div>
                        </div>

                        {/* Search Results */}
                        <div className="space-y-2">
                            {isSearchingBillsToLink && (
                                <p className="text-xs text-gray-500 italic py-2">Searching bills...</p>
                            )}

                            {!isSearchingBillsToLink && linkBillQuery.trim().length >= 2 && linkBillResults.length === 0 && (
                                <p className="text-xs text-gray-500 italic py-2">No completed bills found matching "{linkBillQuery}".</p>
                            )}

                            {linkBillResults.map((s) => (
                                <div
                                    key={s.id}
                                    className="p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 flex items-center justify-between gap-3 text-xs"
                                >
                                    <div>
                                        <div className="font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                                            <span className="font-mono">#{s.billNo}</span>
                                            <span className="text-gray-500 font-normal">({s.customerName || 'Walk-in'})</span>
                                            {s.customerPhone && <span className="text-gray-400 text-[10px] font-mono">({s.customerPhone})</span>}
                                        </div>
                                        <div className="text-[11px] text-gray-500 mt-0.5">
                                            {formatIndianCurrency(Number(s.grandTotal))} · {s.paymentMethod} · {new Date(s.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                        </div>
                                    </div>

                                    <Button
                                        variant="primary"
                                        size="sm"
                                        disabled={isLinkingBill}
                                        onClick={() => handleConfirmLinkBill(s)}
                                        className="h-8 text-xs font-semibold"
                                    >
                                        <Link className="w-3.5 h-3.5 mr-1" />
                                        <span>Link Bill</span>
                                    </Button>
                                </div>
                            ))}
                        </div>

                        <div className="flex justify-end pt-2 border-t border-gray-200 dark:border-gray-700">
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                    setIsLinkBillModalOpen(false);
                                    setLinkBillQuery('');
                                    setLinkBillResults([]);
                                }}
                            >
                                Close
                            </Button>
                        </div>
                    </div>
                </Modal>
            )}
        </div>
    );
};
export default Customers;
