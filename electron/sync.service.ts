import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { prepareCatalogueSync, acknowledgeCatalogueSync, CATALOGUE_METADATA_VERSION } from './catalogue-sync.service';
import {
    AI_MANAGER_CONFIG_KEY,
    executeManagerAction,
    getStoreManagerReport,
    WHATSAPP_INQUIRY_SIGNALS_KEY,
} from './manager.service';
import { DEFAULT_MANAGER_CONFIG } from '../src/types/manager';

export const AI_MANAGER_PENDING_DIRECTIVES_KEY = 'AI_MANAGER_PENDING_DIRECTIVES';

// We need a local prisma client instance here since we're in the electron process
// Using 'any' to avoid strict type checks against the generated client if paths differ
// In a real app, we'd import the generated client properly
let prisma: any;

// Initializer to inject prisma instance from main.ts
export const setPrismaInstance = (p: any) => {
    prisma = p;
};

class CloudSyncService {
    private apiUrl: string = '';
    private uploadBlocked: boolean = false;
    private uploadBlockReason: string = '';
    private isSyncing: boolean = false;
    private isBulkSyncing: boolean = false;
    private bulkSyncCancelled: boolean = false;
    private realtimeLock: Promise<void> = Promise.resolve();
    private activeCashDrawerSync: Promise<any> | null = null;
    private pendingCashDrawerSync: number = 0;
    private syncSecret: string = process.env.CLOUD_SYNC_SECRET || '';
    private bulkSyncProgress: { total: number; synced: number; percentage: number } | null = null;
    private bulkSyncStatus: {
        running: boolean;
        total: number;
        synced: number;
        percentage: number;
        message: string;
        error?: string;
        cancelled?: boolean;
        completed?: boolean;
        updatedAt?: string;
    } = { running: false, total: 0, synced: 0, percentage: 0, message: '' };

    private withRealtimeLock<T>(fn: () => Promise<T>): Promise<T> {
        const next = this.realtimeLock.then(fn, fn);
        this.realtimeLock = next.then(() => undefined, () => undefined);
        return next;
    }

    async flushPendingOnClose(timeoutMs = 2500) {
        const waitAll = Promise.allSettled([
            this.realtimeLock,
            this.activeCashDrawerSync || Promise.resolve()
        ]);
        await Promise.race([
            waitAll,
            new Promise((resolve) => setTimeout(resolve, timeoutMs))
        ]);
    }

    setApiUrl(url: string) {
        // Demo-mode databases are cloned from a shop/dev database and must stay local.
        this.apiUrl = process.env.ZAIN_POS_DEMO_MODE === '1' ? '' : url;
    }

    setUploadBlocked(blocked: boolean, reason = '') {
        this.uploadBlocked = Boolean(blocked);
        this.uploadBlockReason = blocked ? String(reason || 'Cloud uploads disabled in dev/demo mode.') : '';
    }

    setSyncSecret(secret: string) {
        this.syncSecret = secret.trim();
    }

    setPrismaInstance(p: any) {
        setPrismaInstance(p);
    }

    private getSyncHeaders() {
        if (!this.syncSecret) {
            throw new Error('Cloud sync secret is not configured');
        }

        return {
            'Content-Type': 'application/json',
            'x-sync-secret': this.syncSecret
        };
    }

    getBulkSyncProgress() {
        return this.bulkSyncProgress;
    }

    getBulkSyncStatus() {
        return { ...this.bulkSyncStatus };
    }

    cancelBulkSync() {
        if (!this.isBulkSyncing) {
            return { success: false, message: 'No bulk sync is currently running.' };
        }
        this.bulkSyncCancelled = true;
        this.bulkSyncStatus = {
            ...this.bulkSyncStatus,
            message: 'Cancelling bulk sync after current batch...'
        };
        return { success: true };
    }

    private async postWithRetry(
        url: string,
        data: any,
        config: { headers: any; timeout?: number },
        maxRetries = 2
    ): Promise<any> {
        const sleep = (ms: number) =>
            typeof setTimeout === 'function' ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
        let lastError: any;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            if (this.bulkSyncCancelled) {
                throw new Error('Bulk sync cancelled by user.');
            }
            try {
                return await axios.post(url, data, {
                    ...config,
                    timeout: config.timeout ?? 30000
                });
            } catch (err: any) {
                lastError = err;
                const status = Number(err?.response?.status || 0);
                const permanent = status >= 400 && status < 500 && status !== 429;
                if (permanent || this.bulkSyncCancelled || attempt >= maxRetries) {
                    throw err;
                }
                await sleep(1000 * (attempt + 1));
            }
        }
        throw lastError;
    }

    // Queue a sale for sync (with instant real-time sync)
    async queueSale(sale: any) {
        if (!prisma || this.uploadBlocked) return;
        try {
            // Immediately sync in real-time (serialized so rapid bills never drop)
            await this.syncSaleRealtime(sale);
        } catch (error) {
            console.error('Failed to sync sale in real-time, queuing offline:', error);
            try {
                await prisma.syncQueue.create({
                    data: {
                        action: 'CREATE',
                        model: 'Sale',
                        data: JSON.stringify(sale),
                        status: 'PENDING'
                    }
                });
            } catch (queueError) {
                console.error('Failed to queue sale:', queueError);
            }
        }
    }

    // Real-time sync for immediate upload (serialized via realtimeLock so concurrent sales never skip)
    async syncSaleRealtime(sale: any) {
        if (!this.apiUrl || !prisma || this.uploadBlocked) return;
        return this.withRealtimeLock(async () => {
            try {
                console.log(`⚡ Real-time syncing sale ${sale.billNo}...`);
                await axios.post(`${this.apiUrl}/api/sync/sales`, { sales: [sale] }, {
                    headers: this.getSyncHeaders(),
                    timeout: 10000
                });

                await prisma.sale.update({
                    where: { id: sale.id },
                    data: {
                        isSynced: true,
                        lastSyncedAt: new Date()
                    }
                });

                console.log(`✅ Real-time sync completed for ${sale.billNo}`);
            } catch (error: any) {
                console.error('Real-time sale sync failed:', error.message);
                throw error;
            }
        });
    }

    // Queue an exchange for sync
    async queueExchange(exchange: any) {
        if (!prisma || this.uploadBlocked) return;
        try {
            await this.syncExchangeRealtime(exchange);
        } catch (error) {
            console.error('Failed to sync exchange in real-time, queuing offline:', error);
            try {
                await prisma.syncQueue.create({
                    data: {
                        action: 'CREATE',
                        model: 'Exchange',
                        data: JSON.stringify(exchange),
                        status: 'PENDING'
                    }
                });
            } catch (queueError) {
                console.error('Failed to queue exchange:', queueError);
            }
        }
    }

    async syncExchangeRealtime(exchange: any) {
        if (!this.apiUrl || !prisma || this.uploadBlocked) return;
        try {
            console.log(`⚡ Real-time syncing exchange ${exchange.id}...`);
            await axios.post(`${this.apiUrl}/api/sync/exchanges`, { exchanges: [exchange] }, {
                headers: this.getSyncHeaders(),
                timeout: 10000
            });

            await prisma.exchange.update({
                where: { id: exchange.id },
                data: {
                    isSynced: true,
                    lastSyncedAt: new Date()
                }
            });
            console.log(`✅ Real-time exchange sync completed for ${exchange.id}`);
        } catch (error: any) {
            console.error('Real-time exchange sync failed:', error.message);
            throw error;
        }
    }

    // Queue a refund for sync
    async queueRefund(refund: any) {
        if (!prisma || this.uploadBlocked) return;
        try {
            await this.syncRefundRealtime(refund);
        } catch (error) {
            console.error('Failed to sync refund in real-time, queuing offline:', error);
            try {
                await prisma.syncQueue.create({
                    data: {
                        action: 'CREATE',
                        model: 'Refund',
                        data: JSON.stringify(refund),
                        status: 'PENDING'
                    }
                });
            } catch (queueError) {
                console.error('Failed to queue refund:', queueError);
            }
        }
    }

    async syncRefundRealtime(refund: any) {
        if (!this.apiUrl || !prisma || this.uploadBlocked) return;
        try {
            console.log(`⚡ Real-time syncing refund ${refund.id}...`);
            await axios.post(`${this.apiUrl}/api/sync/refunds`, { refunds: [refund] }, {
                headers: this.getSyncHeaders(),
                timeout: 10000
            });

            await prisma.refund.update({
                where: { id: refund.id },
                data: {
                    isSynced: true,
                    lastSyncedAt: new Date()
                }
            });
            console.log(`✅ Real-time refund sync completed for ${refund.id}`);
        } catch (error: any) {
            console.error('Real-time refund sync failed:', error.message);
            throw error;
        }
    }

    // Handshake: Fetch Cloud State
    async getCloudStatus() {
        if (!this.apiUrl) return null;
        try {
            const res = await axios.get(`${this.apiUrl}/api/sync/status`, {
                headers: this.getSyncHeaders(),
                timeout: 6000
            });
            return res.data;
        } catch (err: any) {
            console.warn('Could not fetch cloud sync status:', err.message);
            return null;
        }
    }

    // Verify candidate sales with cloud
    async verifySales(sales: { id: string; billNo: string; status: string; updatedAt: any; grandTotal?: number; paymentMethod?: string; cashPaid?: number }[]) {
        if (!this.apiUrl) return null;
        try {
            const res = await axios.post(`${this.apiUrl}/api/sync/verify-sales`, { sales }, {
                headers: this.getSyncHeaders(),
                timeout: 8000
            });
            return res.data;
        } catch (err: any) {
            console.warn('Could not verify sales with cloud:', err.message);
            return null;
        }
    }

    // Drain pending offline items across all models (FIFO + retry limit + poison-pill quarantine)
    async drainQueueInternal() {
        if (!prisma || !this.apiUrl || this.uploadBlocked) return;
        try {
            const pending = await prisma.syncQueue.findMany({
                where: { status: 'PENDING' },
                orderBy: { createdAt: 'asc' },
                take: 100,
            });

            if (pending.length === 0) return;

            console.log(`Processing ${pending.length} queued offline records...`);

            const parseQueuedRows = async (rows: any[]) => {
                const parsed: Array<{ row: any; record: any }> = [];
                for (const row of rows) {
                    try {
                        parsed.push({ row, record: JSON.parse(row.data) });
                    } catch {
                        await prisma.syncQueue.update({
                            where: { id: row.id },
                            data: {
                                status: 'QUARANTINED',
                                retryCount: Number(row.retryCount || 0) + 1,
                                error: 'Malformed JSON payload quarantined',
                            },
                        });
                    }
                }
                return parsed;
            };

            const recordFailures = async (rows: any[], err: any, reasonOverride?: string) => {
                const httpStatus = Number(err?.response?.status || 0);
                const permanentRejection = httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429;
                const message = String(reasonOverride || err?.response?.data?.error || err?.message || 'Sync error').slice(0, 350);
                for (const row of rows) {
                    const nextRetry = Number(row.retryCount || 0) + 1;
                    const quarantine = permanentRejection || nextRetry >= 5;
                    await prisma.syncQueue.update({
                        where: { id: row.id },
                        data: {
                            retryCount: nextRetry,
                            status: quarantine ? 'QUARANTINED' : 'PENDING',
                            error: message,
                        },
                    });
                }
            };

            const idsToDelete: string[] = [];

            // 1. Sales batch
            const saleEntries = await parseQueuedRows(pending.filter((i: any) => i.model === 'Sale'));
            if (saleEntries.length > 0) {
                try {
                    const sales = saleEntries.map((e) => e.record);
                    const saleRes = await axios.post(`${this.apiUrl}/api/sync/sales`, { sales }, { headers: this.getSyncHeaders() });
                    const confirmedIds: string[] = Array.isArray(saleRes.data?.syncedIds)
                        ? saleRes.data.syncedIds
                        : sales.map((s: any) => s.id);
                    const confirmedSet = new Set(confirmedIds);

                    if (confirmedIds.length > 0) {
                        await prisma.sale.updateMany({
                            where: { id: { in: confirmedIds } },
                            data: { isSynced: true, lastSyncedAt: new Date() },
                        });
                    }
                    const failedSaleRows: any[] = [];
                    for (const entry of saleEntries) {
                        if (confirmedSet.has(entry.record?.id)) {
                            idsToDelete.push(entry.row.id);
                        } else {
                            failedSaleRows.push(entry.row);
                        }
                    }
                    if (failedSaleRows.length > 0) {
                        await recordFailures(failedSaleRows, null, 'Sale rejected by cloud sync');
                    }
                } catch (saleErr: any) {
                    await recordFailures(saleEntries.map((e) => e.row), saleErr);
                }
            }

            // 2. Exchanges batch
            const exchangeEntries = await parseQueuedRows(pending.filter((i: any) => i.model === 'Exchange'));
            if (exchangeEntries.length > 0) {
                try {
                    const exchanges = exchangeEntries.map((e) => e.record);
                    await axios.post(`${this.apiUrl}/api/sync/exchanges`, { exchanges }, { headers: this.getSyncHeaders() });
                    await prisma.exchange.updateMany({
                        where: { id: { in: exchanges.map((e: any) => e.id) } },
                        data: { isSynced: true, lastSyncedAt: new Date() },
                    });
                    idsToDelete.push(...exchangeEntries.map((e) => e.row.id));
                } catch (exErr: any) {
                    await recordFailures(exchangeEntries.map((e) => e.row), exErr);
                }
            }

            // 3. Refunds batch
            const refundEntries = await parseQueuedRows(pending.filter((i: any) => i.model === 'Refund'));
            if (refundEntries.length > 0) {
                try {
                    const refunds = refundEntries.map((e) => e.record);
                    await axios.post(`${this.apiUrl}/api/sync/refunds`, { refunds }, { headers: this.getSyncHeaders() });
                    await prisma.refund.updateMany({
                        where: { id: { in: refunds.map((r: any) => r.id) } },
                        data: { isSynced: true, lastSyncedAt: new Date() },
                    });
                    idsToDelete.push(...refundEntries.map((e) => e.row.id));
                } catch (refErr: any) {
                    await recordFailures(refundEntries.map((e) => e.row), refErr);
                }
            }

            // Delete any other unknown/legacy completed queue models only if verified empty; keep unhandled models from spinning silently
            if (idsToDelete.length > 0) {
                await prisma.syncQueue.deleteMany({
                    where: { id: { in: idsToDelete } },
                });
            }
            console.log(`✅ Drained ${idsToDelete.length} offline queued record(s).`);

            if (this.pendingCashDrawerSync > 0) {
                const retryLimit = this.pendingCashDrawerSync;
                this.pendingCashDrawerSync = 0;
                await this.syncCashDrawer(retryLimit);
            }
        } catch (error: any) {
            console.error('Drain queue error:', error.message);
        }
    }

    // Process the Sync Queue (background interval worker)
    async processQueue() {
        if (this.isSyncing || this.isBulkSyncing || !this.apiUrl || !prisma) return;
        this.isSyncing = true;
        try {
            await this.drainQueueInternal();
            if (this.pendingCashDrawerSync > 0) {
                const retryLimit = this.pendingCashDrawerSync;
                this.pendingCashDrawerSync = 0;
                await this.syncCashDrawer(retryLimit);
            }
        } finally {
            this.isSyncing = false;
        }
    }

    // Smart Verification & Delta Sync (Main sync function)
    async verifyAndSync() {
        if (!this.apiUrl || !prisma) {
            return { success: false, error: 'Cloud API URL is not configured in Settings.' };
        }
        if (this.isBulkSyncing) {
            return { success: false, error: 'Initial bulk sync is currently in progress.' };
        }
        if (this.isSyncing) {
            return { success: false, error: 'Sync already in progress.' };
        }

        this.isSyncing = true;
        try {
            console.log('⚡ [Smart Sync] Starting verification and delta sync...');

            // 1. Flush offline queue first
            await this.drainQueueInternal();

            // 2. Fetch cloud status
            const cloudStatus = await this.getCloudStatus();
            console.log('⚡ [Smart Sync] Cloud Status:', cloudStatus ? 'Online' : 'Offline / Unavailable');

            // 2b. Pull & apply pending mobile directives BEFORE product sync so updated prices/status push immediately
            await this.pullAndApplyManagerDirectives({ allowManualApply: false }).catch((dirErr: any) =>
                console.warn('⚡ [Smart Sync] Directive pull skipped:', dirErr?.message || dirErr)
            );

            let salesCount = 0;
            let productsCount = 0;
            let customersCount = 0;
            let exchangesCount = 0;
            let refundsCount = 0;
            let cataloguePending = 0;
            const stepErrors: string[] = [];

            // 3. Delta Sync: Products (includes variants updated by applied directives in step 2b)
            try {
                const pushed = await this.pushUnsyncedProducts(cloudStatus);
                cataloguePending += pushed.cataloguePending;
                productsCount += pushed.productsCount;
            } catch (prodErr: any) {
                console.warn('⚡ [Smart Sync] Product sync step warning:', prodErr?.message || prodErr);
                stepErrors.push(prodErr?.message || 'Product sync failed');
            }

            // 3b. Delta Sync: Customers
            try {
                customersCount += await this.syncCustomersDelta();
            } catch (custErr: any) {
                console.warn('⚡ [Smart Sync] Customer sync step warning:', custErr?.message || custErr);
                stepErrors.push(custErr?.message || 'Customer sync failed');
            }

            // 4. Delta Sync: Sales & Voids (verifying status, totals, and cash split against cloud)
            try {
                const unsyncedSales = await prisma.sale.findMany({
                    where: { isSynced: false },
                    include: {
                        items: true,
                        payments: true,
                        user: { select: { id: true, username: true, name: true, role: true, isActive: true } }
                    },
                    take: 100,
                    orderBy: { createdAt: 'asc' }
                });

                const salesToSyncMap = new Map<string, any>(unsyncedSales.map((s: any) => [s.id, s]));

                const candidateSalesRaw = await prisma.sale.findMany({
                    select: {
                        id: true,
                        billNo: true,
                        status: true,
                        updatedAt: true,
                        grandTotal: true,
                        paymentMethod: true,
                        paidAmount: true,
                        remarks: true,
                        payments: { select: { paymentMode: true, amount: true } }
                    },
                    orderBy: { createdAt: 'desc' },
                    take: 50
                });

                const computeLocalCashPaid = (s: any): number => {
                    const payments = Array.isArray(s.payments) ? s.payments : [];
                    if (payments.length > 0) {
                        return Math.round((payments
                            .filter((p: any) => String(p.paymentMode || '').toUpperCase() === 'CASH')
                            .reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0) + Number.EPSILON) * 100) / 100;
                    }
                    if (String(s.paymentMethod || '').toUpperCase() !== 'CASH') return 0;
                    const isReplacement = String(s.remarks || '').includes('Replacement sale for Invoice');
                    const raw = isReplacement ? Math.max(0, Number(s.paidAmount || 0)) : Number(s.grandTotal || 0);
                    return Math.round((raw + Number.EPSILON) * 100) / 100;
                };

                const candidateSales = candidateSalesRaw.map((s: any) => ({
                    id: s.id,
                    billNo: s.billNo,
                    status: s.status,
                    updatedAt: s.updatedAt,
                    grandTotal: s.grandTotal,
                    paymentMethod: s.paymentMethod,
                    cashPaid: computeLocalCashPaid(s)
                }));

                if (candidateSales.length > 0) {
                    const verification = await this.verifySales(candidateSales);
                    if (verification?.success) {
                        const idsToFetch = [
                            ...(verification.missingIds || []),
                            ...(verification.statusMismatchIds || [])
                        ].filter((id: string) => !salesToSyncMap.has(id));

                        if (idsToFetch.length > 0) {
                            console.log(`⚡ [Smart Sync] Cloud verification identified ${idsToFetch.length} missing/mismatched sales.`);
                            const fullSales = await prisma.sale.findMany({
                                where: { id: { in: idsToFetch } },
                                include: {
                                    items: true,
                                    payments: true,
                                    user: { select: { id: true, username: true, name: true, role: true, isActive: true } }
                                }
                            });
                            for (const s of fullSales) {
                                salesToSyncMap.set(s.id, s);
                            }
                        }
                    }
                }

                const finalSalesToSync = Array.from(salesToSyncMap.values());
                if (finalSalesToSync.length > 0) {
                    console.log(`⚡ [Smart Sync] Syncing ${finalSalesToSync.length} sales/voids...`);
                    const saleRes = await axios.post(`${this.apiUrl}/api/sync/sales`, { sales: finalSalesToSync }, {
                        headers: this.getSyncHeaders()
                    });

                    const syncedIds: string[] = Array.isArray(saleRes.data?.syncedIds)
                        ? saleRes.data.syncedIds
                        : finalSalesToSync.map((s: any) => s.id);

                    if (syncedIds.length > 0) {
                        await prisma.sale.updateMany({
                            where: { id: { in: syncedIds } },
                            data: { isSynced: true, lastSyncedAt: new Date() }
                        });
                        salesCount += syncedIds.length;
                    }
                    if (Array.isArray(saleRes.data?.failed) && saleRes.data.failed.length > 0) {
                        stepErrors.push(`${saleRes.data.failed.length} sale(s) could not be synced`);
                    }
                }
            } catch (saleStepErr: any) {
                console.warn('⚡ [Smart Sync] Sales sync step warning:', saleStepErr?.message || saleStepErr);
                stepErrors.push(saleStepErr?.message || 'Sales sync failed');
            }

            // 5. Delta Sync: Exchanges
            try {
                const unsyncedExchanges = await prisma.exchange.findMany({
                    where: { isSynced: false },
                    include: { items: true, payments: true },
                    take: 50
                });

                if (unsyncedExchanges.length > 0) {
                    console.log(`⚡ [Smart Sync] Syncing ${unsyncedExchanges.length} exchanges...`);
                    await axios.post(`${this.apiUrl}/api/sync/exchanges`, { exchanges: unsyncedExchanges }, {
                        headers: this.getSyncHeaders()
                    });

                    const exIds = unsyncedExchanges.map((e: any) => e.id);
                    await prisma.exchange.updateMany({
                        where: { id: { in: exIds } },
                        data: { isSynced: true, lastSyncedAt: new Date() }
                    });
                    exchangesCount += unsyncedExchanges.length;
                }
            } catch (exErr: any) {
                console.warn('⚡ [Smart Sync] Exchange sync step warning:', exErr?.message || exErr);
                stepErrors.push(exErr?.message || 'Exchange sync failed');
            }

            // 6. Delta Sync: Refunds
            try {
                const unsyncedRefunds = await prisma.refund.findMany({
                    where: { isSynced: false },
                    include: { items: true, payments: true },
                    take: 50
                });

                if (unsyncedRefunds.length > 0) {
                    console.log(`⚡ [Smart Sync] Syncing ${unsyncedRefunds.length} refunds...`);
                    await axios.post(`${this.apiUrl}/api/sync/refunds`, { refunds: unsyncedRefunds }, {
                        headers: this.getSyncHeaders()
                    });

                    const refIds = unsyncedRefunds.map((r: any) => r.id);
                    await prisma.refund.updateMany({
                        where: { id: { in: refIds } },
                        data: { isSynced: true, lastSyncedAt: new Date() }
                    });
                    refundsCount += unsyncedRefunds.length;
                }
            } catch (refErr: any) {
                console.warn('⚡ [Smart Sync] Refund sync step warning:', refErr?.message || refErr);
                stepErrors.push(refErr?.message || 'Refund sync failed');
            }

            // 7. Delta Sync: Cash Registers & Drawer Transactions
            await this.syncCashDrawer(120).catch((err: any) =>
                console.warn('Cash drawer sync skipped:', err?.message || err)
            );

            // 8. Delta Sync: Unsynced Audit Logs
            await this.syncAuditDelta().catch((err: any) =>
                console.warn('Audit log sync skipped:', err?.message || err)
            );

            // 9. Push fresh Store Manager Snapshot & Retail Operations (after directives + product/sales deltas)
            await this.pushManagerSnapshotAndOperations().catch((err: any) =>
                console.warn('AI Manager snapshot sync skipped:', err?.message || err)
            );

            const totalSynced = salesCount + productsCount + customersCount + exchangesCount + refundsCount;
            const baseMessage = totalSynced === 0
                ? 'All data is fully synchronized with cloud.'
                : `Synced: ${salesCount} sales/voids, ${productsCount} products, ${customersCount} customers, ${exchangesCount} exchanges, ${refundsCount} refunds.`;
            const message = cataloguePending > 0
                ? `Sales sync completed. ${cataloguePending} catalogue products remain safely on this PC pending a compatible cloud catalogue update.`
                : stepErrors.length > 0
                    ? `${baseMessage} Warning: ${stepErrors[0]}`
                    : baseMessage;

            console.log(`✅ [Smart Sync] Finished. ${message}`);
            if (stepErrors.length > 0) {
                return {
                    success: false as const,
                    error: stepErrors[0],
                    message,
                    salesSynced: salesCount,
                    productsSynced: productsCount,
                    customersSynced: customersCount,
                    exchangesSynced: exchangesCount,
                    refundsSynced: refundsCount,
                    cataloguePending
                };
            }
            return {
                success: true as const,
                message,
                salesSynced: salesCount,
                productsSynced: productsCount,
                customersSynced: customersCount,
                exchangesSynced: exchangesCount,
                refundsSynced: refundsCount,
                cataloguePending
            };
        } catch (error: any) {
            console.error('[Smart Sync] Error during sync:', error.message);
            return { success: false as const, error: error.message };
        } finally {
            this.isSyncing = false;
        }
    }

    private customerSyncPromise: Promise<number> | null = null;

    // Fast Delta Sync for Customers (used on customer create/update and inside verifyAndSync)
    async syncCustomersDelta(): Promise<number> {
        if (!this.apiUrl || !prisma || this.uploadBlocked) return 0;
        if (this.customerSyncPromise) return this.customerSyncPromise;

        this.customerSyncPromise = (async () => {
            const customers = await prisma.customer.findMany({
                where: { isSynced: false }
            });
            if (customers.length === 0) return 0;

            const syncStartAt = new Date();
            const res = await axios.post(`${this.apiUrl}/api/sync/customers`, { customers }, {
                headers: this.getSyncHeaders(),
                timeout: 15000
            });
            if (res.data?.success === false) return 0;

            const acknowledgedIds: string[] = Array.isArray(res.data?.syncedIds)
                ? res.data.syncedIds
                : customers.map((c: any) => c.id);

            if (acknowledgedIds.length > 0) {
                await prisma.customer.updateMany({
                    where: {
                        id: { in: acknowledgedIds },
                        updatedAt: { lte: syncStartAt }
                    },
                    data: { isSynced: true, lastSyncedAt: new Date() }
                });
            }

            return acknowledgedIds.length;
        })().finally(() => {
            this.customerSyncPromise = null;
        });

        return this.customerSyncPromise;
    }

    // Legacy/Manual Sync methods
    async syncSales(sales: any[]) {
        if (!this.apiUrl) return;
        try {
            console.log(`Bulk syncing ${sales.length} sales...`);
            await axios.post(`${this.apiUrl}/api/sync/sales`, { sales }, {
                headers: this.getSyncHeaders()
            });
            return { success: true };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }

    private async enrichVariantsForCloud(products: any[]): Promise<any[]> {
        if (!prisma || !products.length) return products;
        try {
            const tables: any[] = await prisma.$queryRawUnsafe(
                `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('StockVariantTracking','StockCostLot','PurchaseReceiptLine','PurchaseInvoice')`
            );
            const tableSet = new Set(tables.map((t: any) => String(t.name)));
            const hasTracking = tableSet.has('StockVariantTracking');
            const hasLots = tableSet.has('StockCostLot');
            const hasPurchases = tableSet.has('PurchaseReceiptLine') && tableSet.has('PurchaseInvoice');
            if (!hasTracking && !hasLots && !hasPurchases) return products;

            const variantIds = products.flatMap((p: any) => (p.variants || []).map((v: any) => v.id)).filter(Boolean);
            if (!variantIds.length) return products;

            const placeholders = variantIds.map(() => '?').join(',');
            const trackedSet = new Set<string>();
            if (hasTracking) {
                const trackedRows: any[] = await prisma.$queryRawUnsafe(
                    `SELECT variantId FROM StockVariantTracking WHERE variantId IN (${placeholders})`,
                    ...variantIds
                );
                for (const r of trackedRows) trackedSet.add(String(r.variantId));
            }

            const knownFifoSet = new Set<string>();
            if (hasLots) {
                const lotRows: any[] = await prisma.$queryRawUnsafe(
                    `SELECT variantId, SUM(remainingQuantity) AS remQty, COUNT(CASE WHEN remainingCostPaise IS NULL THEN 1 END) AS unknownLots
                     FROM StockCostLot WHERE variantId IN (${placeholders}) AND remainingQuantity > 0 GROUP BY variantId`,
                    ...variantIds
                );
                for (const r of lotRows) {
                    if (Number(r.remQty || 0) > 0 && Number(r.unknownLots || 0) === 0) {
                        knownFifoSet.add(String(r.variantId));
                    }
                }
            }

            const lastPurchaseMap = new Map<string, { supplier: string; unitCostRupees: number; date: string }>();
            if (hasPurchases) {
                const purRows: any[] = await prisma.$queryRawUnsafe(
                    `SELECT prl.variantId, prl.unitCostPaise, prl.landedTotalPaise, prl.quantity, pi.supplier, pi.invoiceDate
                     FROM PurchaseReceiptLine prl JOIN PurchaseInvoice pi ON pi.id = prl.purchaseId
                     WHERE prl.variantId IN (${placeholders})
                     ORDER BY pi.invoiceDate DESC, pi.createdAt DESC`,
                    ...variantIds
                );
                for (const r of purRows) {
                    const vid = String(r.variantId);
                    if (!lastPurchaseMap.has(vid)) {
                        const qty = Math.max(1, Number(r.quantity || 1));
                        const landedTotal = Number(r.landedTotalPaise || 0);
                        const unitPaise = landedTotal > 0 ? Math.round(landedTotal / qty) : Number(r.unitCostPaise || 0);
                        lastPurchaseMap.set(vid, {
                            supplier: String(r.supplier || ''),
                            unitCostRupees: Math.round(unitPaise) / 100,
                            date: String(r.invoiceDate || ''),
                        });
                    }
                }
            }

            return products.map((p: any) => ({
                ...p,
                variants: (p.variants || []).map((v: any) => {
                    const lp = lastPurchaseMap.get(v.id);
                    const hasVerifiedCost = knownFifoSet.has(v.id) || Boolean(lp && lp.unitCostRupees > 0);
                    const costConfidence = hasVerifiedCost
                        ? 'VERIFIED'
                        : Number(v.costPrice || 0) > 0
                            ? 'ESTIMATED'
                            : 'UNKNOWN';
                    return {
                        ...v,
                        ...(hasTracking ? { isTracked: trackedSet.has(v.id) } : {}),
                        costConfidence,
                        ...(lp
                            ? {
                                lastSupplierName: lp.supplier || null,
                                lastPurchaseUnitCost: lp.unitCostRupees,
                                lastPurchasedAt: lp.date ? `${lp.date}T00:00:00.000Z` : null,
                            }
                            : {}),
                    };
                }),
            }));
        } catch {
            return products;
        }
    }

    async syncInventory(products: any[], knownCloudStatus?: any): Promise<any> {
        if (!this.apiUrl || !prisma || this.uploadBlocked) return { success: false, error: this.uploadBlockReason || 'Cloud sync is not configured.', syncedProducts: [], pendingProducts: products };
        try {
            const cloudStatus = knownCloudStatus === undefined ? await this.getCloudStatus() : knownCloudStatus;
            const enrichedInput = await this.enrichVariantsForCloud(products);
            const batch = await prepareCatalogueSync(prisma, enrichedInput, cloudStatus);
            if (batch.ready.length > 0) {
                const response = await this.postWithRetry(`${this.apiUrl}/api/sync/inventory`, {
                    products: batch.ready,
                    ...(batch.supportsMetadata ? { catalogueMetadataVersion: CATALOGUE_METADATA_VERSION } : {}),
                }, { headers: this.getSyncHeaders(), timeout: 30000 });
                if (response.data?.success === false) throw new Error(response.data.error || 'Cloud rejected inventory sync.');
                if (batch.supportsMetadata && Number(response.data?.catalogueMetadataVersion || 0) < CATALOGUE_METADATA_VERSION) {
                    throw new Error('Cloud did not acknowledge catalogue metadata; records remain pending.');
                }
            }
            return { success: true, syncedProducts: batch.ready, pendingProducts: batch.pending };
        } catch (error: any) {
            return { success: false, error: error.message, syncedProducts: [], pendingProducts: products };
        }
    }

    async syncSettings(settings: any[]) {
        if (!this.apiUrl) return;
        try {
            console.log(`Syncing ${settings.length} settings to cloud...`);
            await axios.post(`${this.apiUrl}/api/sync/settings`, { settings }, {
                headers: this.getSyncHeaders()
            });
            return { success: true };
        } catch (error: any) {
            console.error('Settings sync failed:', error.message);
            return { success: false, error: error.message };
        }
    }

    async syncUsers(users: any[]) {
        if (!this.apiUrl) return;
        try {
            console.log(`Syncing ${users.length} users to cloud...`);
            await axios.post(`${this.apiUrl}/api/sync/users`, { users }, {
                headers: this.getSyncHeaders()
            });
            return { success: true };
        } catch (error: any) {
            console.error('Users sync failed:', error.message);
            return { success: false, error: error?.response?.data?.error || error.message };
        }
    }

    async syncAuditLogs(logs: any[]) {
        if (!this.apiUrl || !Array.isArray(logs) || logs.length === 0) {
            return { success: true, count: 0 };
        }
        if (this.uploadBlocked) {
            return { success: false, blocked: true, error: this.uploadBlockReason || 'Cloud uploads disabled in dev/demo mode.' };
        }
        try {
            await this.postWithRetry(`${this.apiUrl}/api/sync/audit`, { logs }, {
                headers: this.getSyncHeaders(),
                timeout: 15000
            });
            const syncedIds = logs.map((l: any) => l?.id).filter(Boolean);
            if (syncedIds.length > 0 && prisma?.auditLog && typeof prisma.auditLog.updateMany === 'function') {
                await prisma.auditLog.updateMany({
                    where: { id: { in: syncedIds } },
                    data: { isSynced: true, lastSyncedAt: new Date() }
                }).catch(() => {});
            }
            return { success: true, count: syncedIds.length };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }

    async syncAuditDelta(batchSize = 250): Promise<number> {
        if (!this.apiUrl || !prisma || this.uploadBlocked) return 0;
        if (!prisma?.auditLog || typeof prisma.auditLog.findMany !== 'function') return 0;

        let totalSynced = 0;
        let cursor: { at: Date; id: string } | null = null;

        while (true) {
            const cursorWhere: any = cursor
                ? {
                    OR: [
                        { createdAt: { gt: cursor.at } },
                        { AND: [{ createdAt: cursor.at }, { id: { gt: cursor.id } }] }
                    ]
                }
                : {};

            const logs = await prisma.auditLog.findMany({
                where: {
                    isSynced: false,
                    ...cursorWhere
                },
                include: {
                    user: {
                        select: {
                            id: true,
                            username: true,
                            name: true,
                            role: true,
                            isActive: true
                        }
                    }
                },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                take: batchSize
            });

            if (!logs || logs.length === 0) break;

            const result = await this.syncAuditLogs(logs);
            if (!result?.success) {
                throw new Error(result?.error || 'Audit delta sync failed');
            }

            const last = logs[logs.length - 1];
            cursor = {
                at: last.createdAt instanceof Date ? last.createdAt : new Date(last.createdAt),
                id: last.id
            };
            totalSynced += logs.length;
            if (logs.length < batchSize) break;
        }

        return totalSynced;
    }

    private async pushUnsyncedProducts(knownCloudStatus?: any) {
        let productsCount = 0;
        let cataloguePending = 0;
        const cloudStatus = knownCloudStatus === undefined ? await this.getCloudStatus() : knownCloudStatus;
        let productCursor: string | undefined;
        while (true) {
            const unsyncedProducts = await prisma.product.findMany({
                where: {
                    OR: [{ isSynced: false }, { variants: { some: { isSynced: false } } }],
                    ...(productCursor ? { id: { gt: productCursor } } : {}),
                },
                include: { category: true, variants: true },
                orderBy: { id: 'asc' },
                take: 100,
            });
            if (unsyncedProducts.length === 0) break;
            productCursor = unsyncedProducts[unsyncedProducts.length - 1].id;
            console.log(`⚡ [Smart Sync] Syncing ${unsyncedProducts.length} unsynced products...`);
            const inventoryResult = await this.syncInventory(unsyncedProducts, cloudStatus);
            if (!inventoryResult.success) throw new Error(inventoryResult.error);
            await acknowledgeCatalogueSync(prisma, inventoryResult.syncedProducts);
            cataloguePending += inventoryResult.pendingProducts.length;
            productsCount += inventoryResult.syncedProducts.length;
        }
        return { productsCount, cataloguePending };
    }

    async pullAndApplyManagerDirectives(options: { allowManualApply?: boolean } = {}) {
        if (!this.apiUrl || !prisma || !this.syncSecret || this.uploadBlocked) {
            return { success: false, appliedDirectives: 0, deferredDirectives: 0, error: this.uploadBlockReason || 'Sync not configured' };
        }

        let appliedDirectives = 0;
        let deferredDirectives = 0;
        const headers = this.getSyncHeaders();

        try {
            const pullRes = await axios.get(`${this.apiUrl}/api/sync/manager-directives`, {
                headers,
                timeout: 15000,
            });
            const directives = Array.isArray(pullRes.data?.directives) ? pullRes.data.directives : [];
            const inquirySignals = Array.isArray(pullRes.data?.inquirySignals) ? pullRes.data.inquirySignals : [];

            if (inquirySignals.length > 0) {
                await prisma.setting.upsert({
                    where: { key: WHATSAPP_INQUIRY_SIGNALS_KEY },
                    update: { value: JSON.stringify(inquirySignals.slice(0, 60)) },
                    create: { key: WHATSAPP_INQUIRY_SIGNALS_KEY, value: JSON.stringify(inquirySignals.slice(0, 60)) },
                });
            }

            let localAutoApply = Boolean(DEFAULT_MANAGER_CONFIG.autoApplyMobileDirectives);
            try {
                const cfgRow = await prisma.setting.findUnique({ where: { key: AI_MANAGER_CONFIG_KEY } });
                if (cfgRow?.value) {
                    const parsedCfg = JSON.parse(cfgRow.value);
                    if (typeof parsedCfg.autoApplyMobileDirectives === 'boolean') {
                        localAutoApply = parsedCfg.autoApplyMobileDirectives;
                    }
                }
            } catch { }

            const shouldAutoApply = Boolean(options.allowManualApply || localAutoApply);
            if (!shouldAutoApply) {
                await prisma.setting.upsert({
                    where: { key: AI_MANAGER_PENDING_DIRECTIVES_KEY },
                    update: { value: JSON.stringify(directives) },
                    create: { key: AI_MANAGER_PENDING_DIRECTIVES_KEY, value: JSON.stringify(directives) },
                });
                deferredDirectives = directives.length;
                return { success: true, appliedDirectives: 0, deferredDirectives };
            }

            await prisma.setting
                .upsert({
                    where: { key: AI_MANAGER_PENDING_DIRECTIVES_KEY },
                    update: { value: JSON.stringify([]) },
                    create: { key: AI_MANAGER_PENDING_DIRECTIVES_KEY, value: JSON.stringify([]) },
                })
                .catch(() => undefined);

            const acks: Array<{ id: string; status: 'APPLIED' | 'FAILED'; retryable?: boolean; error?: string }> = [];
            for (const d of directives) {
                try {
                    const actor = d.requestedById
                        ? await prisma.user.findUnique({ where: { id: d.requestedById } })
                        : null;
                    if (!actor || !actor.isActive) {
                        acks.push({ id: d.id, status: 'FAILED', retryable: false, error: 'Requesting user is unavailable on shop PC.' });
                        continue;
                    }
                    const payload = typeof d.payloadJson === 'string' ? JSON.parse(d.payloadJson) : d.payload;
                    let precondition: any = undefined;
                    if (typeof d.preconditionJson === 'string' && d.preconditionJson.trim()) {
                        try {
                            precondition = JSON.parse(d.preconditionJson);
                        } catch { }
                    }
                    await executeManagerAction(
                        prisma,
                        {
                            ...payload,
                            directiveId: d.id,
                            operationId: d.operationId || payload?.operationId || d.id,
                            precondition,
                        },
                        actor
                    );
                    acks.push({ id: d.id, status: 'APPLIED' });
                    appliedDirectives++;
                } catch (err: any) {
                    const msg = String(err?.message || 'Failed to apply on PC');
                    const isTerminal =
                        Boolean(err?.isTerminal) ||
                        /permission|unavailable|missing|inactive|exceed MRP|safe floor|Precondition|already/i.test(msg);
                    acks.push({
                        id: d.id,
                        status: 'FAILED',
                        retryable: !isTerminal,
                        error: msg,
                    });
                }
            }

            if (acks.length > 0) {
                await axios.post(
                    `${this.apiUrl}/api/sync/manager-directives/ack`,
                    { results: acks },
                    { headers, timeout: 15000 }
                );
            }
            return { success: true, appliedDirectives, deferredDirectives };
        } catch (err: any) {
            console.warn('Pull manager directives skipped:', err?.message || err);
            return { success: false, appliedDirectives, deferredDirectives, error: err?.message || 'Directive pull failed' };
        }
    }

    async pushManagerSnapshotAndOperations() {
        if (!this.apiUrl || !prisma || !this.syncSecret || this.uploadBlocked) {
            return { success: false, error: this.uploadBlockReason || 'Sync not configured' };
        }
        const headers = this.getSyncHeaders();

        const adminActor = await prisma.user.findFirst({
            where: { role: 'ADMIN', isActive: true },
            orderBy: { createdAt: 'asc' },
        });
        if (adminActor) {
            const report = await getStoreManagerReport(prisma, adminActor);
            await axios.post(
                `${this.apiUrl}/api/sync/manager-snapshot`,
                {
                    sourceBasis: report.sourceBasis,
                    throughDate: report.throughDate,
                    generatedAt: report.generatedAt,
                    report,
                },
                {
                    headers,
                    timeout: 20000,
                }
            );
        }

        await this.syncOperationsToCloud().catch((err: any) =>
            console.warn('Operations sync skipped:', err?.message || err)
        );
        return { success: true };
    }

    async syncManagerSnapshotAndDirectives(options: { allowManualApply?: boolean } = {}) {
        if (!this.apiUrl || !prisma || !this.syncSecret || this.uploadBlocked) {
            return { success: false, appliedDirectives: 0, deferredDirectives: 0, error: this.uploadBlockReason || 'Sync not configured' };
        }

        const pulled = await this.pullAndApplyManagerDirectives(options);
        if (pulled.appliedDirectives > 0) {
            await this.pushUnsyncedProducts().catch((err: any) =>
                console.warn('Post-directive variant push warning:', err?.message || err)
            );
        }
        await this.pushManagerSnapshotAndOperations();

        return {
            success: true,
            appliedDirectives: pulled.appliedDirectives,
            deferredDirectives: pulled.deferredDirectives,
        };
    }

    async syncOperationsToCloud() {
        if (!this.apiUrl || !prisma || !this.syncSecret || this.uploadBlocked) {
            return { success: false, error: this.uploadBlockReason || 'Sync not configured' };
        }
        const headers = this.getSyncHeaders();
        const tables: any[] = await prisma.$queryRawUnsafe(
            `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('Supplier','PurchaseInvoice','PurchaseReceiptLine','PurchaseAdjustment','PurchasePayment','PurchaseTaxLine','ShopExpense','CreditNote')`
        );
        const tableSet = new Set(tables.map((t: any) => String(t.name)));
        const suppliers = tableSet.has('Supplier')
            ? await prisma.$queryRawUnsafe(`SELECT * FROM Supplier ORDER BY name ASC LIMIT 200`)
            : [];
        let purchases: any[] = [];
        if (tableSet.has('PurchaseInvoice')) {
            const adjJoin = tableSet.has('PurchaseAdjustment')
                ? `COALESCE((SELECT SUM(creditPaise) FROM PurchaseAdjustment WHERE purchaseId=i.id), 0)`
                : '0';
            const cancelCheck = tableSet.has('PurchaseAdjustment')
                ? `CASE WHEN EXISTS(SELECT 1 FROM PurchaseAdjustment WHERE purchaseId=i.id AND kind='CANCEL') THEN 'CANCELLED' ELSE 'ACTIVE' END`
                : `'ACTIVE'`;
            const payJoin = tableSet.has('PurchasePayment')
                ? `COALESCE((SELECT SUM(amountPaise) FROM PurchasePayment WHERE purchaseId=i.id), 0)`
                : '0';
            const invRows: any[] = await prisma.$queryRawUnsafe(
                `SELECT i.*, (${adjJoin}) AS creditPaise, (${payJoin}) AS paidPaise, (${cancelCheck}) AS status
                 FROM PurchaseInvoice i ORDER BY i.invoiceDate DESC, i.createdAt DESC LIMIT 80`
            );
            const invIds = invRows.map((r: any) => r.id);
            const linesByPurchase = new Map<string, any[]>();
            if (invIds.length && tableSet.has('PurchaseReceiptLine')) {
                const placeholders = invIds.map(() => '?').join(',');
                const hsnCol = tableSet.has('PurchaseTaxLine') ? `, ptl.hsn` : `, NULL AS hsn`;
                const hsnJoin = tableSet.has('PurchaseTaxLine') ? `LEFT JOIN PurchaseTaxLine ptl ON ptl.lineId = prl.id` : ``;
                const allLines: any[] = await prisma.$queryRawUnsafe(
                    `SELECT prl.* ${hsnCol} FROM PurchaseReceiptLine prl ${hsnJoin} WHERE prl.purchaseId IN (${placeholders})`,
                    ...invIds
                );
                for (const l of allLines) {
                    const pid = String(l.purchaseId);
                    const arr = linesByPurchase.get(pid) || [];
                    arr.push({
                        id: String(l.id),
                        variantId: String(l.variantId),
                        productName: String(l.name || 'Item'),
                        barcode: String(l.barcode || ''),
                        size: l.size ? String(l.size) : null,
                        quantity: Number(l.quantity || 0),
                        unitCostPaise: Number(l.unitCostPaise || 0),
                        landedTotalPaise: Number(l.landedTotalPaise || 0),
                        sellingPricePaise: Number(l.sellingPricePaise || 0),
                        mrpPaise: Number(l.mrpPaise || 0),
                        hsn: l.hsn ? String(l.hsn) : null,
                    });
                    linesByPurchase.set(pid, arr);
                }
            }
            purchases = invRows.map((i: any) => {
                const netTotal = Math.max(0, Number(i.totalPaise || 0) - Number(i.creditPaise || 0));
                const paid = Math.max(0, Number(i.paidPaise || 0));
                const lines = linesByPurchase.get(String(i.id)) || [];
                return {
                    id: String(i.id),
                    supplierName: String(i.supplier || ''),
                    supplierKey: String(i.supplierKey || ''),
                    invoiceNumber: String(i.invoiceNumber || ''),
                    invoiceDate: String(i.invoiceDate || ''),
                    batchName: i.batchName ? String(i.batchName) : null,
                    discountPaise: Number(i.discountPaise || 0),
                    chargesPaise: Number(i.chargesPaise || 0),
                    totalPaise: netTotal,
                    paidPaise: paid,
                    duePaise: Math.max(0, netTotal - paid),
                    status: String(i.status || 'ACTIVE'),
                    lineCount: lines.length,
                    totalUnits: lines.reduce((sum, l) => sum + Number(l.quantity || 0), 0),
                    lines,
                };
            });
        }
        const expenses = tableSet.has('ShopExpense')
            ? (await prisma.$queryRawUnsafe(`SELECT id, expenseDate, category, amountPaise, note, paymentSource, status FROM ShopExpense ORDER BY expenseDate DESC, createdAt DESC LIMIT 120`)).map((e: any) => ({
                id: String(e.id),
                expenseDate: String(e.expenseDate || ''),
                category: String(e.category || 'OTHER'),
                amountPaise: Number(e.amountPaise || 0),
                note: String(e.note || ''),
                paymentSource: String(e.paymentSource || 'CASH_DRAWER'),
                status: String(e.status || 'ACTIVE'),
            }))
            : [];
        const creditNotes = tableSet.has('CreditNote')
            ? (await prisma.$queryRawUnsafe(`SELECT id, code, customerName, customerPhone, originalBillNo, amountPaise, remainingPaise, reason, status, createdAt FROM CreditNote ORDER BY createdAt DESC LIMIT 120`)).map((c: any) => {
                const digits = String(c.customerPhone || '').replace(/\D+/g, '');
                const customerPhoneMasked = !digits ? null : digits.length < 4 ? '****' : `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
                return {
                    id: String(c.id),
                    code: String(c.code),
                    customerName: c.customerName ? String(c.customerName) : null,
                    customerPhoneMasked,
                    originalBillNo: c.originalBillNo ? String(c.originalBillNo) : null,
                    amountPaise: Number(c.amountPaise || 0),
                    remainingPaise: Number(c.remainingPaise || 0),
                    reason: c.reason ? String(c.reason) : null,
                    status: String(c.status || 'ACTIVE'),
                    createdAt: String(c.createdAt || ''),
                };
            })
            : [];

        const res = await axios.post(
            `${this.apiUrl}/api/sync/operations`,
            { suppliers, purchases, expenses, creditNotes },
            { headers, timeout: 20000 }
        );
        return { success: true, ...(res.data || {}) };
    }

    async syncCashDrawer(limit = 60) {
        if (!this.apiUrl || !prisma || this.uploadBlocked) {
            if (!this.uploadBlocked) {
                this.pendingCashDrawerSync = Math.max(this.pendingCashDrawerSync, limit);
            }
            return { success: false, error: this.uploadBlockReason || 'Sync not configured' };
        }

        const runSync = async () => {
            try {
                // Always include ALL open registers plus latest `limit` registers so stale OPEN shifts never get clipped by LIMIT
                const openRegisters: any[] = await prisma.$queryRawUnsafe(
                    `SELECT * FROM "CashRegister" WHERE status = 'OPEN' ORDER BY date DESC, "openedAt" DESC`
                );
                const recentRegisters: any[] = await prisma.$queryRawUnsafe(
                    `SELECT * FROM "CashRegister" ORDER BY date DESC, "openedAt" DESC LIMIT ?`,
                    limit
                );
                const regById = new Map<string, any>();
                for (const reg of [...openRegisters, ...recentRegisters]) {
                    if (reg?.id && !regById.has(String(reg.id))) {
                        regById.set(String(reg.id), reg);
                    }
                }
                const registers = Array.from(regById.values());
                if (!registers.length) return { success: true, count: 0 };

                const openRegisterIds = openRegisters.map((r: any) => String(r.id)).filter(Boolean);

                const attachTxs = async (list: any[]) =>
                    Promise.all(
                        list.map(async (reg: any) => {
                            const transactions: any[] = await prisma.$queryRawUnsafe(
                                `SELECT * FROM "CashDrawerTx" WHERE "registerId" = ? ORDER BY "createdAt" ASC`,
                                reg.id
                            );
                            return { ...reg, transactions };
                        })
                    );

                const payload = await attachTxs(registers);
                const chunkSize = 50;
                let lastStaleOpenIds: string[] = [];

                for (let i = 0; i < payload.length; i += chunkSize) {
                    const chunk = payload.slice(i, i + chunkSize);
                    const res = await axios.post(`${this.apiUrl}/api/sync/cash-drawer`, {
                        registers: chunk,
                        openRegisterIds
                    }, {
                        headers: this.getSyncHeaders(),
                        timeout: 15000
                    });
                    if (Array.isArray(res.data?.staleOpenIds)) {
                        lastStaleOpenIds = res.data.staleOpenIds.map(String).filter(Boolean);
                    }
                }

                // Reconcile any stale Cloud OPEN registers that weren't in openRegisterIds
                if (lastStaleOpenIds.length > 0) {
                    const placeholders = lastStaleOpenIds.map(() => '?').join(',');
                    const localMatches: any[] = await prisma.$queryRawUnsafe(
                        `SELECT * FROM "CashRegister" WHERE id IN (${placeholders})`,
                        ...lastStaleOpenIds
                    );
                    const localMatchIds = new Set(localMatches.map((r: any) => String(r.id)));
                    const toUpload = localMatches.length > 0 ? await attachTxs(localMatches) : [];
                    const purgeStaleOpenIds = lastStaleOpenIds.filter((id) => !localMatchIds.has(id));

                    if (toUpload.length > 0 || purgeStaleOpenIds.length > 0) {
                        await axios.post(`${this.apiUrl}/api/sync/cash-drawer`, {
                            registers: toUpload,
                            openRegisterIds,
                            purgeStaleOpenIds
                        }, {
                            headers: this.getSyncHeaders(),
                            timeout: 15000
                        });
                    }
                }

                this.pendingCashDrawerSync = 0;
                return { success: true, count: payload.length };
            } catch (error: any) {
                this.pendingCashDrawerSync = Math.max(this.pendingCashDrawerSync, limit);
                console.warn('Cash drawer sync failed (will retry):', error.message);
                return { success: false, error: error.message };
            }
        };

        const chained = (this.activeCashDrawerSync || Promise.resolve()).then(runSync, runSync);
        this.activeCashDrawerSync = chained;
        try {
            return await chained;
        } finally {
            if (this.activeCashDrawerSync === chained) {
                this.activeCashDrawerSync = null;
            }
        }
    }

    // Initial Bulk Sync - Upload all historical unsynced data safely with resume, timeouts & cursor paging
    async bulkSyncAll(onProgress?: (progress: {
        total: number;
        synced: number;
        percentage: number;
        message: string;
        running?: boolean;
        error?: string;
        cancelled?: boolean;
        completed?: boolean;
    }) => void) {
        if (!this.apiUrl || !prisma) {
            throw new Error('Sync not configured');
        }
        if (this.uploadBlocked) {
            return { success: false, error: this.uploadBlockReason || 'Cloud uploads disabled in dev/demo mode.' };
        }
        if (this.isBulkSyncing) {
            return { success: false, alreadyRunning: true, error: 'Bulk sync is already running in the background.' };
        }
        if (this.isSyncing) {
            const sleep = (ms: number) =>
                typeof setTimeout === 'function' ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
            for (let w = 0; w < 20 && this.isSyncing; w++) {
                await sleep(250);
            }
            if (this.isSyncing) {
                return { success: false, error: 'A background sync cycle is still finishing. Please try again in a few seconds.' };
            }
        }

        this.isBulkSyncing = true;
        this.bulkSyncCancelled = false;
        this.bulkSyncStatus = { running: true, total: 0, synced: 0, percentage: 0, message: 'Checking cloud sync status...' };
        console.log('🚀 Starting initial bulk sync...');

        const emitState = (
            total: number,
            synced: number,
            message: string,
            percentageOverride?: number,
            extra: { running?: boolean; error?: string; cancelled?: boolean; completed?: boolean } = {}
        ) => {
            const percentage =
                percentageOverride !== undefined
                    ? percentageOverride
                    : (total > 0 ? Math.min(100, Math.round((synced / total) * 100)) : 0);
            const running = extra.running ?? true;
            this.bulkSyncProgress = running ? { total, synced, percentage } : null;
            this.bulkSyncStatus = {
                running,
                total,
                synced,
                percentage,
                message,
                ...(extra.error ? { error: extra.error } : {}),
                ...(extra.cancelled ? { cancelled: true } : {}),
                ...(extra.completed ? { completed: true } : {}),
                updatedAt: new Date().toISOString(),
            };
            if (onProgress) {
                onProgress({ total, synced, percentage, message, ...extra, running });
            }
        };

        try {
            emitState(0, 0, 'Checking cloud sync status...', 0);

            // 0. Smart verification against Cloud without wiping already-uploaded partial progress
            const cloudStatus = await this.getCloudStatus().catch(() => null);
            const reconcileMissing = async (
                modelKey: 'sales' | 'products' | 'exchanges' | 'refunds' | 'inventoryMovements',
                prismaModel: any,
                cloudCount: number,
                localCount: number,
                resetPaired?: () => Promise<any>
            ) => {
                if (cloudCount >= localCount) return;

                const localSyncedCount = await prismaModel.count({ where: { isSynced: true } });
                if (localSyncedCount === 0) return;

                if (cloudCount === 0) {
                    await prismaModel.updateMany({ where: { isSynced: true }, data: { isSynced: false } });
                    if (resetPaired) await resetPaired();
                    return;
                }

                // Prefer querying Cloud for exact missing IDs so partial sync progress is never erased
                if (cloudStatus?.capabilities?.missingIdsCheck) {
                    const syncedRows = await prismaModel.findMany({ where: { isSynced: true } });
                    const syncedIds = syncedRows.map((r: any) => r.id).filter(Boolean);
                    const missingIds: string[] = [];
                    for (let i = 0; i < syncedIds.length; i += 1000) {
                        const chunk = syncedIds.slice(i, i + 1000);
                        const checkRes = await this.postWithRetry(
                            `${this.apiUrl}/api/sync/missing-ids`,
                            { model: modelKey, ids: chunk },
                            { headers: this.getSyncHeaders(), timeout: 15000 },
                            1
                        );
                        if (Array.isArray(checkRes?.data?.missingIds)) {
                            missingIds.push(...checkRes.data.missingIds);
                        }
                    }
                    if (missingIds.length > 0) {
                        await prismaModel.updateMany({
                            where: { id: { in: missingIds } },
                            data: { isSynced: false }
                        });
                        if (resetPaired) await resetPaired();
                    }
                    return;
                }

                // Older Cloud API fallback: only reset when local thinks everything is synced (0 unsynced), never mid-resume
                const localUnsynced = await prismaModel.count({ where: { isSynced: false } });
                if (localUnsynced === 0) {
                    await prismaModel.updateMany({ where: { isSynced: true }, data: { isSynced: false } });
                    if (resetPaired) await resetPaired();
                }
            };

            if (cloudStatus) {
                const [localSales, localProducts, localExchanges, localRefunds, localInventory] = await Promise.all([
                    prisma.sale.count(),
                    prisma.product.count(),
                    prisma.exchange.count(),
                    prisma.refund.count(),
                    prisma.inventoryMovement.count(),
                ]);

                const cloudSalesCount = Number(cloudStatus.sales?.count ?? 0);
                const cloudProductsCount = Number(cloudStatus.products?.count ?? 0);
                const cloudExchangesCount = Number(cloudStatus.exchanges?.count ?? 0);
                const cloudRefundsCount = Number(cloudStatus.refunds?.count ?? 0);
                const cloudInventoryCount = Number(cloudStatus.inventoryMovements?.count ?? 0);

                await reconcileMissing('sales', prisma.sale, cloudSalesCount, localSales, () =>
                    prisma.customer.updateMany({ where: { isSynced: true }, data: { isSynced: false } })
                );
                await reconcileMissing('products', prisma.product, cloudProductsCount, localProducts, () =>
                    prisma.productVariant.updateMany({ where: { isSynced: true }, data: { isSynced: false } })
                );
                await reconcileMissing('exchanges', prisma.exchange, cloudExchangesCount, localExchanges);
                await reconcileMissing('refunds', prisma.refund, cloudRefundsCount, localRefunds);
                await reconcileMissing('inventoryMovements', prisma.inventoryMovement, cloudInventoryCount, localInventory);
            }

            // 1. Count unsynced records
            const [unsyncedSales, unsyncedProducts, unsyncedVariants, unsyncedCustomers, unsyncedInventory, unsyncedExchanges, unsyncedRefunds] = await Promise.all([
                prisma.sale.count({ where: { isSynced: false } }),
                prisma.product.count({ where: { isSynced: false } }),
                prisma.productVariant.count({ where: { isSynced: false } }),
                prisma.customer.count({ where: { isSynced: false } }),
                prisma.inventoryMovement.count({ where: { isSynced: false } }),
                prisma.exchange.count({ where: { isSynced: false } }),
                prisma.refund.count({ where: { isSynced: false } })
            ]);

            const totalRecords = unsyncedSales + unsyncedProducts + unsyncedVariants + unsyncedCustomers + unsyncedInventory + unsyncedExchanges + unsyncedRefunds;
            let syncedRecords = 0;
            let cataloguePending = 0;
            let failedSalesCount = 0;

            console.log(`📊 Found ${totalRecords} unsynced records:`, {
                sales: unsyncedSales,
                products: unsyncedProducts,
                variants: unsyncedVariants,
                customers: unsyncedCustomers,
                inventory: unsyncedInventory,
                exchanges: unsyncedExchanges,
                refunds: unsyncedRefunds
            });

            if (totalRecords === 0) {
                emitState(0, 0, 'All data already synced', 100, { running: false, completed: true });
                return { success: true, message: 'All data already synced' };
            }

            const updateProgress = (message: string) => {
                emitState(totalRecords, syncedRecords, message);
            };

            // 2. Sync Products and Variants first (cursor-paginated, reuses cloudStatus)
            if (unsyncedProducts > 0 || unsyncedVariants > 0) {
                updateProgress('Syncing products...');
                let productCursor: string | undefined;
                const batchSize = 50;

                while (!this.bulkSyncCancelled) {
                    const batch = await prisma.product.findMany({
                        where: {
                            OR: [{ isSynced: false }, { variants: { some: { isSynced: false } } }],
                            ...(productCursor ? { id: { gt: productCursor } } : {})
                        },
                        include: { variants: true, category: true },
                        orderBy: { id: 'asc' },
                        take: batchSize
                    });
                    if (batch.length === 0) break;
                    productCursor = batch[batch.length - 1].id;

                    const inventoryResult = await this.syncInventory(batch, cloudStatus);
                    if (!inventoryResult.success) throw new Error(inventoryResult.error);
                    await acknowledgeCatalogueSync(prisma, inventoryResult.syncedProducts);
                    cataloguePending += inventoryResult.pendingProducts.length;
                    const productIds = inventoryResult.syncedProducts.map((p: any) => p.id);
                    const variantIds = inventoryResult.syncedProducts.flatMap((p: any) => (p.variants || []).map((v: any) => v.id));

                    syncedRecords += productIds.length + variantIds.length;
                    updateProgress(`Syncing products... ${syncedRecords}/${totalRecords}`);
                }
            }

            // 3. Sync Customers
            if (unsyncedCustomers > 0 && !this.bulkSyncCancelled) {
                updateProgress('Syncing customers...');
                let customerCursor: string | undefined;
                const batchSize = 200;

                while (!this.bulkSyncCancelled) {
                    const customers = await prisma.customer.findMany({
                        where: {
                            isSynced: false,
                            ...(customerCursor ? { id: { gt: customerCursor } } : {})
                        },
                        orderBy: { id: 'asc' },
                        take: batchSize
                    });
                    if (customers.length === 0) break;
                    customerCursor = customers[customers.length - 1].id;

                    const res = await this.postWithRetry(`${this.apiUrl}/api/sync/customers`, { customers, isBulkSync: true }, {
                        headers: this.getSyncHeaders(),
                        timeout: 30000
                    });

                    const acknowledgedIds: string[] = Array.isArray(res.data?.syncedIds)
                        ? res.data.syncedIds
                        : customers.map((c: any) => c.id);

                    if (acknowledgedIds.length > 0) {
                        await prisma.customer.updateMany({
                            where: { id: { in: acknowledgedIds } },
                            data: { isSynced: true, lastSyncedAt: new Date() }
                        });
                    }

                    syncedRecords += acknowledgedIds.length;
                    updateProgress(`Syncing customers... ${syncedRecords}/${totalRecords}`);
                }
            }

            // 4. Sync Sales (cursor-paginated so partial/rejected sales never infinite-loop)
            if (unsyncedSales > 0 && !this.bulkSyncCancelled) {
                updateProgress('Syncing sales...');
                const batchSize = 50;
                let saleCursor: string | undefined;

                while (!this.bulkSyncCancelled) {
                    const sales = await prisma.sale.findMany({
                        where: {
                            isSynced: false,
                            ...(saleCursor ? { id: { gt: saleCursor } } : {})
                        },
                        include: {
                            items: true,
                            payments: true,
                            user: { select: { username: true, name: true } }
                        },
                        orderBy: { id: 'asc' },
                        take: batchSize
                    });
                    if (sales.length === 0) break;
                    saleCursor = sales[sales.length - 1].id;

                    const saleRes = await this.postWithRetry(`${this.apiUrl}/api/sync/sales`, { sales, isBulkSync: true }, {
                        headers: this.getSyncHeaders(),
                        timeout: 30000
                    });

                    const confirmedIds: string[] = Array.isArray(saleRes.data?.syncedIds)
                        ? saleRes.data.syncedIds
                        : sales.map((s: any) => s.id);

                    if (confirmedIds.length > 0) {
                        await prisma.sale.updateMany({
                            where: { id: { in: confirmedIds } },
                            data: { isSynced: true, lastSyncedAt: new Date() }
                        });
                    }
                    failedSalesCount += Math.max(0, sales.length - confirmedIds.length);
                    syncedRecords += confirmedIds.length;
                    updateProgress(`Syncing sales... ${syncedRecords}/${totalRecords}`);
                }
            }

            // 5. Sync Exchanges (cursor-paginated)
            if (unsyncedExchanges > 0 && !this.bulkSyncCancelled) {
                updateProgress('Syncing exchanges...');
                let exCursor: string | undefined;
                const batchSize = 50;

                while (!this.bulkSyncCancelled) {
                    const exchanges = await prisma.exchange.findMany({
                        where: {
                            isSynced: false,
                            ...(exCursor ? { id: { gt: exCursor } } : {})
                        },
                        include: { items: true, payments: true },
                        orderBy: { id: 'asc' },
                        take: batchSize
                    });
                    if (exchanges.length === 0) break;
                    exCursor = exchanges[exchanges.length - 1].id;

                    await this.postWithRetry(`${this.apiUrl}/api/sync/exchanges`, { exchanges, isBulkSync: true }, {
                        headers: this.getSyncHeaders(),
                        timeout: 30000
                    });

                    await prisma.exchange.updateMany({
                        where: { id: { in: exchanges.map((e: any) => e.id) } },
                        data: { isSynced: true, lastSyncedAt: new Date() }
                    });

                    syncedRecords += exchanges.length;
                    updateProgress(`Syncing exchanges... ${syncedRecords}/${totalRecords}`);
                }
            }

            // 6. Sync Refunds (cursor-paginated)
            if (unsyncedRefunds > 0 && !this.bulkSyncCancelled) {
                updateProgress('Syncing refunds...');
                let refCursor: string | undefined;
                const batchSize = 50;

                while (!this.bulkSyncCancelled) {
                    const refunds = await prisma.refund.findMany({
                        where: {
                            isSynced: false,
                            ...(refCursor ? { id: { gt: refCursor } } : {})
                        },
                        include: { items: true, payments: true },
                        orderBy: { id: 'asc' },
                        take: batchSize
                    });
                    if (refunds.length === 0) break;
                    refCursor = refunds[refunds.length - 1].id;

                    await this.postWithRetry(`${this.apiUrl}/api/sync/refunds`, { refunds, isBulkSync: true }, {
                        headers: this.getSyncHeaders(),
                        timeout: 30000
                    });

                    await prisma.refund.updateMany({
                        where: { id: { in: refunds.map((r: any) => r.id) } },
                        data: { isSynced: true, lastSyncedAt: new Date() }
                    });

                    syncedRecords += refunds.length;
                    updateProgress(`Syncing refunds... ${syncedRecords}/${totalRecords}`);
                }
            }

            // 7. Sync Inventory Movements (batches of 200 with batched server createMany)
            if (unsyncedInventory > 0 && !this.bulkSyncCancelled) {
                updateProgress('Syncing inventory movements...');
                let moveCursor: string | undefined;
                const batchSize = 200;

                while (!this.bulkSyncCancelled) {
                    const batch = await prisma.inventoryMovement.findMany({
                        where: {
                            isSynced: false,
                            ...(moveCursor ? { id: { gt: moveCursor } } : {})
                        },
                        orderBy: { id: 'asc' },
                        take: batchSize
                    });
                    if (batch.length === 0) break;
                    moveCursor = batch[batch.length - 1].id;

                    await this.postWithRetry(`${this.apiUrl}/api/sync/inventory-movements`, { movements: batch, isBulkSync: true }, {
                        headers: this.getSyncHeaders(),
                        timeout: 30000
                    });

                    await prisma.inventoryMovement.updateMany({
                        where: { id: { in: batch.map((m: any) => m.id) } },
                        data: { isSynced: true, lastSyncedAt: new Date() }
                    });

                    syncedRecords += batch.length;
                    updateProgress(`Syncing inventory... ${syncedRecords}/${totalRecords}`);
                }
            }

            if (this.bulkSyncCancelled) {
                const cancelMsg = `Bulk sync paused at ${syncedRecords}/${totalRecords} records. Progress is saved — click Start Initial Sync to resume.`;
                emitState(totalRecords, syncedRecords, cancelMsg, undefined, { running: false, cancelled: true });
                return { success: false, cancelled: true, error: cancelMsg, syncedRecords };
            }

            // Also sync POS user accounts & hashed passwords so Web Dashboard matches POS logins
            try {
                const localUsers = await prisma.user.findMany();
                if (Array.isArray(localUsers) && localUsers.length > 0) {
                    await this.syncUsers(localUsers);
                }
            } catch (userErr: any) {
                console.warn('Bulk user sync skipped:', userErr?.message || userErr);
            }

            await this.syncCashDrawer(5000).catch((err: any) =>
                console.warn('Bulk cash drawer sync skipped:', err?.message || err)
            );

            await this.syncAuditDelta(250).catch((err: any) =>
                console.warn('Bulk audit log sync skipped:', err?.message || err)
            );

            const finalMsg = cataloguePending > 0
                ? 'Sales sync complete; catalogue update pending.'
                : failedSalesCount > 0
                    ? `Bulk sync finished with ${failedSalesCount} failed sale(s).`
                    : 'Bulk sync complete!';
            const finalPct = totalRecords > 0 ? Math.min(100, Math.round((syncedRecords / totalRecords) * 100)) : 100;
            emitState(totalRecords, syncedRecords, finalMsg, finalPct, { running: false, completed: true });

            console.log(`✅ Bulk sync completed! ${syncedRecords} records synced.`);
            return {
                success: true,
                cataloguePending,
                failedSalesCount,
                message: cataloguePending > 0
                    ? `Synced ${syncedRecords} records. ${cataloguePending} catalogue products remain on this PC pending a compatible cloud catalogue update.`
                    : failedSalesCount > 0
                        ? `Synced ${syncedRecords} records (${failedSalesCount} failed sale(s) skipped).`
                        : `Successfully synced ${syncedRecords} records`,
            };

        } catch (error: any) {
            console.error('Bulk sync failed:', error);
            const errMsg = error?.message || 'Bulk sync failed';
            emitState(
                this.bulkSyncStatus.total,
                this.bulkSyncStatus.synced,
                errMsg,
                this.bulkSyncStatus.percentage,
                { running: false, error: errMsg }
            );
            return { success: false, error: error.message };
        } finally {
            this.isBulkSyncing = false;
            this.bulkSyncCancelled = false;
            this.bulkSyncProgress = null;
        }
    }
}

export const cloudSync = new CloudSyncService();
