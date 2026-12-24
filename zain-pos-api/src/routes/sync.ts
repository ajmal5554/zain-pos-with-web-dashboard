import express from 'express';
import { prisma } from '../lib/prisma';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { getShopId } from '../lib/runtime';
import { computeSaleCashPaid, round2 } from '../lib/cashDrawerMath';
import { maskPhone, maskPhonesInText } from '../services/mcpHelpers';
import { invalidateCloudOverviewCache, loadCloudManagerConfig } from '../services/managerCloud';

const router = express.Router();

function requireSyncAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
    const configuredSecret = process.env.CLOUD_SYNC_SECRET;
    if (!configuredSecret) {
        console.error('Sync auth is not configured: CLOUD_SYNC_SECRET is missing.');
        return res.status(503).json({ error: 'Sync authentication is not configured on the server.' });
    }

    const providedSecret = req.header('x-sync-secret');
    if (!providedSecret) {
        return res.status(401).json({ error: 'Missing sync authentication.' });
    }

    const expected = Buffer.from(configuredSecret, 'utf8');
    const provided = Buffer.from(providedSecret, 'utf8');
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
        return res.status(401).json({ error: 'Invalid sync authentication.' });
    }

    next();
}

router.use(requireSyncAuth);

// ---------------------------------------------------------
// SYNC STATE & VERIFICATION ENDPOINTS
// ---------------------------------------------------------

// Returns cloud synchronization metadata for lightweight handshake
const handleSyncStatus = async (_req: express.Request, res: express.Response) => {
    try {
        const [salesCount, latestSale, productsCount, latestProduct, exchangesCount, refundsCount, movementsCount] = await Promise.all([
            prisma.sale.count(),
            prisma.sale.findFirst({
                orderBy: { updatedAt: 'desc' },
                select: { id: true, billNo: true, updatedAt: true, status: true }
            }),
            prisma.product.count(),
            prisma.product.findFirst({
                orderBy: { updatedAt: 'desc' },
                select: { id: true, updatedAt: true }
            }),
            prisma.exchange.count(),
            prisma.refund.count(),
            prisma.inventoryMovement.count()
        ]);

        return res.json({
            success: true,
            timestamp: new Date().toISOString(),
            capabilities: {
                catalogueMetadataVersion: 1,
                operationsSyncVersion: 1,
                missingIdsCheck: true,
            },
            sales: {
                count: salesCount,
                latest: latestSale
            },
            products: {
                count: productsCount,
                latest: latestProduct
            },
            exchanges: {
                count: exchangesCount
            },
            refunds: {
                count: refundsCount
            },
            inventoryMovements: {
                count: movementsCount
            }
        });
    } catch (error: any) {
        console.error('Error fetching sync status:', error);
        return res.status(500).json({ error: error.message });
    }
};

router.get('/status', handleSyncStatus);
router.post('/status', handleSyncStatus);

// Fast batch existence check for smart bulk-sync resume (returns only IDs missing in Cloud)
router.post('/missing-ids', async (req, res) => {
    try {
        const model = String(req.body?.model || '');
        const rawIds: any[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
        const cleanIds = Array.from(new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))).slice(0, 5000);

        if (cleanIds.length === 0) {
            return res.json({ success: true, missingIds: [] });
        }

        let existingRows: Array<{ id: string }> = [];
        if (model === 'sales') {
            existingRows = await prisma.sale.findMany({ where: { id: { in: cleanIds } }, select: { id: true } });
        } else if (model === 'products') {
            existingRows = await prisma.product.findMany({ where: { id: { in: cleanIds } }, select: { id: true } });
        } else if (model === 'customers') {
            existingRows = await prisma.customer.findMany({ where: { id: { in: cleanIds } }, select: { id: true } });
        } else if (model === 'exchanges') {
            existingRows = await prisma.exchange.findMany({ where: { id: { in: cleanIds } }, select: { id: true } });
        } else if (model === 'refunds') {
            existingRows = await prisma.refund.findMany({ where: { id: { in: cleanIds } }, select: { id: true } });
        } else if (model === 'inventoryMovements') {
            existingRows = await prisma.inventoryMovement.findMany({ where: { id: { in: cleanIds } }, select: { id: true } });
        } else {
            return res.status(400).json({ success: false, error: 'Unsupported model for missing-ids check' });
        }

        const existingSet = new Set(existingRows.map((r) => r.id));
        const missingIds = cleanIds.filter((id) => !existingSet.has(id));
        return res.json({ success: true, missingIds });
    } catch (error: any) {
        console.error('Error in /missing-ids:', error);
        return res.status(500).json({ success: false, error: error?.message || 'Failed to check missing IDs' });
    }
});

// Fast batch verification: POS sends candidate list of { id, billNo, status, updatedAt, grandTotal?, paymentMethod?, cashPaid? }
// Cloud checks which are missing or have status / total / payment mismatches (e.g., voided or edited offline)
router.post('/verify-sales', async (req, res) => {
    try {
        const { sales } = req.body;
        if (!Array.isArray(sales) || sales.length === 0) {
            return res.json({ success: true, missingIds: [], statusMismatchIds: [] });
        }

        const ids = sales.map((s: any) => s.id).filter(Boolean);
        const existingSales = await prisma.sale.findMany({
            where: { id: { in: ids } },
            select: {
                id: true,
                status: true,
                grandTotal: true,
                paymentMethod: true,
                remarks: true,
                paidAmount: true,
                updatedAt: true,
                payments: { select: { paymentMode: true, amount: true } }
            }
        });

        const existingMap = new Map(existingSales.map(s => [s.id, s]));
        const missingIds: string[] = [];
        const statusMismatchIds: string[] = [];

        for (const localSale of sales) {
            const cloudSale = existingMap.get(localSale.id);
            if (!cloudSale) {
                missingIds.push(localSale.id);
                continue;
            }
            const statusMismatch = cloudSale.status !== localSale.status;
            const totalMismatch =
                localSale.grandTotal !== undefined &&
                Math.abs(round2(cloudSale.grandTotal) - round2(Number(localSale.grandTotal))) > 0.01;
            const methodMismatch =
                localSale.paymentMethod !== undefined &&
                String(cloudSale.paymentMethod || '') !== String(localSale.paymentMethod || '');
            const cashMismatch =
                localSale.cashPaid !== undefined &&
                Math.abs(computeSaleCashPaid(cloudSale) - round2(Number(localSale.cashPaid))) > 0.01;

            if (statusMismatch || totalMismatch || methodMismatch || cashMismatch) {
                statusMismatchIds.push(localSale.id);
            }
        }

        return res.json({
            success: true,
            missingIds,
            statusMismatchIds
        });
    } catch (error: any) {
        console.error('Error in /verify-sales:', error);
        return res.status(500).json({ error: error.message });
    }
});

const asDate = (value: any) => {
    if (value === null || value === undefined || value === '') return undefined;
    if (typeof value === 'number') {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? undefined : d;
    }
    const str = String(value).trim();
    if (/^\d{10,15}$/.test(str)) {
        const d = new Date(Number(str));
        return Number.isNaN(d.getTime()) ? undefined : d;
    }
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(str)) {
        const d = new Date(str.replace(' ', 'T') + 'Z');
        return Number.isNaN(d.getTime()) ? undefined : d;
    }
    const parsed = new Date(str);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};

async function ensureVariantExists(variantId: string, itemInfo: any = {}) {
    const existing = await prisma.productVariant.findUnique({ where: { id: variantId } });
    if (existing) return existing;

    const fallbackCategory = await prisma.category.upsert({
        where: { name: 'Unsynced Inventory' },
        update: {},
        create: { name: 'Unsynced Inventory' }
    });

    const product = await prisma.product.create({
        data: {
            name: `${itemInfo.productName || itemInfo.name || 'Unknown Product'} (Sync Placeholder)`,
            categoryId: fallbackCategory.id,
            taxRate: itemInfo.taxRate || 0,
            description: 'Created automatically during sync'
        }
    });

    return prisma.productVariant.create({
        data: {
            id: variantId,
            productId: product.id,
            sku: itemInfo.sku || `SYNC-${variantId.substring(0, 8)}`,
            barcode: itemInfo.barcode || `SYNC-${variantId.substring(0, 8)}`,
            mrp: itemInfo.mrp || 0,
            sellingPrice: itemInfo.sellingPrice || 0,
            costPrice: itemInfo.costPrice || 0,
            stock: itemInfo.stock || 0,
            minStock: itemInfo.minStock ?? 5,
            isActive: itemInfo.isActive ?? true
        }
    });
}

// Sync Sales from Desktop
router.post('/sales', async (req, res) => {
    try {
        const { sales } = req.body;
        if (!Array.isArray(sales)) return res.status(400).json({ error: 'Invalid data' });

        console.log(`ðŸ“¡ Cloud receiving ${sales.length} sales...`);

        // ---------------------------------------------------------
        // PRE-PROCESS: Ensure all referenced Products exist
        // ---------------------------------------------------------
        const allVariantIds = new Set<string>();
        sales.forEach(sale => {
            sale.items?.forEach((item: any) => {
                if (item.variantId) allVariantIds.add(item.variantId);
            });
        });

        if (allVariantIds.size > 0) {
            const existingVariants = await prisma.productVariant.findMany({
                where: { id: { in: Array.from(allVariantIds) } },
                select: { id: true }
            });

            const existingVariantIds = new Set(existingVariants.map((v: any) => v.id));
            const missingVariantIds = Array.from(allVariantIds).filter(id => !existingVariantIds.has(id));

            if (missingVariantIds.length > 0) {
                console.log(`âš ï¸ Found ${missingVariantIds.length} missing variants. Creating placeholders...`);

                // 1. Ensure a fallback category exists
                const fallbackCategory = await prisma.category.upsert({
                    where: { name: 'Unsynced Inventory' },
                    update: {},
                    create: { name: 'Unsynced Inventory' }
                });

                // 2. Create Placeholder Products & Variants
                for (const variantId of missingVariantIds) {
                    // Find the item details from the payload to make the placeholder meaningful
                    let itemInfo: any = null;
                    for (const s of sales) {
                        itemInfo = s.items?.find((i: any) => i.variantId === variantId);
                        if (itemInfo) break;
                    }

                    if (!itemInfo) continue; // Should not happen

                    // Create/Find a placeholder product
                    const productName = itemInfo.productName || 'Unknown Product';

                    // We try to find a product by name first to avoid duplicates if possible, 
                    // but since we don't have the original productId, we might create a duplicate if names match.
                    // Ideally we should assume it's a new placeholder product relative to this variant.

                    const product = await prisma.product.create({
                        data: {
                            name: productName + ' (Sync Placeholder)',
                            categoryId: fallbackCategory.id,
                            taxRate: itemInfo.taxRate || 0,
                            description: 'Created automatically during sales sync'
                        }
                    });

                    await prisma.productVariant.create({
                        data: {
                            id: variantId, // CRITICAL: Use the exact ID from desktop
                            productId: product.id,
                            sku: `SYNC-${variantId.substring(0, 8)}`,
                            barcode: `SYNC-${variantId.substring(0, 8)}`, // Temporary barcode
                            mrp: itemInfo.mrp || 0,
                            sellingPrice: itemInfo.sellingPrice || 0,
                            costPrice: 0,
                            stock: 0
                        }
                    });
                }
                console.log('âœ… Placeholders created.');
            }
        }
        // ---------------------------------------------------------

        // First, load existing statuses from DB to detect what actually changed BEFORE the upsert loop
        const saleIds = sales.map((s: any) => s.id).filter(Boolean);
        const existingSales = await prisma.sale.findMany({
            where: { id: { in: saleIds } },
            select: {
                id: true,
                status: true,
                grandTotal: true,
                paymentMethod: true,
                remarks: true,
                paidAmount: true,
                payments: { select: { paymentMode: true, amount: true } }
            }
        });
        const existingSalesMap = new Map(existingSales.map(s => [s.id, s]));

        // Hoist user resolution, billNo conflict lookup, and customer phone lookup once per batch (eliminates N+1 queries)
        const resolvedUserIdByUsername = new Map<string, string>();
        const uniqueUsersByUsername = new Map<string, any>();
        for (const sale of sales) {
            if (sale?.user?.username && !uniqueUsersByUsername.has(sale.user.username)) {
                uniqueUsersByUsername.set(sale.user.username, sale.user);
            }
        }
        if (uniqueUsersByUsername.size > 0) {
            const existingBatchUsers = await prisma.user.findMany({
                where: { username: { in: Array.from(uniqueUsersByUsername.keys()) } },
                select: { id: true, username: true, name: true, role: true, isActive: true }
            });
            const existingByUsername = new Map(existingBatchUsers.map(u => [u.username, u]));
            for (const [username, u] of uniqueUsersByUsername.entries()) {
                try {
                    const existingU = existingByUsername.get(username);
                    if (existingU) {
                        const changed =
                            existingU.name !== u.name ||
                            existingU.role !== u.role ||
                            existingU.isActive !== u.isActive;
                        if (changed) {
                            await prisma.user.update({
                                where: { id: existingU.id },
                                data: { name: u.name, role: u.role, isActive: u.isActive }
                            });
                        }
                        resolvedUserIdByUsername.set(username, existingU.id);
                    } else {
                        const createdU = await prisma.user.create({
                            data: {
                                id: u.id,
                                username: u.username,
                                password: u.password || '$2a$10$syncplaceholderhash000000000000000000000000000',
                                name: u.name,
                                role: u.role,
                                isActive: u.isActive
                            }
                        });
                        resolvedUserIdByUsername.set(username, createdU.id);
                    }
                } catch {
                    // Fallback handled per-sale if needed
                }
            }
        }

        const candidateUserIds = Array.from(
            new Set(
                sales
                    .map((s: any) => (s?.user?.username ? resolvedUserIdByUsername.get(s.user.username) : null) || s?.userId)
                    .filter(Boolean)
            )
        );
        const existingUserIds = new Set(
            (candidateUserIds.length > 0
                ? await prisma.user.findMany({ where: { id: { in: candidateUserIds } }, select: { id: true } })
                : []
            ).map(u => u.id)
        );
        let fallbackAdminId: string | null = null;
        const getFallbackAdminId = async () => {
            if (fallbackAdminId) return fallbackAdminId;
            let admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } });
            if (!admin) {
                const fallbackHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
                admin = await prisma.user.create({
                    data: {
                        username: 'admin',
                        password: fallbackHash,
                        name: 'System Admin',
                        role: 'ADMIN',
                        isActive: true
                    },
                    select: { id: true }
                });
            }
            fallbackAdminId = admin.id;
            return fallbackAdminId;
        };

        const batchBillNos = Array.from(
            new Set(sales.map((s: any) => (s?.billNo !== undefined && s?.billNo !== null ? String(s.billNo) : '')).filter(Boolean))
        );
        const billNoOwnerMap = new Map<string, string>(
            (batchBillNos.length > 0
                ? await prisma.sale.findMany({ where: { billNo: { in: batchBillNos } }, select: { id: true, billNo: true } })
                : []
            ).map(s => [s.billNo, s.id])
        );

        const batchPhoneVariants = new Set<string>();
        for (const s of sales) {
            const p = typeof s?.customerPhone === 'string' ? s.customerPhone.trim() : '';
            const digits = p.replace(/\D/g, '');
            if (digits.length >= 10) {
                const ten = digits.slice(-10);
                batchPhoneVariants.add(p);
                batchPhoneVariants.add(ten);
                batchPhoneVariants.add(`91${ten}`);
                batchPhoneVariants.add(`+91${ten}`);
            }
        }
        const existingCustomerByPhone = new Map<string, { id: string; name: string }>();
        if (batchPhoneVariants.size > 0) {
            const existingCustomers = await prisma.customer.findMany({
                where: { phone: { in: Array.from(batchPhoneVariants) } },
                select: { id: true, name: true, phone: true }
            });
            for (const c of existingCustomers) {
                if (!c.phone) continue;
                existingCustomerByPhone.set(c.phone, { id: c.id, name: c.name });
                const d = c.phone.replace(/\D/g, '');
                if (d.length >= 10) existingCustomerByPhone.set(d.slice(-10), { id: c.id, name: c.name });
            }
        }

        const syncedSales: any[] = [];
        const syncedIds: string[] = [];
        const failedSales: Array<{ id: string; billNo?: string; error: string }> = [];

        for (const sale of sales) {
            try {
                if (!sale?.id) {
                    throw new Error('Sale missing id');
                }

                // 1. Resolve pre-synced user
                let finalUserId = (sale.user?.username ? resolvedUserIdByUsername.get(sale.user.username) : undefined) || sale.userId;
                if (!finalUserId || !existingUserIds.has(finalUserId)) {
                    finalUserId = await getFallbackAdminId();
                    existingUserIds.add(finalUserId);
                }

                // Free unique billNo if an earlier orphan/replaced record holds the same billNo under a different id
                if (sale.billNo !== undefined && sale.billNo !== null) {
                    const billKey = String(sale.billNo);
                    const ownerId = billNoOwnerMap.get(billKey);
                    if (ownerId && ownerId !== sale.id) {
                        await prisma.sale.update({
                            where: { id: ownerId },
                            data: {
                                billNo: `${billKey}__replaced_${ownerId.slice(0, 8)}`,
                                status: 'REPLACED'
                            }
                        });
                    }
                    billNoOwnerMap.set(billKey, sale.id);
                }

                const prevSaleRecord = existingSalesMap.get(sale.id);
                const hasItems = Array.isArray(sale.items);
                const hasPayments = Array.isArray(sale.payments);

                // 2. Sync Sale (skip deleteMany on brand-new sales)
                await prisma.sale.upsert({
                    where: { id: sale.id },
                    update: {
                        billNo: String(sale.billNo),
                        userId: finalUserId,
                        customerName: sale.customerName ?? null,
                        customerPhone: sale.customerPhone ?? null,
                        subtotal: sale.subtotal ?? 0,
                        discount: sale.discount ?? 0,
                        discountPercent: sale.discountPercent ?? 0,
                        taxAmount: sale.taxAmount ?? 0,
                        cgst: sale.cgst ?? 0,
                        sgst: sale.sgst ?? 0,
                        grandTotal: sale.grandTotal ?? 0,
                        paymentMethod: sale.paymentMethod ?? 'CASH',
                        paidAmount: sale.paidAmount ?? 0,
                        changeAmount: sale.changeAmount ?? 0,
                        status: sale.status ?? 'COMPLETED',
                        remarks: sale.remarks ?? null,
                        isHistorical: Boolean(sale.isHistorical),
                        importedFrom: sale.importedFrom ?? null,
                        actualSaleDate: asDate(sale.actualSaleDate) ?? null,
                        createdAt: asDate(sale.createdAt) ?? new Date(),
                        updatedAt: asDate(sale.updatedAt) ?? new Date(),
                        ...(hasItems && prevSaleRecord ? { items: { deleteMany: {} } } : {}),
                        ...(hasPayments && prevSaleRecord ? { payments: { deleteMany: {} } } : {})
                    },
                    create: {
                        id: sale.id,
                        billNo: String(sale.billNo),
                        userId: finalUserId,
                        customerName: sale.customerName ?? null,
                        customerPhone: sale.customerPhone ?? null,
                        subtotal: sale.subtotal ?? 0,
                        discount: sale.discount ?? 0,
                        discountPercent: sale.discountPercent ?? 0,
                        taxAmount: sale.taxAmount ?? 0,
                        cgst: sale.cgst ?? 0,
                        sgst: sale.sgst ?? 0,
                        grandTotal: sale.grandTotal ?? 0,
                        paidAmount: sale.paidAmount ?? 0,
                        changeAmount: sale.changeAmount ?? 0,
                        paymentMethod: sale.paymentMethod ?? 'CASH',
                        status: sale.status ?? 'COMPLETED',
                        remarks: sale.remarks ?? null,
                        isHistorical: Boolean(sale.isHistorical),
                        importedFrom: sale.importedFrom ?? null,
                        actualSaleDate: asDate(sale.actualSaleDate) ?? null,
                        createdAt: asDate(sale.createdAt) ?? new Date(),
                        updatedAt: asDate(sale.updatedAt) ?? new Date()
                    }
                });

                const childInserts: Promise<any>[] = [];
                if (hasItems && sale.items.length > 0) {
                    childInserts.push(
                        prisma.saleItem.createMany({
                            data: sale.items.map((item: any) => ({
                                id: item.id,
                                saleId: sale.id,
                                variantId: item.variantId,
                                productName: item.productName,
                                variantInfo: item.variantInfo ?? null,
                                quantity: item.quantity ?? 0,
                                mrp: item.mrp ?? 0,
                                sellingPrice: item.sellingPrice ?? 0,
                                discount: item.discount ?? 0,
                                taxRate: item.taxRate ?? 0,
                                taxAmount: item.taxAmount ?? 0,
                                total: item.total ?? 0,
                                createdAt: asDate(item.createdAt) ?? asDate(sale.createdAt) ?? new Date()
                            })),
                            skipDuplicates: true
                        })
                    );
                }

                if (hasPayments && sale.payments.length > 0) {
                    childInserts.push(
                        prisma.invoicePayment.createMany({
                            data: sale.payments.map((payment: any) => ({
                                id: payment.id,
                                saleId: sale.id,
                                paymentMode: payment.paymentMode,
                                amount: payment.amount ?? 0,
                                createdAt: asDate(payment.createdAt) ?? asDate(sale.createdAt) ?? new Date()
                            })),
                            skipDuplicates: true
                        })
                    );
                }
                if (childInserts.length > 0) {
                    await Promise.all(childInserts);
                }

                syncedSales.push(sale);
                syncedIds.push(sale.id);

                // Best-effort sync of Customer profile from POS sale using preloaded phone map
                const saleCustPhone = typeof sale.customerPhone === 'string' ? sale.customerPhone.trim() : '';
                const saleCustDigits = saleCustPhone.replace(/\D/g, '');
                const saleCustName = typeof sale.customerName === 'string' ? sale.customerName.trim() : '';
                const isGenericSaleName =
                    !saleCustName ||
                    saleCustName.toLowerCase() === 'walk-in' ||
                    saleCustName.toLowerCase() === 'walk-in customer' ||
                    saleCustName.toLowerCase().startsWith('customer ');

                if (saleCustDigits.length >= 10 && !isGenericSaleName && sale.status !== 'REPLACED') {
                    try {
                        const tenDigit = saleCustDigits.slice(-10);
                        const existingCust = existingCustomerByPhone.get(saleCustPhone) || existingCustomerByPhone.get(tenDigit);
                        if (!existingCust) {
                            const createdCust = await prisma.customer.create({
                                data: { name: saleCustName, phone: saleCustPhone },
                                select: { id: true, name: true }
                            });
                            existingCustomerByPhone.set(saleCustPhone, createdCust);
                            existingCustomerByPhone.set(tenDigit, createdCust);
                        } else {
                            const prevLower = existingCust.name.trim().toLowerCase();
                            if (prevLower === 'walk-in customer' || prevLower === 'walk-in' || prevLower.startsWith('customer ')) {
                                await prisma.customer.update({
                                    where: { id: existingCust.id },
                                    data: { name: saleCustName }
                                });
                                existingCust.name = saleCustName;
                            }
                        }
                    } catch {
                        // Non-fatal: dedicated /api/sync/customers handles full profile sync
                    }
                }
            } catch (saleErr: any) {
                console.error(`Failed syncing individual sale ${sale?.billNo || sale?.id}:`, saleErr?.message || saleErr);
                failedSales.push({
                    id: String(sale?.id || 'unknown'),
                    billNo: sale?.billNo ? String(sale.billNo) : undefined,
                    error: saleErr?.message || 'Sale upsert failed'
                });
            }
        }

        if (sales.length > 0 && syncedIds.length === 0) {
            return res.status(500).json({
                success: false,
                error: failedSales[0]?.error || 'All sales in batch failed to sync',
                syncedIds: [],
                failed: failedSales
            });
        }

        // Separate into new sales, status-changed voids, and updated completed sales
        const newSales: any[] = [];
        const newlyVoided: any[] = [];
        const newlyUpdated: any[] = [];
        // 24 hour window to prevent timezone/clock-drift issues from blocking real-time notifications
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

        for (const sale of syncedSales) {
            const prevSale = existingSalesMap.get(sale.id);
            const isNew = !prevSale;

            // Voided check: either it's voided in this sync and wasn't voided before, OR it is a brand-new voided invoice synced for the first time (only within last 24h)
            const isNowVoided = sale.status === 'VOIDED' &&
                !sale.isHistorical &&
                (!prevSale || prevSale.status !== 'VOIDED') &&
                new Date(sale.updatedAt || sale.createdAt) > twentyFourHoursAgo;

            const cashChanged = Array.isArray(sale.payments) && prevSale
                ? Math.abs(computeSaleCashPaid(prevSale) - computeSaleCashPaid(sale)) > 0.01
                : false;

            const grandTotalChanged = Math.abs(Number(prevSale?.grandTotal || 0) - Number(sale.grandTotal || 0)) > 0.01;

            // Updated check: was COMPLETED, is still COMPLETED, and grandTotal/paymentMethod/cashPaid changed within 24h
            const isUpdated = prevSale &&
                !sale.isHistorical &&
                prevSale.status === 'COMPLETED' &&
                sale.status === 'COMPLETED' &&
                (grandTotalChanged || prevSale.paymentMethod !== sale.paymentMethod || cashChanged) &&
                new Date(sale.updatedAt || sale.createdAt) > twentyFourHoursAgo;

            if (isNew && sale.status === 'COMPLETED' && !sale.isHistorical && new Date(sale.createdAt) > twentyFourHoursAgo) {
                newSales.push(sale);
            } else if (isNowVoided) {
                newlyVoided.push(sale);
            } else if (isUpdated) {
                newlyUpdated.push(sale);
            }
        }

        try {
            const { getIO } = require('../socket');
            const { notificationService } = require('../services/notificationService');
            const io = getIO();
            const shopId = getShopId();

            // Emit batch update for realtime charts/stats
            io.to(`shop_${shopId}`).emit('sale:batch', { count: syncedSales.length, newCount: newSales.length, sales: syncedSales, timestamp: new Date() });

            // Notify for genuinely NEW completed sales only
            for (const sale of newSales) {
                const formattedAmount = sale.grandTotal % 1 === 0 ? sale.grandTotal.toFixed(0) : sale.grandTotal.toFixed(2);
                await notificationService.send({
                    shopId,
                    type: 'sale',
                    title: 'New Sale',
                    message: `Bill #${sale.billNo} • ₹${formattedAmount}`,
                    referenceId: sale.id,
                    metadata: {
                        billNo: sale.billNo,
                        amount: sale.grandTotal,
                        paymentMode: sale.paymentMethod,
                        items: sale.items?.length || 0,
                        cashier: sale.user?.name || 'Staff'
                    }
                });
                console.log(`📱 New sale notification: Bill #${sale.billNo}`);
            }

            // Notify for sales that JUST changed to VOIDED
            for (const sale of newlyVoided) {
                io.to(`shop_${shopId}`).emit('sale:voided', {
                    id: sale.id,
                    billNo: sale.billNo,
                    timestamp: new Date()
                });
                await notificationService.send({
                    shopId,
                    type: 'invoice_deleted',
                    title: 'Invoice Voided',
                    message: `Bill #${sale.billNo} was voided`,
                    referenceId: sale.id,
                    metadata: {
                        billNo: sale.billNo,
                        reason: sale.remarks || 'No reason provided'
                    }
                });
                console.log(`🚫 Void notification: Bill #${sale.billNo}`);
            }

            // Notify for sales that were UPDATED
            for (const sale of newlyUpdated) {
                io.to(`shop_${shopId}`).emit('sale:updated', {
                    id: sale.id,
                    billNo: sale.billNo,
                    timestamp: new Date()
                });
                const formattedAmount = sale.grandTotal % 1 === 0 ? sale.grandTotal.toFixed(0) : sale.grandTotal.toFixed(2);
                await notificationService.send({
                    shopId,
                    type: 'invoice_updated',
                    title: 'Invoice Updated',
                    message: `Bill #${sale.billNo} was updated. New Total: ₹${formattedAmount}`,
                    referenceId: sale.id,
                    metadata: {
                        billNo: sale.billNo,
                        amount: sale.grandTotal,
                        paymentMode: sale.paymentMethod
                    }
                });
                console.log(`✏️ Update notification: Bill #${sale.billNo}`);
            }

            console.log(`📢 Realtime: ${newSales.length} new, ${newlyVoided.length} voids, ${newlyUpdated.length} updates processed.`);
        } catch (e) {
            console.error("Socket/Push error:", e);
        }

        // Log the sync
        await prisma.auditLog.create({
            data: {
                action: 'SYNC_SALES',
                details: failedSales.length > 0
                    ? `Synced ${syncedIds.length}/${sales.length} sales from desktop (${failedSales.length} failed)`
                    : `Synced ${syncedIds.length} sales from desktop`,
                userId: null // System action
            }
        });

        invalidateCloudOverviewCache();
        res.json({ success: true, count: syncedIds.length, syncedIds, failed: failedSales });
    } catch (error: any) {
        console.error('Sync error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Sync Users from Desktop
router.post('/users', async (req, res) => {
    try {
        const { users } = req.body;
        if (!Array.isArray(users)) return res.status(400).json({ error: 'Invalid data' });

        console.log(`Cloud receiving ${users.length} users...`);

        let synced = 0;
        const skipped: string[] = [];
        for (const user of users) {
            const username = (user?.username || '').toString().trim();
            if (!username) {
                skipped.push('missing_username');
                continue;
            }

            const rawPassword = typeof user?.password === 'string' ? user.password : '';
            if (!rawPassword) {
                skipped.push(username);
                continue;
            }

            const isBcrypt = rawPassword.startsWith('$2a$') || rawPassword.startsWith('$2b$') || rawPassword.startsWith('$2y$');
            const passwordToStore = isBcrypt ? rawPassword : await bcrypt.hash(rawPassword, 10);

            const permKeys = [
                'permPrintSticker', 'permAddItem', 'permDeleteProduct', 'permVoidSale', 'permViewReports',
                'permEditSettings', 'permManageProducts', 'permViewSales', 'permViewGstReports',
                'permEditSales', 'permManageInventory', 'permManageUsers', 'permViewCostPrice',
                'permChangePayment', 'permDeleteAudit', 'permBulkUpdate', 'permBackDateSale',
                'permViewInsights', 'permManageCashDrawer'
            ] as const;
            const syncedPerms: Record<string, boolean | number> = {};
            for (const key of permKeys) {
                if (typeof user?.[key] === 'boolean') {
                    syncedPerms[key] = user[key];
                }
            }
            if (typeof user?.maxDiscount === 'number') {
                syncedPerms.maxDiscount = user.maxDiscount;
            }

            const existingUser = await prisma.user.findUnique({ where: { username } });
            if (existingUser) {
                const nextActive = user.isActive !== false;
                const passwordChanged = existingUser.password !== passwordToStore;
                const deactivated = existingUser.isActive && !nextActive;
                await prisma.user.update({
                    where: { username },
                    data: {
                        name: user.name || username,
                        role: user.role || 'CASHIER',
                        password: passwordToStore,
                        isActive: nextActive,
                        ...(passwordChanged || deactivated ? { tokenVersion: { increment: 1 } } : {}),
                        ...syncedPerms
                    }
                });
            } else {
                await prisma.user.create({
                    data: {
                        username,
                        name: user.name || username,
                        role: user.role || 'CASHIER',
                        password: passwordToStore,
                        isActive: user.isActive !== false,
                        ...syncedPerms
                    }
                });
            }
            synced++;
        }
        console.log(`Users synced: ${synced}/${users.length}`);

        // Log the sync
        await prisma.auditLog.create({
            data: {
                action: 'SYNC_USERS',
                details: `Synced ${synced}/${users.length} users from desktop${skipped.length ? `, skipped: ${skipped.join(', ')}` : ''}`,
                userId: null
            }
        });

        res.json({ success: true, synced, total: users.length, skipped });
    } catch (error: any) {
        console.error('User Sync Error:', error);
        res.status(500).json({ error: error?.message || 'Sync failed' });
    }
});

// Sync Customers from Desktop
router.post('/customers', async (req, res) => {
    try {
        const { customers } = req.body;
        if (!Array.isArray(customers)) return res.status(400).json({ error: 'Invalid data' });

        let synced = 0;
        const syncedIds: string[] = [];
        const failedCustomers: Array<{ id?: string; phone?: string; error: string }> = [];

        for (const customer of customers) {
            try {
                const rawPhone = typeof customer.phone === 'string' ? customer.phone.trim() : '';
                const cleanPhone = rawPhone || null;
                const phoneDigits = rawPhone.replace(/\D/g, '');
                const tenDigit = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : '';
                const phoneVariants = tenDigit
                    ? Array.from(new Set([rawPhone, tenDigit, `91${tenDigit}`, `+91${tenDigit}`]))
                    : cleanPhone
                      ? [cleanPhone]
                      : [];

                const data = {
                    name: customer.name || 'Walk-in Customer',
                    phone: cleanPhone,
                    email: customer.email || null,
                    address: customer.address || null,
                    gstin: customer.gstin || null,
                    createdAt: asDate(customer.createdAt) ?? new Date(),
                    updatedAt: asDate(customer.updatedAt) ?? new Date()
                };

                const existingById = customer.id
                    ? await prisma.customer.findUnique({ where: { id: customer.id } })
                    : null;

                if (existingById) {
                    const phoneConflict =
                        phoneVariants.length > 0
                            ? await prisma.customer.findFirst({
                                  where: {
                                      phone: { in: phoneVariants },
                                      id: { not: existingById.id },
                                  },
                                  select: { id: true },
                              })
                            : null;

                    await prisma.customer.update({
                        where: { id: existingById.id },
                        data: phoneConflict ? { ...data, phone: existingById.phone } : data,
                    });
                } else {
                    const existingByPhone =
                        phoneVariants.length > 0
                            ? await prisma.customer.findFirst({
                                  where: { phone: { in: phoneVariants } },
                              })
                            : null;

                    if (existingByPhone) {
                        await prisma.customer.update({
                            where: { id: existingByPhone.id },
                            data: {
                                ...data,
                                phone: existingByPhone.phone || cleanPhone,
                            },
                        });
                    } else {
                        await prisma.customer.create({
                            data: customer.id ? { id: customer.id, ...data } : data,
                        });
                    }
                }

                synced++;
                if (customer.id) syncedIds.push(customer.id);
            } catch (custErr: any) {
                console.warn(`Customer sync row failed (${customer?.id || customer?.phone || 'unknown'}):`, custErr?.message || custErr);
                failedCustomers.push({
                    id: customer?.id,
                    phone: customer?.phone,
                    error: custErr?.message || 'Upsert failed',
                });
            }
        }

        if (customers.length > 0 && synced === 0) {
            return res.status(500).json({
                success: false,
                error: failedCustomers[0]?.error || 'All customers failed to sync',
                syncedIds: [],
                failed: failedCustomers,
            });
        }

        await prisma.auditLog.create({
            data: {
                action: 'SYNC_CUSTOMERS',
                details: `Synced ${synced}/${customers.length} customers from desktop`,
                userId: null
            }
        });

        try {
            const { getIO } = require('../socket');
            const io = getIO();
            const shopId = getShopId();
            io.to(`shop_${shopId}`).emit('customer:synced', { count: synced, timestamp: new Date() });
        } catch { /* socket optional */ }

        res.json({ success: true, synced, syncedIds, failed: failedCustomers, total: customers.length });
    } catch (error: any) {
        console.error('Customer sync error:', error);
        res.status(500).json({ error: error?.message || 'Customer sync failed' });
    }
});

// Set/reset one dedicated dashboard login from POS
router.post('/dashboard-user', async (req, res) => {
    try {
        const username = (req.body?.username || '').toString().trim();
        const password = (req.body?.password || '').toString();
        const name = (req.body?.name || username || 'Dashboard Admin').toString().trim();
        const role = (req.body?.role || 'ADMIN').toString().toUpperCase();

        if (!username || !password) {
            return res.status(400).json({ error: 'username and password are required' });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const existingDashboardUser = await prisma.user.findUnique({ where: { username } });
        const user = existingDashboardUser
            ? await prisma.user.update({
                where: { username },
                data: {
                    name,
                    role: role === 'ADMIN' ? 'ADMIN' : 'CASHIER',
                    password: passwordHash,
                    isActive: true
                }
            })
            : await prisma.user.create({
                data: {
                    username,
                    name,
                    role: role === 'ADMIN' ? 'ADMIN' : 'CASHIER',
                    password: passwordHash,
                    isActive: true
                }
            });

        await prisma.auditLog.create({
            data: {
                action: 'DASHBOARD_USER_SET',
                details: `Dashboard credentials set for ${username}`,
                userId: user.id
            }
        });

        res.json({ success: true, username: user.username });
    } catch (error: any) {
        console.error('Dashboard user set error:', error);
        res.status(500).json({ error: error?.message || 'Failed to set dashboard user' });
    }
});
// Sync Inventory from Desktop
router.post('/inventory', async (req, res) => {
    try {
        const { products } = req.body;
        if (!Array.isArray(products)) return res.status(400).json({ error: 'Invalid data' });

        console.log(`📦 Syncing ${products.length} products...`);
        const newProducts: any[] = [];
        const lowStockAlerts: Array<{
            variantId: string;
            productName: string;
            variantInfo: string;
            stock: number;
            minStock: number;
        }> = [];

        const incomingVariantIds = products
            .flatMap((p: any) => (Array.isArray(p.variants) ? p.variants : []))
            .map((v: any) => v.id)
            .filter(Boolean);
        const existingVariants = incomingVariantIds.length > 0
            ? await prisma.productVariant.findMany({
                where: { id: { in: incomingVariantIds } },
                select: { id: true, stock: true, minStock: true }
            })
            : [];
        const prevVariantMap = new Map(existingVariants.map(v => [v.id, v]));

        // Hoist category and product existence lookups once per batch
        const uniqueCategoryNames = Array.from(new Set(products.map((p: any) => p?.category?.name).filter(Boolean)));
        const existingCategories = uniqueCategoryNames.length > 0
            ? await prisma.category.findMany({ where: { name: { in: uniqueCategoryNames } } })
            : [];
        const categoryMap = new Map(existingCategories.map(c => [c.name, c]));
        for (const catName of uniqueCategoryNames) {
            if (!categoryMap.has(catName)) {
                const createdCat = await prisma.category.upsert({
                    where: { name: catName },
                    update: {},
                    create: { name: catName }
                });
                categoryMap.set(catName, createdCat);
            }
        }

        const incomingProductIds = products.map((p: any) => (typeof p.id === 'string' && p.id.trim() ? p.id : null)).filter(Boolean);
        const existingProductIds = new Set(
            (incomingProductIds.length > 0
                ? await prisma.product.findMany({ where: { id: { in: incomingProductIds } }, select: { id: true } })
                : []
            ).map(p => p.id)
        );

        for (const p of products) {
            // 1. Resolve pre-synced Category
            const catName = p?.category?.name || 'General';
            let category = categoryMap.get(catName);
            if (!category) {
                category = await prisma.category.upsert({
                    where: { name: catName },
                    update: {},
                    create: { name: catName }
                });
                categoryMap.set(catName, category);
            }

            // 2. Sync Product by stable desktop ID when available.
            const productId = typeof p.id === 'string' && p.id.trim() ? p.id : undefined;
            const existsById = Boolean(productId && existingProductIds.has(productId));
            let existingProduct = existsById ? { id: productId! } : null;

            if (!productId) {
                existingProduct = await prisma.product.findFirst({
                    where: { name: p.name, categoryId: category.id },
                    select: { id: true }
                });
            }

            const isBrandNew = !existingProduct;
            if (isBrandNew) {
                const firstVar = Array.isArray(p.variants) && p.variants.length > 0 ? p.variants[0] : null;
                newProducts.push({
                    id: productId || p.name,
                    name: p.name,
                    price: firstVar ? (firstVar.sellingPrice || firstVar.mrp || 0) : 0,
                    category: p.category?.name || 'General'
                });
            }

            let product;
            if (productId) {
                product = await prisma.product.upsert({
                    where: { id: productId },
                    update: {
                        name: p.name,
                        description: p.description ?? null,
                        categoryId: category.id,
                        taxRate: p.taxRate,
                        hsn: p.hsn,
                        isActive: p.isActive ?? true
                    },
                    create: {
                        id: productId,
                        name: p.name,
                        description: p.description ?? null,
                        categoryId: category.id,
                        taxRate: p.taxRate,
                        hsn: p.hsn,
                        isActive: p.isActive ?? true
                    }
                });
            } else {
                product = existingProduct
                    ? await prisma.product.update({
                        where: { id: existingProduct.id },
                        data: {
                            name: p.name,
                            description: p.description ?? null,
                            categoryId: category.id,
                            taxRate: p.taxRate,
                            hsn: p.hsn,
                            isActive: p.isActive ?? true
                        }
                    })
                    : await prisma.product.create({
                        data: {
                            name: p.name,
                            description: p.description ?? null,
                            categoryId: category.id,
                            taxRate: p.taxRate,
                            hsn: p.hsn,
                            isActive: p.isActive ?? true
                        }
                    });
            }

            // 3. Sync Variants
            for (const v of p.variants) {
                const prevVariant = prevVariantMap.get(v.id);
                const nextMinStock = Number(v.minStock ?? prevVariant?.minStock ?? 5);
                const nextStock = Number(v.stock ?? 0);
                if (
                    prevVariant &&
                    (v.isActive ?? true) &&
                    prevVariant.stock > nextMinStock &&
                    nextStock <= nextMinStock
                ) {
                    const variantLabel = [v.size, v.color].filter(Boolean).join(' / ');
                    lowStockAlerts.push({
                        variantId: v.id,
                        productName: p.name,
                        variantInfo: variantLabel,
                        stock: nextStock,
                        minStock: nextMinStock,
                    });
                }

                const validConfidence = ['VERIFIED', 'RECONSTRUCTED', 'ESTIMATED', 'CATALOGUE', 'FIFO_LOT', 'LAST_PURCHASE', 'UNKNOWN'];
                const costConfidence =
                    typeof v.costConfidence === 'string' && validConfidence.includes(v.costConfidence.toUpperCase())
                        ? v.costConfidence.toUpperCase()
                        : Number(v.costPrice || 0) > 0
                            ? 'CATALOGUE'
                            : 'UNKNOWN';

                await prisma.productVariant.upsert({
                    where: { id: v.id },
                    update: {
                        productId: product.id,
                        stock: v.stock,
                        sellingPrice: v.sellingPrice,
                        mrp: v.mrp,
                        barcode: v.barcode,
                        sku: v.sku,
                        size: v.size,
                        color: v.color,
                        costPrice: v.costPrice,
                        minStock: v.minStock ?? 5,
                        isActive: v.isActive, // Respect Desktop status
                        ...(typeof v.isPrepared === 'boolean' ? { isPrepared: v.isPrepared } : {}),
                        ...(typeof v.isTracked === 'boolean' ? { isTracked: v.isTracked } : {}),
                        ...(typeof v.costConfidence === 'string' ? { costConfidence } : {}),
                        ...(v.lastSupplierName !== undefined ? { lastSupplierName: v.lastSupplierName || null } : {}),
                        ...(v.lastPurchaseUnitCost !== undefined
                            ? { lastPurchaseUnitCost: Number(v.lastPurchaseUnitCost) || null }
                            : {}),
                        ...(v.lastPurchasedAt ? { lastPurchasedAt: asDate(v.lastPurchasedAt) ?? null } : {}),
                    },
                    create: {
                        id: v.id,
                        productId: product.id,
                        sku: v.sku,
                        barcode: v.barcode,
                        size: v.size,
                        color: v.color,
                        mrp: v.mrp,
                        sellingPrice: v.sellingPrice,
                        costPrice: v.costPrice || 0,
                        stock: v.stock,
                        minStock: v.minStock ?? 5,
                        isActive: v.isActive ?? true,
                        isPrepared: Boolean(v.isPrepared),
                        isTracked: Boolean(v.isTracked),
                        costConfidence,
                        lastSupplierName: v.lastSupplierName || null,
                        lastPurchaseUnitCost: v.lastPurchaseUnitCost != null ? Number(v.lastPurchaseUnitCost) || null : null,
                        lastPurchasedAt: asDate(v.lastPurchasedAt) ?? null,
                    }
                });

                const hasGarmentMeta =
                    typeof v.isPrepared === 'boolean' ||
                    ['brand', 'fabric', 'quality', 'pattern', 'sleeve', 'fit', 'collar', 'pocket', 'styleRef', 'formattedDescription', 'metadata'].some(
                        (k) => v[k] !== undefined && v[k] !== null && v[k] !== ''
                    );
                if (hasGarmentMeta && prisma.productVariantGarmentProfile) {
                    const metaJson =
                        v.metadata == null
                            ? null
                            : typeof v.metadata === 'string'
                                ? v.metadata
                                : JSON.stringify(v.metadata);
                    await prisma.productVariantGarmentProfile.upsert({
                        where: { variantId: v.id },
                        update: {
                            isPrepared: Boolean(v.isPrepared),
                            brand: v.brand ?? null,
                            fabric: v.fabric ?? null,
                            quality: v.quality ?? null,
                            pattern: v.pattern ?? null,
                            sleeve: v.sleeve ?? null,
                            fit: v.fit ?? null,
                            collar: v.collar ?? null,
                            pocket: v.pocket ?? null,
                            styleRef: v.styleRef ?? null,
                            formattedDescription: v.formattedDescription ?? null,
                            metadataJson: metaJson,
                        },
                        create: {
                            variantId: v.id,
                            isPrepared: Boolean(v.isPrepared),
                            brand: v.brand ?? null,
                            fabric: v.fabric ?? null,
                            quality: v.quality ?? null,
                            pattern: v.pattern ?? null,
                            sleeve: v.sleeve ?? null,
                            fit: v.fit ?? null,
                            collar: v.collar ?? null,
                            pocket: v.pocket ?? null,
                            styleRef: v.styleRef ?? null,
                            formattedDescription: v.formattedDescription ?? null,
                            metadataJson: metaJson,
                        },
                    });
                }
            }
        }

        // Dispatch Push Notifications for New Products
        try {
            const { notificationService } = require('../services/notificationService');
            const shopId = getShopId();

            // New Product Alerts (guard against spamming on mass initial sync)
            if (newProducts.length === 1) {
                const np = newProducts[0];
                const formattedPrice = np.price % 1 === 0 ? np.price.toFixed(0) : np.price.toFixed(2);
                await notificationService.send({
                    shopId,
                    type: 'product_added',
                    title: 'New Product Added',
                    message: `${np.name} • ₹${formattedPrice}`,
                    referenceId: np.id,
                    metadata: {
                        name: np.name,
                        sellingPrice: np.price,
                        category: np.category
                    }
                });
                console.log(`📱 Product added notification: ${np.name}`);
            } else if (newProducts.length > 1 && newProducts.length <= 3) {
                for (const np of newProducts) {
                    const formattedPrice = np.price % 1 === 0 ? np.price.toFixed(0) : np.price.toFixed(2);
                    await notificationService.send({
                        shopId,
                        type: 'product_added',
                        title: 'New Product Added',
                        message: `${np.name} • ₹${formattedPrice}`,
                        referenceId: np.id,
                        metadata: {
                            name: np.name,
                            sellingPrice: np.price,
                            category: np.category
                        }
                    });
                }
                console.log(`📱 ${newProducts.length} product added notifications sent.`);
            } else if (newProducts.length > 3) {
                await notificationService.send({
                    shopId,
                    type: 'product_added',
                    title: 'New Products Added',
                    message: `${newProducts.length} new products added to catalog`,
                    metadata: { count: newProducts.length }
                });
                console.log(`📱 Batch product added notification: ${newProducts.length} products`);
            }

            // Low Stock Alerts (triggered only when variant newly crosses below minStock)
            if (lowStockAlerts.length >= 1 && lowStockAlerts.length <= 3) {
                for (const alert of lowStockAlerts) {
                    const vSuffix = alert.variantInfo ? ` (${alert.variantInfo})` : '';
                    await notificationService.send({
                        shopId,
                        type: 'low_stock',
                        title: 'Low Stock Alert',
                        message: `${alert.productName}${vSuffix}: only ${alert.stock} left (Min: ${alert.minStock})`,
                        referenceId: alert.variantId,
                        metadata: alert
                    });
                }
            } else if (lowStockAlerts.length > 3) {
                await notificationService.send({
                    shopId,
                    type: 'low_stock',
                    title: 'Low Stock Alert',
                    message: `${lowStockAlerts.length} items dropped to low stock levels`,
                    metadata: { count: lowStockAlerts.length, items: lowStockAlerts.slice(0, 5) }
                });
            }
        } catch (notifErr) {
            console.error('Inventory notification trigger error:', notifErr);
        }

        // Log the sync
        await prisma.auditLog.create({
            data: {
                action: 'SYNC_INVENTORY',
                details: `Synced ${products.length} products from desktop`,
                userId: null
            }
        });

        invalidateCloudOverviewCache();
        const requestedMetaVersion = Number(req.body?.catalogueMetadataVersion || 0);
        res.json({
            success: true,
            count: products.length,
            ...(requestedMetaVersion >= 1 ? { catalogueMetadataVersion: 1 } : { catalogueMetadataVersion: 1 }),
        });
    } catch (error: any) {
        console.error('Inventory sync error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Sync Inventory Movements from Desktop (batched pre-fetch + createMany to eliminate N+1 bottlenecks)
router.post('/inventory-movements', async (req, res) => {
    try {
        const { movements, isBulkSync } = req.body;
        if (!Array.isArray(movements)) return res.status(400).json({ error: 'Invalid data' });

        const skipped: string[] = [];
        const validMovements: any[] = [];
        for (const m of movements) {
            if (!m?.id || !m?.variantId) {
                skipped.push(m?.id || 'missing_variant');
            } else {
                validMovements.push(m);
            }
        }

        if (validMovements.length === 0) {
            return res.json({ success: true, synced: 0, total: movements.length, skipped });
        }

        // 1. Ensure all referenced variants exist in 1 batch lookup instead of N queries
        const uniqueVariantIds = Array.from(new Set(validMovements.map((m) => String(m.variantId))));
        const existingVariants = await prisma.productVariant.findMany({
            where: { id: { in: uniqueVariantIds } },
            select: { id: true }
        });
        const existingVariantSet = new Set(existingVariants.map((v) => v.id));
        for (const vid of uniqueVariantIds) {
            if (!existingVariantSet.has(vid)) {
                const sample = validMovements.find((m) => String(m.variantId) === vid) || {};
                await ensureVariantExists(vid, sample);
                existingVariantSet.add(vid);
            }
        }

        // 2. Separate brand-new movements (single createMany) from existing ones (update)
        const movementIds = validMovements.map((m) => String(m.id));
        const existingMovements = await prisma.inventoryMovement.findMany({
            where: { id: { in: movementIds } },
            select: { id: true }
        });
        const existingIdSet = new Set(existingMovements.map((m) => m.id));

        const toCreate = [];
        const toUpdate = [];
        for (const m of validMovements) {
            const payload = {
                variantId: m.variantId,
                type: m.type || 'ADJUSTMENT',
                quantity: m.quantity ?? 0,
                reason: m.reason ?? null,
                reference: m.reference ?? null,
                createdBy: m.createdBy || 'sync',
                createdAt: asDate(m.createdAt) ?? new Date()
            };
            if (existingIdSet.has(m.id)) {
                toUpdate.push({ id: m.id, ...payload });
            } else {
                toCreate.push({ id: m.id, ...payload });
            }
        }

        if (toCreate.length > 0) {
            await prisma.inventoryMovement.createMany({
                data: toCreate,
                skipDuplicates: true
            });
        }

        for (let i = 0; i < toUpdate.length; i += 20) {
            await Promise.all(
                toUpdate.slice(i, i + 20).map((m) =>
                    prisma.inventoryMovement.update({
                        where: { id: m.id },
                        data: {
                            variantId: m.variantId,
                            type: m.type,
                            quantity: m.quantity,
                            reason: m.reason,
                            reference: m.reference,
                            createdBy: m.createdBy,
                            createdAt: m.createdAt
                        }
                    })
                )
            );
        }

        const synced = validMovements.length;
        if (!isBulkSync) {
            await prisma.auditLog.create({
                data: {
                    action: 'SYNC_INVENTORY_MOVEMENTS',
                    details: `Synced ${synced}/${movements.length} inventory movements from desktop${skipped.length ? `, skipped: ${skipped.join(', ')}` : ''}`,
                    userId: null
                }
            });
        }

        res.json({ success: true, synced, total: movements.length, skipped });
    } catch (error: any) {
        console.error('Inventory movement sync error:', error);
        res.status(500).json({ error: error?.message || 'Inventory movement sync failed' });
    }
});

// Sync Exchanges from Desktop
router.post('/exchanges', async (req, res) => {
    try {
        const { exchanges } = req.body;
        if (!Array.isArray(exchanges)) return res.status(400).json({ error: 'Invalid data' });

        // Load existing exchanges to avoid duplicate notifications on re-syncs
        const exchangeIds = exchanges.map((e: any) => e.id).filter(Boolean);
        const existingExchanges = await prisma.exchange.findMany({
            where: { id: { in: exchangeIds } },
            select: { id: true }
        });
        const existingExchangeIds = new Set(existingExchanges.map(e => e.id));

        let synced = 0;
        const skipped: string[] = [];
        for (const exchange of exchanges) {
            const originalInvoiceId = exchange.originalInvoiceId || exchange.saleId || exchange.invoiceId;
            if (!exchange.id || !originalInvoiceId) {
                skipped.push(exchange.id || 'missing_invoice');
                continue;
            }

            const sale = await prisma.sale.findUnique({ where: { id: originalInvoiceId } });
            if (!sale) {
                skipped.push(exchange.id);
                continue;
            }

            const isNewExchange = !existingExchangeIds.has(exchange.id);

            if (Array.isArray(exchange.items)) {
                await prisma.exchangeItem.deleteMany({ where: { exchangeId: exchange.id } });
            }
            if (Array.isArray(exchange.payments)) {
                await prisma.exchangePayment.deleteMany({ where: { exchangeId: exchange.id } });
            }
            await prisma.exchange.upsert({
                where: { id: exchange.id },
                update: {
                    originalInvoiceId,
                    exchangeDate: asDate(exchange.exchangeDate || exchange.createdAt) ?? new Date(),
                    differenceAmount: exchange.differenceAmount ?? 0,
                    notes: exchange.notes ?? null,
                    createdBy: exchange.createdBy || 'sync'
                },
                create: {
                    id: exchange.id,
                    originalInvoiceId,
                    exchangeDate: asDate(exchange.exchangeDate || exchange.createdAt) ?? new Date(),
                    differenceAmount: exchange.differenceAmount ?? 0,
                    notes: exchange.notes ?? null,
                    createdBy: exchange.createdBy || 'sync'
                }
            });

            if (Array.isArray(exchange.items) && exchange.items.length > 0) {
                await prisma.exchangeItem.createMany({
                    data: exchange.items.map((item: any) => ({
                        id: item.id,
                        exchangeId: exchange.id,
                        returnedItemId: item.returnedItemId ?? null,
                        returnedQty: item.returnedQty ?? 0,
                        newItemId: item.newItemId ?? null,
                        newQty: item.newQty ?? 0,
                        priceDiff: item.priceDiff ?? 0
                    }))
                });
            }

            if (Array.isArray(exchange.payments) && exchange.payments.length > 0) {
                await prisma.exchangePayment.createMany({
                    data: exchange.payments.map((payment: any) => ({
                        id: payment.id,
                        exchangeId: exchange.id,
                        paymentMode: payment.paymentMode || 'CASH',
                        amount: payment.amount ?? 0,
                        createdAt: asDate(payment.createdAt) ?? new Date()
                    }))
                });
            }

            if (isNewExchange) {
                try {
                    const { getIO } = require('../socket');
                    const { notificationService } = require('../services/notificationService');
                    const io = getIO();
                    const shopId = getShopId();

                    // Emit live socket to refresh dashboard pages
                    io.to(`shop_${shopId}`).emit('sale:updated', {
                        id: sale.id,
                        billNo: sale.billNo,
                        timestamp: new Date()
                    });

                    // Send OS-level push notification
                    const diffFormatted = exchange.differenceAmount % 1 === 0 ? exchange.differenceAmount.toFixed(0) : exchange.differenceAmount.toFixed(2);
                    await notificationService.send({
                        shopId,
                        type: 'invoice_updated',
                        title: 'Invoice Updated',
                        message: `Bill #${sale.billNo} was updated (Exchange diff: ₹${diffFormatted})`,
                        referenceId: sale.id,
                        metadata: {
                            billNo: sale.billNo,
                            amount: sale.grandTotal,
                            differenceAmount: exchange.differenceAmount,
                            notes: exchange.notes
                        }
                    });
                } catch (e) {
                    console.error("Exchange notification trigger error:", e);
                }
            }

            synced++;
        }

        res.json({ success: true, synced, total: exchanges.length, skipped });
    } catch (error: any) {
        console.error('Exchange sync error:', error);
        res.status(500).json({ error: error?.message || 'Exchange sync failed' });
    }
});

// Sync Refunds from Desktop
router.post('/refunds', async (req, res) => {
    try {
        const { refunds } = req.body;
        if (!Array.isArray(refunds)) return res.status(400).json({ error: 'Invalid data' });

        // Load existing refunds to avoid duplicate notifications on re-syncs
        const refundIds = refunds.map((r: any) => r.id).filter(Boolean);
        const existingRefunds = await prisma.refund.findMany({
            where: { id: { in: refundIds } },
            select: { id: true }
        });
        const existingRefundIds = new Set(existingRefunds.map(r => r.id));

        let synced = 0;
        const skipped: string[] = [];
        for (const refund of refunds) {
            const originalInvoiceId = refund.originalInvoiceId || refund.saleId || refund.invoiceId;
            if (!refund.id || !originalInvoiceId) {
                skipped.push(refund.id || 'missing_invoice');
                continue;
            }

            const sale = await prisma.sale.findUnique({ where: { id: originalInvoiceId } });
            if (!sale) {
                skipped.push(refund.id);
                continue;
            }

            const isNewRefund = !existingRefundIds.has(refund.id);

            if (Array.isArray(refund.items)) {
                await prisma.refundItem.deleteMany({ where: { refundId: refund.id } });
            }
            if (Array.isArray(refund.payments)) {
                await prisma.refundPayment.deleteMany({ where: { refundId: refund.id } });
            }
            await prisma.refund.upsert({
                where: { id: refund.id },
                update: {
                    originalInvoiceId,
                    refundDate: asDate(refund.refundDate || refund.createdAt) ?? new Date(),
                    totalRefundAmount: refund.totalRefundAmount ?? refund.amount ?? 0,
                    reason: refund.reason || 'Synced refund',
                    createdBy: refund.createdBy || 'sync'
                },
                create: {
                    id: refund.id,
                    originalInvoiceId,
                    refundDate: asDate(refund.refundDate || refund.createdAt) ?? new Date(),
                    totalRefundAmount: refund.totalRefundAmount ?? refund.amount ?? 0,
                    reason: refund.reason || 'Synced refund',
                    createdBy: refund.createdBy || 'sync'
                }
            });

            if (Array.isArray(refund.items) && refund.items.length > 0) {
                for (const item of refund.items) {
                    if (item.variantId) await ensureVariantExists(item.variantId, item);
                }
                await prisma.refundItem.createMany({
                    data: refund.items
                        .filter((item: any) => item.variantId)
                        .map((item: any) => ({
                            id: item.id,
                            refundId: refund.id,
                            variantId: item.variantId,
                            quantity: item.quantity ?? 0,
                            amount: item.amount ?? 0
                        }))
                });
            }

            if (Array.isArray(refund.payments) && refund.payments.length > 0) {
                await prisma.refundPayment.createMany({
                    data: refund.payments.map((payment: any) => ({
                        id: payment.id,
                        refundId: refund.id,
                        paymentMode: payment.paymentMode || 'CASH',
                        amount: payment.amount ?? 0,
                        createdAt: asDate(payment.createdAt) ?? new Date()
                    }))
                });
            }

            if (isNewRefund) {
                try {
                    const { getIO } = require('../socket');
                    const { notificationService } = require('../services/notificationService');
                    const io = getIO();
                    const shopId = getShopId();

                    // Emit live socket to refresh dashboard pages
                    io.to(`shop_${shopId}`).emit('sale:updated', {
                        id: sale.id,
                        billNo: sale.billNo,
                        timestamp: new Date()
                    });

                    // Send OS-level push notification
                    const refundAmtNum = Number(refund.totalRefundAmount ?? refund.amount ?? 0);
                    await notificationService.send({
                        shopId,
                        type: 'invoice_updated',
                        title: 'Invoice Refunded',
                        message: `Bill #${sale.billNo} • Refunded ₹${refundAmtNum.toFixed(2)}`,
                        referenceId: sale.id,
                        metadata: {
                            billNo: sale.billNo,
                            amount: sale.grandTotal,
                            refundAmount: refundAmtNum,
                            reason: refund.reason
                        }
                    });
                } catch (e) {
                    console.error("Refund notification trigger error:", e);
                }
            }

            synced++;
        }

        res.json({ success: true, synced, total: refunds.length, skipped });
    } catch (error: any) {
        console.error('Refund sync error:', error);
        res.status(500).json({ error: error?.message || 'Refund sync failed' });
    }
});

// Cleanup Empty Placeholders
router.post('/cleanup-placeholders', async (req, res) => {
    try {
        console.log('ðŸ§¹ Cleanup: checking for empty placeholders...');

        // 1. Find all Placeholder Products
        const placeholders = await prisma.product.findMany({
            where: {
                name: { contains: '(Sync Placeholder)' }
            },
            include: {
                variants: true
            }
        });

        let deletedCount = 0;

        for (const p of placeholders) {
            if (p.variants.length === 0) {
                await prisma.product.delete({ where: { id: p.id } });
                deletedCount++;
            }
        }

        console.log(`âœ… Cleanup complete. Deleted ${deletedCount} placeholders.`);
        res.json({ success: true, deleted: deletedCount, totalChecked: placeholders.length });

    } catch (error: any) {
        console.error('Cleanup error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Sync Settings from Desktop
router.post('/settings', async (req, res) => {
    try {
        const { settings } = req.body;
        if (!Array.isArray(settings)) return res.status(400).json({ error: 'Invalid data' });

        console.log(`ðŸ“¡ Cloud receiving ${settings.length} settings...`);

        for (const setting of settings) {
            await prisma.setting.upsert({
                where: { key: setting.key },
                update: {
                    value: setting.value
                },
                create: {
                    key: setting.key,
                    value: setting.value
                }
            });
        }

        res.json({ success: true, count: settings.length });
    } catch (error: any) {
        console.error('Settings sync error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Sync Audit Logs from Desktop
router.post('/audit', async (req, res) => {
    try {
        const { logs } = req.body;
        if (!Array.isArray(logs)) return res.status(400).json({ error: 'Invalid data' });

        console.log(`📡 Cloud receiving ${logs.length} audit logs...`);

        // Load existing logs to prevent duplicate notifications on re-syncs
        const logIds = logs.map((l: any) => l.id).filter(Boolean);
        const existingLogs = await prisma.auditLog.findMany({
            where: { id: { in: logIds } },
            select: { id: true }
        });
        const existingLogIds = new Set(existingLogs.map(l => l.id));

        const newlyAddedLogs: any[] = [];
        const newlyAddedSecurityLogs: any[] = [];
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

        // Actions that warrant dedicated security alerts (exclude routine drawer/shift/adjustment ops and sale events already notified cleanly)
        const SECURITY_ACTIONS = [
            'DELETE', 'OVERRIDE',
            'PASSWORD', 'PERMISSION', 'ROLE'
        ];

        const formatAuditNotificationMessage = (userName: string, rawDetails: unknown): string => {
            const text = String(rawDetails ?? '').trim();
            if (!text) return `${userName} recorded an event`;
            if (text.startsWith('{') || text.startsWith('[')) {
                try {
                    const parsed = JSON.parse(text);
                    if (typeof parsed?.summary === 'string' && parsed.summary.trim()) {
                        return `${userName}: ${parsed.summary.trim()}`;
                    }
                    if (typeof parsed?.details === 'string' && parsed.details.trim()) {
                        return `${userName}: ${parsed.details.trim()}`;
                    }
                    if (typeof parsed?.reason === 'string' && parsed.reason.trim()) {
                        return `${userName}: ${parsed.reason.trim()}`;
                    }
                    if (parsed?.billNo) {
                        return `${userName} modified Bill #${parsed.billNo}`;
                    }
                } catch {
                    // Fall through to raw text
                }
            }
            return `${userName}: ${text}`;
        };

        for (const log of logs) {
            let finalUserId: string | null = null;

            if (log.userId) {
                const existingById = await prisma.user.findUnique({
                    where: { id: log.userId }
                });
                if (existingById) {
                    finalUserId = existingById.id;
                }
            }

            // Ensure User exists (if linked), then use the cloud user's ID.
            if (log.user) {
                const username = (log.user.username || '').toString().trim();
                if (username) {
                    const existingAuditUser = await prisma.user.findUnique({
                        where: { username }
                    });
                    const auditUser = existingAuditUser
                        ? await prisma.user.update({
                            where: { username },
                            data: {
                                name: log.user.name || username,
                                role: log.user.role || existingAuditUser.role || 'CASHIER',
                                isActive: log.user.isActive !== false
                            }
                        })
                        : await (async () => {
                            const fallbackHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
                            return prisma.user.create({
                                data: {
                                    id: log.user.id || undefined,
                                    username,
                                    name: log.user.name || username,
                                    role: log.user.role || 'CASHIER', // Fallback
                                    password: log.user.password || fallbackHash,
                                    isActive: true
                                }
                            });
                        })();

                    finalUserId = auditUser.id;
                }
            }

            const isNewLog = !existingLogIds.has(log.id);

            const createdRow = await prisma.auditLog.upsert({
                where: { id: log.id },
                update: {},
                create: {
                    id: log.id,
                    action: log.action,
                    details: log.details,
                    userId: finalUserId,
                    createdAt: new Date(log.createdAt)
                },
                include: {
                    user: { select: { name: true, username: true, role: true } }
                }
            });

            if (isNewLog) {
                newlyAddedLogs.push(createdRow);
                const isRecent = new Date(log.createdAt) > twentyFourHoursAgo;
                const actionUpper = String(log.action || '').toUpperCase();
                const isSecurityAction = SECURITY_ACTIONS.some(act => actionUpper.includes(act));
                if (isSecurityAction && isRecent) {
                    newlyAddedSecurityLogs.push({ ...log, user: createdRow.user || log.user });
                }
            }
        }

        // Trigger notifications and sockets
        if (newlyAddedLogs.length > 0) {
            try {
                const { getIO } = require('../socket');
                const { notificationService } = require('../services/notificationService');
                const io = getIO();
                const shopId = getShopId();

                // Emit full newly synced audit logs so Activity Log UI can prepend directly
                io.to(`shop_${shopId}`).emit('audit:new', {
                    count: newlyAddedLogs.length,
                    logs: newlyAddedLogs,
                    timestamp: new Date()
                });

                for (const log of newlyAddedSecurityLogs) {
                    const userName = log.user?.name || 'Staff';
                    const formattedAction = String(log.action || 'AUDIT')
                        .replace(/_/g, ' ')
                        .toLowerCase()
                        .replace(/\b\w/g, (c: string) => c.toUpperCase());

                    await notificationService.send({
                        shopId,
                        type: 'audit_alert',
                        title: `Security Alert: ${formattedAction}`,
                        message: formatAuditNotificationMessage(userName, log.details),
                        referenceId: log.id,
                        metadata: {
                            action: log.action,
                            userName,
                            route: 'activity'
                        }
                    });
                    console.log(`📱 Audit notification triggered: ${log.action}`);
                }
            } catch (e) {
                console.error("Audit log notification trigger error:", e);
            }
        }

        res.json({ success: true, count: logs.length });
    } catch (error: any) {
        console.error('Audit Log Sync Error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Sync cash registers and manual cash drawer transactions from Desktop POS
router.post('/cash-drawer', async (req, res) => {
    try {
        const { registers, openRegisterIds, purgeStaleOpenIds } = req.body;
        if (!Array.isArray(registers)) {
            return res.status(400).json({ error: 'Invalid registers payload' });
        }

        let purgedCount = 0;
        if (Array.isArray(purgeStaleOpenIds) && purgeStaleOpenIds.length > 0) {
            const delResult = await prisma.cashRegister.deleteMany({
                where: {
                    id: { in: purgeStaleOpenIds.map(String).filter(Boolean) },
                    status: 'OPEN'
                }
            });
            purgedCount = delResult.count;
        }

        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const closedAlerts: Array<{
            id: string;
            date: string;
            closingExpected: number;
            closingActual: number;
            difference: number;
        }> = [];
        let latestReg: { date: string; status: string; difference: number | null } | null = null;

        for (const reg of registers) {
            if (!reg?.id || !reg?.date) continue;

            const prev = await prisma.cashRegister.findUnique({
                where: { id: reg.id },
                select: { status: true, closingActual: true }
            });

            const txs = Array.isArray(reg.transactions) ? reg.transactions : [];
            const txIds = txs.map((t: any) => String(t.id)).filter(Boolean);

            await prisma.$transaction(async (tx) => {
                const parsedOpenedAt = asDate(reg.openedAt) ?? new Date();
                const parsedClosedAt = asDate(reg.closedAt) ?? null;

                await tx.cashRegister.upsert({
                    where: { id: reg.id },
                    update: {
                        date: String(reg.date),
                        openedAt: parsedOpenedAt,
                        closedAt: parsedClosedAt,
                        openingFloat: Number(reg.openingFloat || 0),
                        closingExpected: reg.closingExpected != null ? Number(reg.closingExpected) : null,
                        closingActual: reg.closingActual != null ? Number(reg.closingActual) : null,
                        difference: reg.difference != null ? Number(reg.difference) : null,
                        status: String(reg.status || 'OPEN'),
                        notes: reg.notes ? String(reg.notes) : null
                    },
                    create: {
                        id: reg.id,
                        date: String(reg.date),
                        openedAt: parsedOpenedAt,
                        closedAt: parsedClosedAt,
                        openingFloat: Number(reg.openingFloat || 0),
                        closingExpected: reg.closingExpected != null ? Number(reg.closingExpected) : null,
                        closingActual: reg.closingActual != null ? Number(reg.closingActual) : null,
                        difference: reg.difference != null ? Number(reg.difference) : null,
                        status: String(reg.status || 'OPEN'),
                        notes: reg.notes ? String(reg.notes) : null
                    }
                });

                await tx.cashDrawerTx.deleteMany({
                    where: {
                        registerId: reg.id,
                        ...(txIds.length > 0 ? { id: { notIn: txIds } } : {})
                    }
                });

                for (const entry of txs) {
                    if (!entry?.id) continue;
                    const parsedTxCreatedAt = asDate(entry.createdAt) ?? new Date();
                    await tx.cashDrawerTx.upsert({
                        where: { id: String(entry.id) },
                        update: {
                            type: String(entry.type || 'CASH_OUT'),
                            category: String(entry.category || 'EXPENSE'),
                            amount: Number(entry.amount || 0),
                            note: String(entry.note || ''),
                            createdAt: parsedTxCreatedAt
                        },
                        create: {
                            id: String(entry.id),
                            registerId: reg.id,
                            type: String(entry.type || 'CASH_OUT'),
                            category: String(entry.category || 'EXPENSE'),
                            amount: Number(entry.amount || 0),
                            note: String(entry.note || ''),
                            createdAt: parsedTxCreatedAt
                        }
                    });
                }
            });

            if (!latestReg || String(reg.date) > latestReg.date) {
                latestReg = {
                    date: String(reg.date),
                    status: String(reg.status || 'OPEN'),
                    difference: reg.difference != null ? Number(reg.difference) : null
                };
            }

            const closedDate = asDate(reg.closedAt);
            const justClosed =
                String(reg.status || '').toUpperCase() === 'CLOSED' &&
                prev?.status !== 'CLOSED' &&
                closedDate &&
                closedDate > twentyFourHoursAgo;

            if (justClosed) {
                closedAlerts.push({
                    id: String(reg.id),
                    date: String(reg.date),
                    closingExpected: Number(reg.closingExpected || 0),
                    closingActual: Number(reg.closingActual || 0),
                    difference: Number(reg.difference || 0)
                });
            }
        }

        // Report any Cloud OPEN registers that are not present in Desktop's authoritative OPEN list
        let staleOpenIds: string[] = [];
        if (Array.isArray(openRegisterIds)) {
            const normalizedOpenIds = openRegisterIds.map(String).filter(Boolean);
            const extraOpen = await prisma.cashRegister.findMany({
                where: {
                    status: 'OPEN',
                    ...(normalizedOpenIds.length > 0 ? { id: { notIn: normalizedOpenIds } } : {})
                },
                select: { id: true }
            });
            staleOpenIds = extraOpen.map((r) => r.id);
        }

        if (registers.length > 0 || purgedCount > 0) {
            try {
                const { getIO } = require('../socket');
                const { notificationService } = require('../services/notificationService');
                const io = getIO();
                const shopId = getShopId();

                io.to(`shop_${shopId}`).emit('cash-drawer:updated', {
                    count: registers.length,
                    purgedCount,
                    latestDate: latestReg?.date,
                    latestStatus: latestReg?.status,
                    timestamp: new Date()
                });

                for (const closed of closedAlerts) {
                    const diffAbs = Math.abs(closed.difference);
                    const diffLabel = diffAbs < 1
                        ? 'Matched expected cash'
                        : `${closed.difference > 0 ? 'Excess' : 'Shortage'} of ₹${diffAbs.toFixed(2)}`;

                    await notificationService.send({
                        shopId,
                        type: 'cash_drawer',
                        title: `Register Closed (${closed.date})`,
                        message: `Actual ₹${closed.closingActual.toFixed(2)} vs Expected ₹${closed.closingExpected.toFixed(2)} — ${diffLabel}`,
                        referenceId: closed.id,
                        metadata: {
                            registerId: closed.id,
                            date: closed.date,
                            difference: closed.difference,
                            route: 'cash-drawer'
                        }
                    });
                }
            } catch (e) {
                console.error('Cash drawer sync notification error:', e);
            }
        }

        res.json({ success: true, count: registers.length, purgedCount, staleOpenIds });
    } catch (error: any) {
        console.error('Cash drawer sync error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Upload Desktop POS AI Store Manager Snapshot
router.post('/manager-snapshot', async (req, res) => {
    try {
        const { sourceBasis, throughDate, generatedAt, report } = req.body || {};
        if (!report || typeof report !== 'object') {
            return res.status(400).json({ success: false, error: 'Invalid manager snapshot payload.' });
        }

        const shopId = getShopId();
        await prisma.storeManagerSnapshot.upsert({
            where: { shopId },
            update: {
                sourceBasis: String(sourceBasis || 'DESKTOP_FULL'),
                throughDate: String(throughDate || new Date().toISOString().slice(0, 10)),
                reportJson: JSON.stringify(report),
                generatedAt: asDate(generatedAt) ?? new Date(),
                syncedAt: new Date(),
            },
            create: {
                shopId,
                sourceBasis: String(sourceBasis || 'DESKTOP_FULL'),
                throughDate: String(throughDate || new Date().toISOString().slice(0, 10)),
                reportJson: JSON.stringify(report),
                generatedAt: asDate(generatedAt) ?? new Date(),
                syncedAt: new Date(),
            },
        });

        invalidateCloudOverviewCache();
        res.json({ success: true });
    } catch (error: any) {
        console.error('Manager snapshot sync error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Pull pending Mobile Dashboard directives & anonymized WhatsApp/IG demand snippets
router.get('/manager-directives', async (_req, res) => {
    try {
        const shopId = getShopId();
        const now = new Date();
        if (typeof (prisma.managerDirective as any).updateMany === 'function') {
            await prisma.managerDirective
                .updateMany({
                    where: { shopId, status: 'PENDING_DESKTOP', expiresAt: { lt: now } } as any,
                    data: { status: 'EXPIRED', error: 'Directive expired before Shop PC sync.' },
                })
                .catch(() => undefined);
        }

        const [rawDirectives, recentInboundWa, recentIgComments, cfg] = await Promise.all([
            prisma.managerDirective.findMany({
                where: { shopId, status: 'PENDING_DESKTOP' },
                orderBy: { createdAt: 'asc' },
                take: 30,
            }),
            prisma.whatsAppMessage.findMany({
                where: { direction: 'INBOUND', type: 'text' },
                orderBy: { createdAt: 'desc' },
                take: 40,
                select: { body: true },
            }),
            prisma.socialCommentReply.findMany({
                where: { category: 'BUYING_INQUIRY' },
                orderBy: { createdAt: 'desc' },
                take: 25,
                select: { commentText: true },
            }),
            loadCloudManagerConfig(prisma).catch(() => ({ autoApplyMobileDirectives: false })),
        ]);

        const directives = (rawDirectives as any[]).filter(
            (d) => !d?.expiresAt || new Date(d.expiresAt).getTime() >= now.getTime()
        );

        const inquirySignals = [
            ...recentInboundWa.map((m) => maskPhonesInText(String(m.body || '').slice(0, 160))),
            ...recentIgComments.map((c) => maskPhonesInText(String(c.commentText || '').slice(0, 160))),
        ].filter(Boolean);

        res.json({
            success: true,
            autoApplyMobileDirectives: Boolean(cfg?.autoApplyMobileDirectives),
            directives,
            inquirySignals,
        });
    } catch (error: any) {
        console.error('Fetch manager directives error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Acknowledge Mobile Dashboard directives applied or failed on Desktop POS (guarded status transition)
router.post('/manager-directives/ack', async (req, res) => {
    try {
        const shopId = getShopId();
        const results = Array.isArray(req.body?.results) ? req.body.results : [];
        let updatedCount = 0;
        let skippedCount = 0;

        for (const r of results) {
            if (!r?.id) continue;
            const id = String(r.id);
            const existing: any = await (prisma.managerDirective as any)
                .findUnique?.({ where: { id } })
                .catch(() => null);
            if (existing && (existing.shopId !== shopId || existing.status !== 'PENDING_DESKTOP')) {
                skippedCount++;
                continue;
            }

            const prevAttempts = Number(existing?.attemptCount ?? 0);
            const nextAttempts = prevAttempts + 1;
            const errText = r.error ? maskPhonesInText(String(r.error).slice(0, 400)) : null;

            if (r.status === 'APPLIED') {
                const resUpdate = await prisma.managerDirective.updateMany({
                    where: { id, shopId, status: 'PENDING_DESKTOP' },
                    data: {
                        status: 'APPLIED',
                        error: null,
                        appliedAt: new Date(),
                        attemptCount: nextAttempts,
                    } as any,
                });
                if ((resUpdate as any)?.count === 0) skippedCount++;
                else updatedCount++;
            } else if (r.retryable === true && nextAttempts < 3) {
                const resUpdate = await prisma.managerDirective.updateMany({
                    where: { id, shopId, status: 'PENDING_DESKTOP' },
                    data: {
                        status: 'PENDING_DESKTOP',
                        error: errText || 'Transient Shop PC error — will retry on next sync',
                        attemptCount: nextAttempts,
                    } as any,
                });
                if ((resUpdate as any)?.count === 0) skippedCount++;
                else updatedCount++;
            } else {
                const resUpdate = await prisma.managerDirective.updateMany({
                    where: { id, shopId, status: 'PENDING_DESKTOP' },
                    data: {
                        status: 'FAILED',
                        error: errText || 'Failed to apply on Shop PC',
                        appliedAt: null,
                        attemptCount: nextAttempts,
                    } as any,
                });
                if ((resUpdate as any)?.count === 0) skippedCount++;
                else updatedCount++;
            }
        }
        invalidateCloudOverviewCache();
        res.json({ success: true, updated: updatedCount, skipped: skippedCount });
    } catch (error: any) {
        console.error('Ack manager directives error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Sync structured retail operations: Suppliers, Purchase Invoices + Lines, Categorized Expenses, Masked Credit Notes
router.post('/operations', async (req, res) => {
    try {
        const { suppliers = [], purchases = [], expenses = [], creditNotes = [] } = req.body || {};
        let supplierCount = 0;
        let purchaseCount = 0;
        let expenseCount = 0;
        let creditCount = 0;

        for (const s of Array.isArray(suppliers) ? suppliers : []) {
            const name = String(s?.name || '').trim();
            const key = String(s?.supplierKey || name.toLowerCase()).trim();
            if (!name || !key) continue;
            await prisma.supplier.upsert({
                where: { supplierKey: key },
                update: {
                    name,
                    phone: s.phone ? String(s.phone).slice(0, 40) : null,
                    gstin: s.gstin ? String(s.gstin).slice(0, 32) : null,
                    paymentTerms: s.paymentTerms ? String(s.paymentTerms).slice(0, 120) : null,
                    leadTimeDays: s.leadTimeDays != null ? Math.max(0, Math.round(Number(s.leadTimeDays))) : null,
                    moq: s.moq != null ? Math.max(1, Math.round(Number(s.moq))) : null,
                    notes: s.notes ? String(s.notes).slice(0, 400) : null,
                    isActive: s.isActive !== false,
                },
                create: {
                    ...(s.id ? { id: String(s.id) } : {}),
                    name,
                    supplierKey: key,
                    phone: s.phone ? String(s.phone).slice(0, 40) : null,
                    gstin: s.gstin ? String(s.gstin).slice(0, 32) : null,
                    paymentTerms: s.paymentTerms ? String(s.paymentTerms).slice(0, 120) : null,
                    leadTimeDays: s.leadTimeDays != null ? Math.max(0, Math.round(Number(s.leadTimeDays))) : null,
                    moq: s.moq != null ? Math.max(1, Math.round(Number(s.moq))) : null,
                    notes: s.notes ? String(s.notes).slice(0, 400) : null,
                    isActive: s.isActive !== false,
                },
            });
            supplierCount++;
        }

        for (const p of Array.isArray(purchases) ? purchases : []) {
            if (!p?.id || !p?.supplierName) continue;
            const sKey = String(p.supplierKey || p.supplierName).trim().toLowerCase();
            const sup = sKey
                ? await prisma.supplier.upsert({
                    where: { supplierKey: sKey },
                    update: { name: String(p.supplierName).trim() },
                    create: { name: String(p.supplierName).trim(), supplierKey: sKey },
                })
                : null;
            const lines = Array.isArray(p.lines) ? p.lines : [];
            await prisma.purchaseInvoiceSummary.upsert({
                where: { id: String(p.id) },
                update: {
                    supplierId: sup?.id || null,
                    supplierName: String(p.supplierName).trim(),
                    invoiceNumber: String(p.invoiceNumber || ''),
                    invoiceDate: String(p.invoiceDate || ''),
                    batchName: p.batchName ? String(p.batchName) : null,
                    discountPaise: Math.round(Number(p.discountPaise || 0)),
                    chargesPaise: Math.round(Number(p.chargesPaise || 0)),
                    totalPaise: Math.round(Number(p.totalPaise || 0)),
                    paidPaise: Math.round(Number(p.paidPaise || 0)),
                    duePaise: Math.max(0, Math.round(Number(p.duePaise || 0))),
                    status: String(p.status || 'ACTIVE'),
                    lineCount: Number(p.lineCount ?? lines.length),
                    totalUnits: Number(p.totalUnits ?? lines.reduce((sum: number, l: any) => sum + Number(l.quantity || 0), 0)),
                    syncedAt: new Date(),
                    lines: { deleteMany: {} },
                },
                create: {
                    id: String(p.id),
                    supplierId: sup?.id || null,
                    supplierName: String(p.supplierName).trim(),
                    invoiceNumber: String(p.invoiceNumber || ''),
                    invoiceDate: String(p.invoiceDate || ''),
                    batchName: p.batchName ? String(p.batchName) : null,
                    discountPaise: Math.round(Number(p.discountPaise || 0)),
                    chargesPaise: Math.round(Number(p.chargesPaise || 0)),
                    totalPaise: Math.round(Number(p.totalPaise || 0)),
                    paidPaise: Math.round(Number(p.paidPaise || 0)),
                    duePaise: Math.max(0, Math.round(Number(p.duePaise || 0))),
                    status: String(p.status || 'ACTIVE'),
                    lineCount: Number(p.lineCount ?? lines.length),
                    totalUnits: Number(p.totalUnits ?? lines.reduce((sum: number, l: any) => sum + Number(l.quantity || 0), 0)),
                    syncedAt: new Date(),
                },
            });
            if (lines.length > 0) {
                await prisma.purchaseLineSummary.createMany({
                    data: lines.map((l: any) => {
                        const qty = Math.max(1, Math.round(Number(l.quantity || 1)));
                        const landedTotal = Math.round(Number(l.landedTotalPaise || Number(l.unitCostPaise || 0) * qty));
                        return {
                            id: String(l.id),
                            purchaseId: String(p.id),
                            variantId: String(l.variantId),
                            productName: String(l.productName || l.name || 'Item'),
                            barcode: String(l.barcode || ''),
                            size: l.size ? String(l.size) : null,
                            quantity: qty,
                            unitCostPaise: Math.round(Number(l.unitCostPaise || 0)),
                            landedTotalPaise: landedTotal,
                            landedUnitCostPaise: Math.round(landedTotal / qty),
                            sellingPricePaise: Math.round(Number(l.sellingPricePaise || 0)),
                            mrpPaise: Math.round(Number(l.mrpPaise || 0)),
                            hsn: l.hsn ? String(l.hsn) : null,
                        };
                    }),
                });
            }
            purchaseCount++;
        }

        for (const e of Array.isArray(expenses) ? expenses : []) {
            if (!e?.id) continue;
            await prisma.shopExpenseSummary.upsert({
                where: { id: String(e.id) },
                update: {
                    expenseDate: String(e.expenseDate || ''),
                    category: String(e.category || 'OTHER'),
                    amountPaise: Math.round(Number(e.amountPaise || 0)),
                    note: String(e.note || '').slice(0, 300),
                    paymentSource: String(e.paymentSource || 'CASH_DRAWER'),
                    status: String(e.status || 'ACTIVE'),
                    syncedAt: new Date(),
                },
                create: {
                    id: String(e.id),
                    expenseDate: String(e.expenseDate || ''),
                    category: String(e.category || 'OTHER'),
                    amountPaise: Math.round(Number(e.amountPaise || 0)),
                    note: String(e.note || '').slice(0, 300),
                    paymentSource: String(e.paymentSource || 'CASH_DRAWER'),
                    status: String(e.status || 'ACTIVE'),
                    syncedAt: new Date(),
                },
            });
            expenseCount++;
        }

        for (const cn of Array.isArray(creditNotes) ? creditNotes : []) {
            if (!cn?.id || !cn?.code) continue;
            const phoneMasked = cn.customerPhoneMasked ? maskPhone(cn.customerPhoneMasked) : maskPhone(cn.customerPhone);
            await prisma.creditNoteSummary.upsert({
                where: { code: String(cn.code) },
                update: {
                    customerName: cn.customerName ? String(cn.customerName) : null,
                    customerPhoneMasked: phoneMasked,
                    originalBillNo: cn.originalBillNo ? String(cn.originalBillNo) : null,
                    amountPaise: Math.round(Number(cn.amountPaise || 0)),
                    remainingPaise: Math.round(Number(cn.remainingPaise || 0)),
                    reason: cn.reason ? String(cn.reason).slice(0, 200) : null,
                    status: String(cn.status || 'ACTIVE'),
                    createdAt: String(cn.createdAt || ''),
                    syncedAt: new Date(),
                },
                create: {
                    id: String(cn.id),
                    code: String(cn.code),
                    customerName: cn.customerName ? String(cn.customerName) : null,
                    customerPhoneMasked: phoneMasked,
                    originalBillNo: cn.originalBillNo ? String(cn.originalBillNo) : null,
                    amountPaise: Math.round(Number(cn.amountPaise || 0)),
                    remainingPaise: Math.round(Number(cn.remainingPaise || 0)),
                    reason: cn.reason ? String(cn.reason).slice(0, 200) : null,
                    status: String(cn.status || 'ACTIVE'),
                    createdAt: String(cn.createdAt || ''),
                    syncedAt: new Date(),
                },
            });
            creditCount++;
        }

        invalidateCloudOverviewCache();
        res.json({ success: true, supplierCount, purchaseCount, expenseCount, creditCount });
    } catch (error: any) {
        console.error('Operations sync error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

export default router;
