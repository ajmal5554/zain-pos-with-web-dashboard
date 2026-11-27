const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');
const { createRequire } = require('node:module');

function loadTsModule(filePath) {
    const source = fs.readFileSync(filePath, 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;
    const mod = { exports: {} };
    const sourceRequire = createRequire(filePath);
    const localRequire = (name) => {
        if (name.startsWith('.')) {
            const absolute = path.resolve(path.dirname(filePath), name);
            const tsPath = absolute.endsWith('.ts') ? absolute : `${absolute}.ts`;
            if (fs.existsSync(tsPath)) return loadTsModule(tsPath);
        }
        return sourceRequire(name);
    };
    new Function('require', 'exports', 'module', compiled)(localRequire, mod.exports, mod);
    return mod.exports;
}

const messagingService = loadTsModule(path.resolve(__dirname, '../electron/messaging.service.ts'));

class MockDb {
    constructor() {
        this.sales = new Map();
        this.customers = new Map();
        this.auditLogs = [];
        this.users = new Map([
            ['user-1', { id: 'user-1', username: 'admin', name: 'Store Admin', role: 'ADMIN', isActive: true }]
        ]);
        this.creditNotes = new Map();
        this.settings = new Map();

        this.user = {
            findUnique: async ({ where }) => this.users.get(where.id) || null,
        };

        this.sale = {
            findUnique: async ({ where }) => {
                const s = this.sales.get(where.id);
                if (!s) return null;
                return { ...s };
            },
            update: async ({ where, data }) => {
                const s = this.sales.get(where.id);
                if (!s) throw new Error('Sale not found');
                const updated = { ...s, ...data };
                this.sales.set(where.id, updated);
                return updated;
            },
            findMany: async (args) => {
                let list = Array.from(this.sales.values());
                if (args?.where?.status) {
                    list = list.filter(s => s.status === args.where.status);
                }
                if (args?.where?.billNo?.contains) {
                    const term = args.where.billNo.contains.toLowerCase();
                    list = list.filter(s => (s.billNo || '').toLowerCase().includes(term));
                }
                return list;
            }
        };

        this.customer = {
            findUnique: async ({ where }) => {
                if (where.phone) {
                    return Array.from(this.customers.values()).find(c => c.phone === where.phone) || null;
                }
                return this.customers.get(where.id) || null;
            },
            create: async ({ data }) => {
                const id = data.id || `cust-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
                const cust = { id, ...data };
                this.customers.set(id, cust);
                return cust;
            },
            update: async ({ where, data }) => {
                let target = null;
                if (where.phone) {
                    target = Array.from(this.customers.values()).find(c => c.phone === where.phone);
                } else if (where.id) {
                    target = this.customers.get(where.id);
                }
                if (!target) throw new Error('Customer not found');
                const updated = { ...target, ...data };
                this.customers.set(target.id, updated);
                return updated;
            },
            findMany: async () => Array.from(this.customers.values()),
        };

        this.auditLog = {
            create: async ({ data }) => {
                const log = { id: `log-${Date.now()}`, ...data };
                this.auditLogs.push(log);
                return log;
            }
        };

        this.$transaction = async (cb) => cb(this);

        this.setting = {
            findUnique: async ({ where }) => {
                const v = this.settings.get(where.key);
                return v !== undefined ? { key: where.key, value: v } : null;
            }
        };
    }

    async $queryRawUnsafe(sql, ...params) {
        if (sql.includes('FROM CreditNote')) {
            const phone = params[0];
            return Array.from(this.creditNotes.values()).filter(cn =>
                cn.status === 'ACTIVE' &&
                cn.remainingPaise > 0 &&
                (cn.customerPhone === phone || cn.customerPhone?.endsWith(phone) || phone?.endsWith(cn.customerPhone))
            );
        }
        if (sql.includes('FROM Customer')) {
            const phone = params[0];
            const found = Array.from(this.customers.values()).find(c =>
                c.phone === phone || c.phone?.endsWith(phone) || phone?.endsWith(c.phone)
            );
            return found ? [found] : [];
        }
        return [];
    }
}

// Emulate sales:updateCustomer handler logic
async function updateCustomerHandler(db, { saleId, customerName, customerPhone, userId }) {
    if (!saleId) return { success: false, error: 'Sale ID is required.' };
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) return { success: false, error: 'Unauthorized or inactive user.' };

    const sale = await db.sale.findUnique({ where: { id: saleId } });
    if (!sale) return { success: false, error: 'Sale not found.' };
    if (sale.status === 'VOIDED') return { success: false, error: 'Cannot update customer on a voided sale.' };

    const rawCustName = (customerName || '').trim();
    const rawCustPhone = (customerPhone || '').trim();
    const custPhoneDigits = rawCustPhone.replace(/\D/g, '');

    if (rawCustPhone && custPhoneDigits.length < 10) {
        return { success: false, error: 'Customer phone number must be at least 10 digits.' };
    }

    const validCustPhone = custPhoneDigits.length >= 10 ? rawCustPhone : null;
    const isWalkIn = !rawCustName || rawCustName.toLowerCase() === 'walk-in customer' || rawCustName.toLowerCase() === 'walk-in';
    const finalCustName = isWalkIn
        ? (validCustPhone ? `Customer ${validCustPhone}` : 'Walk-in Customer')
        : rawCustName;

    const updatedSale = await db.$transaction(async (tx) => {
        const updated = await tx.sale.update({
            where: { id: saleId },
            data: {
                customerName: finalCustName,
                customerPhone: validCustPhone,
            }
        });

        if (validCustPhone) {
            const existing = await tx.customer.findUnique({ where: { phone: validCustPhone } });
            if (!existing) {
                await tx.customer.create({
                    data: {
                        name: finalCustName,
                        phone: validCustPhone,
                        isSynced: false
                    }
                });
            } else if (finalCustName && !isWalkIn && existing.name.startsWith('Customer ')) {
                await tx.customer.update({
                    where: { phone: validCustPhone },
                    data: { name: finalCustName, isSynced: false }
                });
            }
        }

        await tx.auditLog.create({
            data: {
                action: 'SALE_UPDATE',
                details: JSON.stringify({
                    type: 'CUSTOMER_UPDATE',
                    saleId: updated.id,
                    billNo: updated.billNo,
                    customerName: finalCustName,
                    customerPhone: validCustPhone,
                    updatedBy: user.username || user.name || userId
                }),
                userId
            }
        });

        return updated;
    });

    return { success: true, data: updatedSale };
}

test('updating customer on a completed walk-in sale attaches phone and name', async () => {
    const db = new MockDb();
    db.sales.set('sale-101', {
        id: 'sale-101',
        billNo: '20261127-0001',
        customerName: 'Walk-in Customer',
        customerPhone: null,
        grandTotal: 1500,
        subtotal: 1500,
        discount: 0,
        paymentMethod: 'CASH',
        status: 'COMPLETED',
        createdAt: new Date(),
        items: [{ productName: 'Premium Shirt', quantity: 1, sellingPrice: 1500 }]
    });

    const result = await updateCustomerHandler(db, {
        saleId: 'sale-101',
        customerName: 'Ayaan Malik',
        customerPhone: '9876543210',
        userId: 'user-1'
    });

    assert.equal(result.success, true);
    assert.equal(result.data.customerName, 'Ayaan Malik');
    assert.equal(result.data.customerPhone, '9876543210');

    // Verify database record was updated
    const updatedSale = await db.sale.findUnique({ where: { id: 'sale-101' } });
    assert.equal(updatedSale.customerName, 'Ayaan Malik');
    assert.equal(updatedSale.customerPhone, '9876543210');

    // Verify customer was registered in directory
    const cust = await db.customer.findUnique({ where: { phone: '9876543210' } });
    assert.ok(cust);
    assert.equal(cust.name, 'Ayaan Malik');
    assert.equal(cust.phone, '9876543210');

    // Verify audit log was created
    assert.equal(db.auditLogs.length, 1);
    assert.equal(db.auditLogs[0].action, 'SALE_UPDATE');
    const auditDetails = JSON.parse(db.auditLogs[0].details);
    assert.equal(auditDetails.type, 'CUSTOMER_UPDATE');
    assert.equal(auditDetails.customerName, 'Ayaan Malik');
});

test('updating customer with phone shorter than 10 digits is rejected', async () => {
    const db = new MockDb();
    db.sales.set('sale-102', {
        id: 'sale-102',
        billNo: '20261127-0002',
        customerName: 'Walk-in Customer',
        customerPhone: null,
        grandTotal: 500,
        status: 'COMPLETED'
    });

    const result = await updateCustomerHandler(db, {
        saleId: 'sale-102',
        customerName: 'Test Customer',
        customerPhone: '98765', // Only 5 digits
        userId: 'user-1'
    });

    assert.equal(result.success, false);
    assert.match(result.error, /at least 10 digits/i);

    // Sale should remain untouched
    const sale = await db.sale.findUnique({ where: { id: 'sale-102' } });
    assert.equal(sale.customerPhone, null);
});

test('updating customer on a voided sale is rejected', async () => {
    const db = new MockDb();
    db.sales.set('sale-103', {
        id: 'sale-103',
        billNo: '20261127-0003',
        customerName: 'Walk-in Customer',
        customerPhone: null,
        grandTotal: 800,
        status: 'VOIDED'
    });

    const result = await updateCustomerHandler(db, {
        saleId: 'sale-103',
        customerName: 'Rashid Khan',
        customerPhone: '9876501234',
        userId: 'user-1'
    });

    assert.equal(result.success, false);
    assert.match(result.error, /cannot update customer on a voided sale/i);
});

test('updating placeholder customer name syncs to Customer directory table', async () => {
    const db = new MockDb();
    db.customers.set('cust-prev', {
        id: 'cust-prev',
        name: 'Customer 9123456789',
        phone: '9123456789'
    });
    db.sales.set('sale-104', {
        id: 'sale-104',
        billNo: '20261127-0004',
        customerName: 'Customer 9123456789',
        customerPhone: '9123456789',
        grandTotal: 1200,
        status: 'COMPLETED'
    });

    const result = await updateCustomerHandler(db, {
        saleId: 'sale-104',
        customerName: 'Tariq Hussain',
        customerPhone: '9123456789',
        userId: 'user-1'
    });

    assert.equal(result.success, true);
    assert.equal(result.data.customerName, 'Tariq Hussain');

    // Customer record in directory should have its placeholder name updated
    const cust = await db.customer.findUnique({ where: { phone: '9123456789' } });
    assert.equal(cust.name, 'Tariq Hussain');
});

test('invoice preview and dispatch work seamlessly once phone is attached to sale', async () => {
    const payload = {
        saleId: 'sale-101',
        billNo: '20261127-0001',
        date: new Date('2026-11-27T10:00:00Z'),
        customerName: 'Ayaan Malik',
        customerPhone: '9876543210',
        items: [
            { name: 'Pure Cotton Shirt', quantity: 2, sellingPrice: 750, total: 1500 }
        ],
        subtotal: 1500,
        discount: 0,
        grandTotal: 1500,
        paymentMethod: 'CASH',
        shopName: 'Zain Gents Palace',
        shopPhone: '9998887776'
    };

    const whatsappText = messagingService.buildInvoiceMessageWhatsApp(payload);
    const smsText = messagingService.buildInvoiceMessageSMS(payload);

    // Verify WhatsApp formatting
    assert.match(whatsappText, /Zain Gents Palace/);
    assert.match(whatsappText, /20261127-0001/);
    assert.match(whatsappText, /Ayaan Malik/);
    assert.match(whatsappText, /Pure Cotton Shirt/);
    assert.match(whatsappText, /1500/);

    // Verify SMS formatting
    assert.match(smsText, /Zain Gents Palace/);
    assert.match(smsText, /20261127-0001/);
    assert.match(smsText, /1500/);
});

test('linking a past walk-in bill connects the bill to customer profile', async () => {
    const db = new MockDb();
    db.customers.set('cust-existing', {
        id: 'cust-existing',
        name: 'Bilal Ahmed',
        phone: '9812345678'
    });

    db.sales.set('sale-walkin', {
        id: 'sale-walkin',
        billNo: '20261127-0050',
        customerName: 'Walk-in Customer',
        customerPhone: null,
        grandTotal: 2400,
        status: 'COMPLETED'
    });

    // Cashier finds walk-in bill 20261127-0050 and links to Bilal Ahmed
    const foundBills = await db.sale.findMany({
        where: {
            status: 'COMPLETED',
            billNo: { contains: '0050' }
        }
    });

    assert.equal(foundBills.length, 1);
    assert.equal(foundBills[0].id, 'sale-walkin');

    const linkResult = await updateCustomerHandler(db, {
        saleId: foundBills[0].id,
        customerName: 'Bilal Ahmed',
        customerPhone: '9812345678',
        userId: 'user-1'
    });

    assert.equal(linkResult.success, true);
    assert.equal(linkResult.data.customerName, 'Bilal Ahmed');
    assert.equal(linkResult.data.customerPhone, '9812345678');
});
