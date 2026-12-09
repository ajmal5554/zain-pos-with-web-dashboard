import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authMiddleware, type AuthRequest } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import { getIO } from '../socket';

const getShopId = () => process.env.SHOP_ID || 'default-shop';

const router = Router();
router.use(authMiddleware);

const requireCustomerRead = async (req: AuthRequest, res: any, next: any) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permViewSales || u.permViewReports || u.permEditSales || u.permManageUsers || u.permViewInsights),
        'Missing permission to view customers'
    );
    if (!actor) return;
    return next();
};

const requireCustomerWrite = async (req: AuthRequest, res: any, next: any) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permEditSales || u.permViewSales || u.permManageUsers),
        'Missing permission to modify customers'
    );
    if (!actor) return;
    return next();
};

const SALE_CUST_PREFIX = 'sale-cust-';
const SALE_CUST_NAME_PREFIX = 'sale-cust-name-';

function tenDigitPhone(raw: string | null | undefined): string {
    const digits = String(raw || '').replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
}

function isPlaceholderCustomerName(raw: string | null | undefined): boolean {
    const v = String(raw || '').trim().toLowerCase();
    return !v || v === 'walk-in' || v === 'walk-in customer' || v.startsWith('customer ');
}

interface UnifiedCustomerRow {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    gstin: string | null;
    createdAt: Date;
    updatedAt: Date;
    fromSales?: boolean;
}

async function getUnifiedCustomers(): Promise<UnifiedCustomerRow[]> {
    const [dbCustomers, sales] = await Promise.all([
        prisma.customer.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.sale.findMany({
            where: { status: { not: 'REPLACED' } },
            select: {
                customerName: true,
                customerPhone: true,
                createdAt: true,
                updatedAt: true,
            },
            orderBy: { createdAt: 'desc' },
        }),
    ]);

    const seenPhones = new Set<string>();
    const seenNamesWithoutPhone = new Set<string>();
    const result: UnifiedCustomerRow[] = [];

    for (const c of dbCustomers) {
        result.push({
            id: c.id,
            name: c.name,
            phone: c.phone,
            email: c.email,
            address: c.address,
            gstin: c.gstin,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            fromSales: false,
        });
        const k = tenDigitPhone(c.phone);
        if (k) {
            seenPhones.add(k);
        } else if (!isPlaceholderCustomerName(c.name)) {
            seenNamesWithoutPhone.add(c.name.trim().toLowerCase());
        }
    }

    const discoveredByPhone = new Map<string, UnifiedCustomerRow>();
    const discoveredByName = new Map<string, UnifiedCustomerRow>();

    for (const s of sales) {
        const rawPhone = String(s.customerPhone || '').trim();
        const phoneKey = tenDigitPhone(rawPhone);
        const rawName = String(s.customerName || '').trim();
        const genericName = isPlaceholderCustomerName(rawName);

        if (phoneKey && rawPhone.replace(/\D/g, '').length >= 10) {
            if (seenPhones.has(phoneKey)) continue;
            const existing = discoveredByPhone.get(phoneKey);
            if (!existing) {
                discoveredByPhone.set(phoneKey, {
                    id: `${SALE_CUST_PREFIX}${phoneKey}`,
                    name: genericName ? `Customer ${rawPhone}` : rawName,
                    phone: rawPhone,
                    email: null,
                    address: null,
                    gstin: null,
                    createdAt: s.createdAt,
                    updatedAt: s.updatedAt || s.createdAt,
                    fromSales: true,
                });
            } else {
                // Upgrade generic name if an earlier or later bill had the real customer name
                if (isPlaceholderCustomerName(existing.name) && !genericName) {
                    existing.name = rawName;
                }
            }
        } else if (!genericName) {
            const nameKey = rawName.toLowerCase();
            if (seenNamesWithoutPhone.has(nameKey) || discoveredByName.has(nameKey)) continue;
            discoveredByName.set(nameKey, {
                id: `${SALE_CUST_NAME_PREFIX}${Buffer.from(rawName, 'utf8').toString('base64url')}`,
                name: rawName,
                phone: null,
                email: null,
                address: null,
                gstin: null,
                createdAt: s.createdAt,
                updatedAt: s.updatedAt || s.createdAt,
                fromSales: true,
            });
        }
    }

    return [...result, ...discoveredByPhone.values(), ...discoveredByName.values()];
}

// Get customer analytics stats
router.get('/stats', requireCustomerRead, async (req, res) => {
    try {
        const [unifiedCustomers, gstinCount, sales] = await Promise.all([
            getUnifiedCustomers(),
            prisma.customer.count({
                where: {
                    gstin: { not: null }
                }
            }),
            prisma.sale.findMany({
                where: { status: 'COMPLETED' },
                select: {
                    customerPhone: true,
                    customerName: true,
                    grandTotal: true
                }
            })
        ]);

        // Calculate repeat buyers and customer revenue
        const customerPurchases: Record<string, { count: number; total: number }> = {};
        let totalRevenue = 0;

        sales.forEach(s => {
            const phoneKey = tenDigitPhone(s.customerPhone);
            const key =
                (phoneKey && String(s.customerPhone || '').replace(/\D/g, '').length >= 10 ? phoneKey : null) ||
                (!isPlaceholderCustomerName(s.customerName) ? String(s.customerName).trim().toLowerCase() : null);
            if (key) {
                if (!customerPurchases[key]) {
                    customerPurchases[key] = { count: 0, total: 0 };
                }
                customerPurchases[key].count += 1;
                customerPurchases[key].total += Number(s.grandTotal || 0);
                totalRevenue += Number(s.grandTotal || 0);
            }
        });

        const repeatBuyers = Object.values(customerPurchases).filter(p => p.count >= 2).length;

        res.json({
            total: unifiedCustomers.length,
            repeatBuyers,
            totalRevenue,
            gstinCount
        });
    } catch (error) {
        console.error('Fetch customer stats error:', error);
        res.status(500).json({ error: 'Failed to fetch customer stats' });
    }
});

// Get all customers (merged directory + synced bill customers)
router.get('/', requireCustomerRead, async (req, res) => {
    try {
        const searchStr = String(req.query.search || '').trim().toLowerCase();
        const pageNum = Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1);
        const limitNum = Math.min(Math.max(parseInt(String(req.query.limit || '10'), 10) || 10, 1), 10000);
        const sortBy = String(req.query.sortBy || 'newest');

        const allCustomers = await getUnifiedCustomers();

        const filtered = searchStr
            ? allCustomers.filter((c) => {
                  const hay = [c.name, c.phone, c.email, c.gstin].filter(Boolean).join(' ').toLowerCase();
                  return hay.includes(searchStr);
              })
            : allCustomers;

        filtered.sort((a, b) => {
            if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
            if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
            if (sortBy === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        });

        const total = filtered.length;
        const skip = (pageNum - 1) * limitNum;
        const customers = filtered.slice(skip, skip + limitNum);

        res.json({
            customers,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                pages: Math.ceil(total / limitNum)
            }
        });
    } catch (error) {
        console.error('Fetch customers error:', error);
        res.status(500).json({ error: 'Failed to fetch customers' });
    }
});

// Get single customer by ID
router.get('/:id', requireCustomerRead, async (req, res) => {
    try {
        const id = String(req.params.id);

        if (id.startsWith(SALE_CUST_PREFIX)) {
            let matchingSales: any[] = [];
            let syntheticPhone: string | null = null;
            let syntheticName = 'Customer';

            if (id.startsWith(SALE_CUST_NAME_PREFIX)) {
                const decodedName = Buffer.from(id.slice(SALE_CUST_NAME_PREFIX.length), 'base64url').toString('utf8');
                syntheticName = decodedName || 'Customer';
                matchingSales = await prisma.sale.findMany({
                    where: { customerName: decodedName },
                    take: 25,
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true,
                        billNo: true,
                        customerName: true,
                        customerPhone: true,
                        grandTotal: true,
                        status: true,
                        paymentMethod: true,
                        createdAt: true,
                    },
                });
            } else {
                const phoneSuffix = id.slice(SALE_CUST_PREFIX.length);
                syntheticPhone = phoneSuffix;
                matchingSales = await prisma.sale.findMany({
                    where: {
                        OR: [
                            { customerPhone: phoneSuffix },
                            { customerPhone: { endsWith: phoneSuffix } },
                        ],
                    },
                    take: 25,
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true,
                        billNo: true,
                        customerName: true,
                        customerPhone: true,
                        grandTotal: true,
                        status: true,
                        paymentMethod: true,
                        createdAt: true,
                    },
                });
                const namedSale = matchingSales.find((s) => !isPlaceholderCustomerName(s.customerName));
                syntheticName = namedSale?.customerName || `Customer ${phoneSuffix}`;
                syntheticPhone = matchingSales[0]?.customerPhone || phoneSuffix;
            }

            if (matchingSales.length === 0) {
                return res.status(404).json({ error: 'Customer not found' });
            }

            const customer: UnifiedCustomerRow = {
                id,
                name: syntheticName,
                phone: syntheticPhone,
                email: null,
                address: null,
                gstin: null,
                createdAt: matchingSales[matchingSales.length - 1].createdAt,
                updatedAt: matchingSales[0].createdAt,
                fromSales: true,
            };

            return res.json({
                customer,
                sales: matchingSales.map(({ customerName: _cn, customerPhone: _cp, ...rest }) => rest),
            });
        }

        const customer = await prisma.customer.findUnique({
            where: { id }
        });

        if (!customer) {
            return res.status(404).json({ error: 'Customer not found' });
        }

        const phoneKey = tenDigitPhone(customer.phone);
        // Fetch recent sales for this customer (including phone format variants)
        const sales = await prisma.sale.findMany({
            where: {
                OR: [
                    ...(customer.phone ? [{ customerPhone: customer.phone }] : []),
                    ...(phoneKey && phoneKey.length === 10 ? [{ customerPhone: { endsWith: phoneKey } }] : []),
                    { customerName: customer.name }
                ]
            },
            take: 25,
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                billNo: true,
                grandTotal: true,
                status: true,
                paymentMethod: true,
                createdAt: true
            }
        });

        res.json({ customer, sales });
    } catch (error) {
        console.error('Fetch customer details error:', error);
        res.status(500).json({ error: 'Failed to fetch customer details' });
    }
});

// Create new customer
router.post('/', requireCustomerWrite, async (req, res) => {
    try {
        const { name, phone, email, address, gstin } = req.body;

        if (!name || typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ error: 'Customer name is required' });
        }

        const trimmedPhone = phone ? String(phone).trim() : null;

        // Check if phone already exists
        if (trimmedPhone) {
            const existing = await prisma.customer.findFirst({
                where: { phone: trimmedPhone }
            });
            if (existing) {
                return res.status(400).json({ error: `Phone number already registered for ${existing.name}` });
            }
        }

        const customer = await prisma.customer.create({
            data: {
                name: name.trim(),
                phone: trimmedPhone || null,
                email: email ? String(email).trim() : null,
                address: address ? String(address).trim() : null,
                gstin: gstin ? String(gstin).trim().toUpperCase() : null
            }
        });

        try {
            getIO().to(`shop_${getShopId()}`).emit('customer:synced', { action: 'create', customerId: customer.id, timestamp: new Date() });
        } catch { /* socket optional */ }

        res.status(201).json(customer);
    } catch (error: any) {
        console.error('Create customer error:', error);
        res.status(500).json({ error: error.message || 'Failed to create customer' });
    }
});

// Update customer
router.put('/:id', requireCustomerWrite, async (req, res) => {
    try {
        const id = String(req.params.id);
        const { name, phone, email, address, gstin } = req.body;

        if (!name || typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ error: 'Customer name is required' });
        }

        const trimmedPhone = phone ? String(phone).trim() : null;

        if (id.startsWith(SALE_CUST_PREFIX)) {
            if (trimmedPhone) {
                const existing = await prisma.customer.findFirst({ where: { phone: trimmedPhone } });
                if (existing) {
                    const updated = await prisma.customer.update({
                        where: { id: existing.id },
                        data: {
                            name: name.trim(),
                            email: email ? String(email).trim() : existing.email,
                            address: address ? String(address).trim() : existing.address,
                            gstin: gstin ? String(gstin).trim().toUpperCase() : existing.gstin,
                        },
                    });
                    return res.json(updated);
                }
            }

            const created = await prisma.customer.create({
                data: {
                    name: name.trim(),
                    phone: trimmedPhone || null,
                    email: email ? String(email).trim() : null,
                    address: address ? String(address).trim() : null,
                    gstin: gstin ? String(gstin).trim().toUpperCase() : null,
                },
            });

            if (trimmedPhone) {
                const key = tenDigitPhone(trimmedPhone);
                if (key.length === 10) {
                    await prisma.sale.updateMany({
                        where: { customerPhone: { endsWith: key } },
                        data: { customerName: created.name },
                    }).catch(() => {});
                }
            }

            try {
                getIO().to(`shop_${getShopId()}`).emit('customer:synced', { action: 'create', customerId: created.id, timestamp: new Date() });
            } catch { /* socket optional */ }

            return res.json(created);
        }

        if (trimmedPhone) {
            const existing = await prisma.customer.findFirst({
                where: {
                    phone: trimmedPhone,
                    NOT: { id }
                }
            });
            if (existing) {
                return res.status(400).json({ error: `Phone number already registered for ${existing.name}` });
            }
        }

        const previousCustomer = await prisma.customer.findUnique({ where: { id } });

        const customer = await prisma.customer.update({
            where: { id },
            data: {
                name: name.trim(),
                phone: trimmedPhone || null,
                email: email ? String(email).trim() : null,
                address: address ? String(address).trim() : null,
                gstin: gstin ? String(gstin).trim().toUpperCase() : null
            }
        });

        // Propagate name/phone changes to past Sales & CreditNotes so Sales History & Dashboard stay consistent
        if (previousCustomer && (previousCustomer.name !== customer.name || (previousCustomer.phone || null) !== (customer.phone || null))) {
            const saleWhere = previousCustomer.phone
                ? { customerPhone: previousCustomer.phone }
                : { customerName: previousCustomer.name, customerPhone: null };

            await prisma.sale.updateMany({
                where: saleWhere,
                data: {
                    customerName: customer.name,
                    customerPhone: customer.phone
                }
            }).catch((err: any) => console.warn('Customer-to-sale propagation warning:', err));
        }

        try {
            getIO().to(`shop_${getShopId()}`).emit('customer:synced', { action: 'update', customerId: customer.id, timestamp: new Date() });
        } catch { /* socket optional */ }

        res.json(customer);
    } catch (error: any) {
        console.error('Update customer error:', error);
        res.status(500).json({ error: error.message || 'Failed to update customer' });
    }
});

// Delete customer
router.delete('/:id', async (req: AuthRequest, res) => {
    const actor = await requireAnyPermission(
        req,
        res,
        (u) => Boolean(u.permManageUsers || u.permEditSales || u.permDeleteProduct),
        'Missing permission to delete customers'
    );
    if (!actor) return;
    const id = String(req.params.id);
    if (id.startsWith(SALE_CUST_PREFIX)) {
        return res.status(400).json({
            error: 'Bill-derived customer entries come from synced invoices. Edit to save as a customer profile.'
        });
    }
    try {
        await prisma.customer.delete({
            where: { id }
        });

        try {
            getIO().to(`shop_${getShopId()}`).emit('customer:synced', { action: 'delete', customerId: id, timestamp: new Date() });
        } catch { /* socket optional */ }

        res.json({ success: true, message: 'Customer deleted successfully' });
    } catch (error: any) {
        console.error('Delete customer error:', error);
        res.status(500).json({ error: error.message || 'Failed to delete customer' });
    }
});

export default router;
