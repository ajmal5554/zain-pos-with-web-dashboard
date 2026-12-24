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
const invoicePdfService = loadTsModule(path.resolve(__dirname, '../electron/invoice-pdf.service.ts'));

class MockDb {
    constructor() {
        this.creditNotes = new Map();
        this.customers = new Map();
        this.messageLogs = [];
        this.settings = new Map();
        this.setting = {
            findUnique: async ({ where }) => {
                const value = this.settings.get(where.key);
                return value !== undefined ? { key: where.key, value } : null;
            },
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
        if (sql.includes('FROM MessageLog')) {
            if (sql.includes('waMessageId IS NOT NULL')) {
                return this.messageLogs.filter(m => m.waMessageId && ['SENT', 'DELIVERED'].includes(m.status));
            }
            return [...this.messageLogs].reverse();
        }
        return [];
    }

    async $executeRawUnsafe(sql, ...params) {
        if (sql.includes('INSERT INTO MessageLog')) {
            const [id, saleId, billNo, customerName, customerPhone, channel, provider, status, fallback, fallbackReason, messageText, error, createdAt, waMessageId] = params;
            this.messageLogs.push({
                id, saleId, billNo, customerName, customerPhone, channel, provider, status, fallback: Boolean(fallback), fallbackReason, messageText, error, createdAt, waMessageId: waMessageId || null
            });
            return;
        }
        if (sql.includes('UPDATE MessageLog SET status = ?, error = ? WHERE id = ?')) {
            const [status, error, id] = params;
            const target = this.messageLogs.find(m => m.id === id);
            if (target) {
                target.status = status;
                target.error = error;
            }
            return;
        }
        if (sql.includes('UPDATE Customer SET hasWhatsApp = ?')) {
            const [hasWa, phone] = params;
            for (const c of this.customers.values()) {
                if (c.phone === phone || c.phone?.endsWith(phone) || phone?.endsWith(c.phone)) {
                    c.hasWhatsApp = hasWa;
                }
            }
            return;
        }
    }
}

test('phone number normalization handles 10-digit, 91 prefix, and international formats', () => {
    const norm1 = messagingService.normalizePhoneNumber('9876543210', '91');
    assert.equal(norm1.tenDigit, '9876543210');
    assert.equal(norm1.international, '919876543210');
    assert.equal(norm1.waFormat, '919876543210');
    assert.equal(norm1.e164, '+919876543210');

    const norm2 = messagingService.normalizePhoneNumber('+91 98765-43210', '91');
    assert.equal(norm2.tenDigit, '9876543210');
    assert.equal(norm2.waFormat, '919876543210');

    const norm3 = messagingService.normalizePhoneNumber('09876543210', '91');
    assert.equal(norm3.tenDigit, '9876543210');
});

test('WhatsApp invoice message formatting includes items, payment, and active store credit details', () => {
    const payload = {
        billNo: '1042',
        date: new Date('2026-11-04T12:00:00Z'),
        customerName: 'Rahul Kumar',
        customerPhone: '9876543210',
        items: [
            { name: 'Formal Linen Shirt', variantInfo: 'Size 40, White', quantity: 1, sellingPrice: 1299, total: 1299 },
            { name: 'Cotton Chino', variantInfo: 'Size 32', quantity: 1, sellingPrice: 1499, total: 1499 },
        ],
        subtotal: 2798,
        discount: 200,
        grandTotal: 2598,
        paymentMethod: 'CASH',
        paidAmount: 2600,
        changeAmount: 2,
        appliedStoreCredit: [{ code: 'CN-1001', amount: 500 }],
        activeStoreCreditBalance: 350,
        activeStoreCreditCodes: ['CN-1002'],
        shopName: 'ZAIN GENTS PALACE',
        shopPhone: '9037106449',
        shopAddress: 'CHIRAMMAL TOWER, NILESHWAR',
        gstin: '32PVGPS0686J1ZV',
    };

    const text = messagingService.buildInvoiceMessageWhatsApp(payload);
    assert.match(text, /TAX INVOICE #1042/);
    assert.match(text, /Rahul Kumar/);
    assert.match(text, /Formal Linen Shirt/);
    assert.match(text, /GRAND TOTAL: ₹2,598\.00/);
    assert.match(text, /Store Credit Redeemed: ₹500\.00/);
    assert.match(text, /STORE CREDIT BALANCE: ₹350\.00/);
    assert.match(text, /CN-1002/);
});

test('SMS invoice message is compact and includes store credit balance when present', () => {
    const payload = {
        billNo: '1042',
        customerPhone: '9876543210',
        items: [
            { name: 'Shirt', quantity: 2, sellingPrice: 1000, total: 2000 },
        ],
        subtotal: 2000,
        grandTotal: 2000,
        paymentMethod: 'UPI',
        activeStoreCreditBalance: 450,
        activeStoreCreditCodes: ['CN-555'],
        shopName: 'ZAIN GENTS PALACE',
        shopPhone: '9037106449',
    };

    const sms = messagingService.buildInvoiceMessageSMS(payload);
    assert.match(sms, /Inv #1042 for Rs\.2000\.00/);
    assert.match(sms, /Avail Store Credit: Rs\.450\.00 \(Code: CN-555\)/);
    assert.match(sms, /Ph: 9037106449/);
    assert.ok(sms.length <= 250, 'SMS message is kept within reasonable SMS length');
});

test('direct mode generates valid wa.me and sms links with store credit parameters', async () => {
    const db = new MockDb();
    const payload = {
        billNo: '1088',
        customerPhone: '9876543210',
        customerName: 'Samir',
        items: [{ name: 'Jeans', quantity: 1, sellingPrice: 1500, total: 1500 }],
        subtotal: 1500,
        grandTotal: 1500,
        paymentMethod: 'CASH',
        activeStoreCreditBalance: 200,
        activeStoreCreditCodes: ['CN-99'],
        shopName: 'ZAIN GENTS PALACE',
    };

    const res = await messagingService.sendInvoiceMessage(db, payload, {
        enabled: true,
        autoSend: false,
        defaultChannel: 'WHATSAPP_FIRST',
        includeStoreCredit: true,
        includeShopDetails: true,
        defaultCountryCode: '91',
        whatsappProvider: 'DIRECT',
        smsProvider: 'DIRECT',
    });

    assert.equal(res.success, true);
    assert.equal(res.channel, 'WHATSAPP');
    assert.ok(res.directUrl.startsWith('https://wa.me/919876543210?text='));
    assert.match(decodeURIComponent(res.directUrl), /TAX INVOICE #1088/);
    assert.match(decodeURIComponent(res.directUrl), /CN-99/);
    assert.equal(db.messageLogs.length, 1);
});

test('when customer does NOT have a WhatsApp account, service routes directly to SMS fallback and logs it', async () => {
    const db = new MockDb();
    db.customers.set('c1', {
        id: 'c1',
        name: 'Manoj',
        phone: '9876500000',
        hasWhatsApp: 0, // Customer has no WhatsApp account
    });

    const payload = {
        billNo: '1099',
        customerPhone: '9876500000',
        customerName: 'Manoj',
        customerHasWhatsApp: false, // explicitly flagged or fetched from DB
        items: [{ name: 'Kurta', quantity: 1, sellingPrice: 900, total: 900 }],
        subtotal: 900,
        grandTotal: 900,
        paymentMethod: 'CASH',
        shopName: 'ZAIN GENTS PALACE',
    };

    const res = await messagingService.sendInvoiceMessage(db, payload, {
        enabled: true,
        autoSend: false,
        defaultChannel: 'WHATSAPP_FIRST',
        includeStoreCredit: true,
        includeShopDetails: true,
        defaultCountryCode: '91',
        whatsappProvider: 'DIRECT',
        smsProvider: 'DIRECT',
    });

    assert.equal(res.success, true);
    assert.equal(res.channel, 'SMS');
    assert.equal(res.fallback, true);
    assert.match(res.fallbackReason, /does not have a WhatsApp account/);
    assert.ok(res.directUrl.startsWith('sms:9876500000?body='));

    // Check message log
    const log = db.messageLogs[db.messageLogs.length - 1];
    assert.equal(log.channel, 'SMS');
    assert.equal(log.fallback, true);
    assert.match(log.messageText, /Inv #1099/);
});

test('store credit voucher message formats correctly for WhatsApp and SMS', () => {
    const payload = {
        customerName: 'Ashok',
        customerPhone: '9988776655',
        code: 'CN-2045',
        amount: 850,
        remainingAmount: 850,
        reason: 'Exchange price difference',
        totalActiveBalance: 850,
        shopName: 'ZAIN GENTS PALACE',
        shopPhone: '9037106449',
    };

    const wa = messagingService.buildStoreCreditMessageWhatsApp(payload);
    assert.match(wa, /CN-2045/);
    assert.match(wa, /₹850\.00/);
    assert.match(wa, /Exchange price difference/);

    const sms = messagingService.buildStoreCreditMessageSMS(payload);
    assert.match(sms, /CN-2045/);
    assert.match(sms, /Rs\.850\.00/);
});

test('sendCampaignMessages sanitizes multi-line template params, records waMessageId, and syncs webhook failure status', async () => {
    const axios = require('axios');
    const origPost = axios.post;
    const postedUrls = [];
    const postedBodies = [];

    axios.post = async (url, body) => {
        postedUrls.push(url);
        postedBodies.push(body);
        if (url.includes('graph.facebook.com')) {
            return { data: { messages: [{ id: 'wamid.test_campaign_123' }] } };
        }
        if (url.endsWith('/api/whatsapp/dispatches/register')) {
            return { data: { success: true, registered: 1 } };
        }
        if (url.endsWith('/api/whatsapp/dispatches/statuses')) {
            return {
                data: {
                    success: true,
                    data: [
                        {
                            waMessageId: 'wamid.test_campaign_123',
                            status: 'FAILED',
                            errorCode: 131049,
                            errorTitle: 'Ecosystem frequency limit',
                            errorDetails: 'Meta Marketing Frequency Limit: blocked for recipient',
                        },
                    ],
                },
            };
        }
        return { data: {} };
    };

    try {
        const db = new MockDb();
        db.settings.set('CLOUD_API_URL', 'https://cloud.example.com');
        db.settings.set('CLOUD_SYNC_SECRET', 'test-secret');

        const result = await messagingService.sendCampaignMessages(
            db,
            {
                campaignName: 'Print Drop',
                templateName: 'new_stock_arrival',
                languageCode: 'en_US',
                headerMediaId: 'media-id-1',
                templateParams: [
                    'Print Shirts',
                    'Pure cotton\n\tin 4 colors    with collar',
                    'M, L, XL',
                    '999',
                ],
                recipients: [{ id: 'r1', name: 'Ajmal', phone: '7907814523' }],
            },
            {
                enabled: true,
                autoSend: false,
                defaultChannel: 'WHATSAPP_FIRST',
                includeStoreCredit: true,
                includeShopDetails: true,
                defaultCountryCode: '91',
                whatsappProvider: 'META_API',
                metaPhoneNumberId: '1446804745184600',
                metaAccessToken: 'fake-token',
                smsProvider: 'DIRECT',
            }
        );

        assert.equal(result.sent, 1);
        assert.equal(result.failed, 0);
        assert.equal(result.dispatches[0].waMessageId, 'wamid.test_campaign_123');

        const metaReq = postedBodies[0];
        const bodyComp = metaReq.template.components.find(c => c.type === 'body');
        assert.equal(bodyComp.parameters[2].text, 'Pure cotton in 4 colors   with collar');

        assert.equal(db.messageLogs[0].waMessageId, 'wamid.test_campaign_123');
        assert.equal(db.messageLogs[0].status, 'SENT');

        const syncRes = await messagingService.syncCloudDeliveryStatuses(db);
        assert.equal(syncRes.updated, 1);
        assert.equal(syncRes.failedCount, 1);
        assert.match(db.messageLogs[0].status, /FAILED/);
        assert.match(db.messageLogs[0].error, /#131049/);
    } finally {
        axios.post = origPost;
    }
});

test('WhatsApp invoice message includes Google Review link only when reviewUrl is provided', () => {
    const basePayload = {
        billNo: '1099',
        date: new Date('2026-11-12T10:00:00Z'),
        customerName: 'Ameen',
        customerPhone: '9876543210',
        items: [{ name: 'Cotton Shirt', quantity: 1, sellingPrice: 899, total: 899 }],
        subtotal: 899,
        discount: 0,
        grandTotal: 899,
        paymentMethod: 'UPI',
    };

    const withoutReview = messagingService.buildInvoiceMessageWhatsApp(basePayload);
    assert.ok(!withoutReview.includes('Google review'));

    const withReview = messagingService.buildInvoiceMessageWhatsApp({
        ...basePayload,
        reviewUrl: 'https://g.page/r/zain-gents-palace/review',
    });
    assert.ok(withReview.includes('Google review'));
    assert.ok(withReview.includes('https://g.page/r/zain-gents-palace/review'));
    assert.ok(withReview.includes('Hey Ameen (9876543210)! 👋'));
    assert.ok(withReview.includes('• Cotton Shirt x 1 = ₹899.00'));
});

test('META_API sendInvoiceMessage correctly formats tax_invoice_v3 vs tax_invoice_v2 parameters with multi-line items', async () => {
    const axios = require('axios');
    const origPost = axios.post;
    const postedBodies = [];
    axios.post = async (_url, body) => {
        postedBodies.push(body);
        return { data: { messages: [{ id: `wamid.inv_${postedBodies.length}` }] } };
    };

    try {
        const db = new MockDb();
        const invoicePayload = {
            saleId: 'sale-1',
            billNo: '2255',
            date: new Date('2026-11-12T10:00:00Z'),
            customerName: 'Ameen',
            customerPhone: '9876543210',
            items: [
                { name: 'Shirt 700', variantInfo: 'Size 40', quantity: 1, sellingPrice: 700, total: 700 },
                { name: 'Chino Trouser', variantInfo: 'Size 32', quantity: 1, sellingPrice: 999, total: 999 },
            ],
            subtotal: 1699,
            discount: 0,
            grandTotal: 1699,
            paymentMethod: 'CASH',
            reviewUrl: 'https://g.page/r/CesLwGKNl9K4EBI/review',
        };

        const baseConfig = {
            enabled: true,
            autoSend: false,
            defaultChannel: 'WHATSAPP_FIRST',
            includeStoreCredit: false,
            includeShopDetails: false,
            includeReviewLink: true,
            defaultCountryCode: '91',
            whatsappProvider: 'META_API',
            metaPhoneNumberId: '1446804745184600',
            metaAccessToken: 'fake-token',
            metaTemplateName: 'tax_invoice_v2',
            metaLanguageCode: 'en_US',
            smsProvider: 'DIRECT',
        };

        // 1) tax_invoice_v2 format: [billNo, date, customer, items, subtotal, discount, grandTotal, payment]
        await messagingService.sendInvoiceMessage(db, invoicePayload, baseConfig);
        let v2Params = postedBodies[0].template.components.find(c => c.type === 'body').parameters;
        assert.equal(v2Params.length, 8);
        assert.equal(v2Params[0].text, '2255');
        assert.equal(v2Params[2].text, 'Ameen');
        assert.ok(v2Params[3].text.includes('• Shirt 700 (Size 40) x 1 = ₹700.00'));
        assert.ok(v2Params[3].text.includes('\u2028• Chino Trouser (Size 32) x 1 = ₹999.00'));

        // 2) tax_invoice_v3 format: [customerGreeting, billNo, date, items, subtotal, discount, grandTotal, payment]
        await messagingService.sendInvoiceMessage(db, invoicePayload, {
            ...baseConfig,
            metaTemplateName: 'tax_invoice_v3',
        });
        let v3Params = postedBodies[1].template.components.find(c => c.type === 'body').parameters;
        assert.equal(v3Params.length, 8);
        assert.equal(v3Params[0].text, 'Ameen (9876543210)');
        assert.equal(v3Params[1].text, '2255');
        assert.ok(v3Params[3].text.includes('• Shirt 700 (Size 40) x 1 = ₹700.00'));
        assert.ok(v3Params[3].text.includes('\u2028• Chino Trouser (Size 32) x 1 = ₹999.00'));
    } finally {
        axios.post = origPost;
    }
});

test('META_API sendInvoiceMessage sends 8 params by default and 9th reviewUrl param only when metaIncludeReviewParam is enabled', async () => {
    const axios = require('axios');
    const origPost = axios.post;
    const postedBodies = [];
    axios.post = async (_url, body) => {
        postedBodies.push(body);
        return { data: { messages: [{ id: `wamid.inv_${postedBodies.length}` }] } };
    };

    try {
        const db = new MockDb();
        const invoicePayload = {
            saleId: 'sale-1',
            billNo: '2255',
            date: new Date('2026-11-12T10:00:00Z'),
            customerName: 'Ameen',
            customerPhone: '9876543210',
            items: [{ name: 'Shirt 700', quantity: 1, sellingPrice: 700, total: 700 }],
            subtotal: 700,
            discount: 0,
            grandTotal: 700,
            paymentMethod: 'CASH',
            reviewUrl: 'https://g.page/r/CesLwGKNl9K4EBI/review',
        };

        const baseConfig = {
            enabled: true,
            autoSend: false,
            defaultChannel: 'WHATSAPP_FIRST',
            includeStoreCredit: false,
            includeShopDetails: false,
            includeReviewLink: true,
            defaultCountryCode: '91',
            whatsappProvider: 'META_API',
            metaPhoneNumberId: '1446804745184600',
            metaAccessToken: 'fake-token',
            metaTemplateName: 'tax_invoice',
            metaLanguageCode: 'en_US',
            smsProvider: 'DIRECT',
        };

        // 1) Default (metaIncludeReviewParam false/undefined): 8 parameters
        await messagingService.sendInvoiceMessage(db, invoicePayload, baseConfig);
        let bodyParams = postedBodies[0].template.components.find(c => c.type === 'body').parameters;
        assert.equal(bodyParams.length, 8);

        // 2) Enabled (metaIncludeReviewParam: true): 9 parameters with reviewUrl at index 8
        await messagingService.sendInvoiceMessage(db, invoicePayload, {
            ...baseConfig,
            metaTemplateName: 'tax_invoice_v3',
            metaIncludeReviewParam: true,
        });
        bodyParams = postedBodies[1].template.components.find(c => c.type === 'body').parameters;
        assert.equal(bodyParams.length, 9);
        assert.equal(bodyParams[8].text, 'https://g.page/r/CesLwGKNl9K4EBI/review');

        // 3) Disabled master toggle (includeReviewLink: false): stays at 8 parameters
        await messagingService.sendInvoiceMessage(db, invoicePayload, {
            ...baseConfig,
            includeReviewLink: false,
            metaIncludeReviewParam: true,
        });
        bodyParams = postedBodies[2].template.components.find(c => c.type === 'body').parameters;
        assert.equal(bodyParams.length, 8);
    } finally {
        axios.post = origPost;
    }
});

test('buildInvoicePdfHtml renders itemized A4 invoice with QR code and escapes HTML', () => {
    const html = invoicePdfService.buildInvoicePdfHtml({
        billNo: '2256',
        date: new Date('2026-11-26T14:00:00Z'),
        shopName: 'ZAIN GENTS PALACE',
        shopAddress: 'Chirammal Tower, Nileshwar',
        shopPhone: '9037106449',
        gstin: '32PVGPS0686J1ZV',
        customerName: 'Rahul <VIP>',
        customerPhone: '9847123456',
        items: [
            { name: 'Formal Shirt', variantInfo: 'Size 40', quantity: 1, sellingPrice: 1299, total: 1299 },
            { name: 'Chino Trouser', variantInfo: 'Size 32', quantity: 1, sellingPrice: 1499, total: 1499 },
        ],
        subtotal: 2798,
        discount: 200,
        grandTotal: 2598,
        paymentMethod: 'CASH',
        activeStoreCreditBalance: 300,
        activeStoreCreditCodes: ['CN-101'],
        reviewUrl: 'https://g.page/r/CesLwGKNl9K4EBI/review',
        website: 'https://zaingents.com',
    });

    assert.ok(html.includes('TAX INVOICE'));
    assert.ok(html.includes('#2256'));
    assert.ok(html.includes('Rahul &lt;VIP&gt;'));
    assert.ok(!html.includes('Rahul <VIP>'));
    assert.ok(html.includes('Formal Shirt'));
    assert.ok(html.includes('Chino Trouser'));
    assert.ok(html.includes('₹2,598.00'));
    assert.ok(html.includes('href="https://g.page/r/CesLwGKNl9K4EBI/review"'));
    assert.ok(html.includes('href="https://zaingents.com"'));
    assert.ok(html.includes('GSTIN: 32PVGPS0686J1ZV'));
    assert.ok(html.includes('Kerala (Code: 32)'));
    assert.ok(html.includes('GST Tax Breakdown'));
    assert.ok(html.includes('CGST @ 2.5%'));
    assert.ok(html.includes('SGST @ 2.5%'));
    assert.ok(html.includes('Taxable Value'));
    assert.ok(html.includes('Rupees Two Thousand Five Hundred Ninety Eight Only'));
    assert.ok(html.includes('CN-101'));
    assert.ok(html.includes('<svg '));
});

test('META_API sendInvoiceMessage uploads PDF document template and falls back cleanly on PDF error', async () => {
    const axios = require('axios');
    const origPost = axios.post;
    const requests = [];
    axios.post = async (url, body) => {
        requests.push({ url, body });
        if (String(url).endsWith('/media')) {
            return { data: { id: 'media_pdf_999' } };
        }
        return { data: { messages: [{ id: `wamid.pdf_${requests.length}` }] } };
    };

    try {
        const db = new MockDb();
        const invoicePayload = {
            saleId: 'sale-pdf-1',
            billNo: '2256',
            date: new Date('2026-11-26T14:00:00Z'),
            customerName: 'Rahul',
            customerPhone: '9847123456',
            items: [{ name: 'Formal Shirt', quantity: 1, sellingPrice: 1299, total: 1299 }],
            subtotal: 1299,
            discount: 0,
            grandTotal: 1299,
            paymentMethod: 'CASH',
        };

        const pdfConfig = {
            enabled: true,
            autoSend: false,
            defaultChannel: 'WHATSAPP_FIRST',
            includeStoreCredit: false,
            includeShopDetails: true,
            includeReviewLink: true,
            defaultCountryCode: '91',
            whatsappProvider: 'META_API',
            metaPhoneNumberId: '1446804745184600',
            metaAccessToken: 'fake-token',
            metaTemplateName: 'tax_invoice_v3',
            metaLanguageCode: 'en_US',
            metaSendInvoiceAsPdf: true,
            metaPdfTemplateName: 'tax_invoice_pdf',
            smsProvider: 'DIRECT',
        };

        // 1) Happy path: uploads PDF and sends document header + 5 body parameters
        await messagingService.sendInvoiceMessage(db, invoicePayload, pdfConfig, {
            generatePdf: async () => Buffer.from('%PDF-1.4 sample'),
        });

        assert.ok(requests[0].url.endsWith('/media'));
        const metaMsg = requests[1].body;
        assert.equal(metaMsg.template.name, 'tax_invoice_pdf');
        const headerComp = metaMsg.template.components.find(c => c.type === 'header');
        assert.equal(headerComp.parameters[0].type, 'document');
        assert.equal(headerComp.parameters[0].document.id, 'media_pdf_999');
        assert.equal(headerComp.parameters[0].document.filename, 'Zain_Gents_Palace_Invoice_2256.pdf');
        const bodyParams = metaMsg.template.components.find(c => c.type === 'body').parameters;
        assert.equal(bodyParams.length, 5);
        assert.equal(bodyParams[0].text, 'Rahul (9847123456)');
        assert.equal(bodyParams[1].text, '2256');
        assert.equal(bodyParams[3].text, '1299.00');
        assert.equal(bodyParams[4].text, 'CASH');

        // 2) Failure path: generatePdf throws -> falls back to tax_invoice_v3 text template
        await messagingService.sendInvoiceMessage(db, invoicePayload, pdfConfig, {
            generatePdf: async () => {
                throw new Error('Chromium printToPDF unavailable');
            },
        });
        const fallbackMsg = requests[2].body;
        assert.equal(fallbackMsg.template.name, 'tax_invoice_v3');
        assert.equal(fallbackMsg.template.components.find(c => c.type === 'header'), undefined);
        assert.equal(fallbackMsg.template.components.find(c => c.type === 'body').parameters.length, 8);
    } finally {
        axios.post = origPost;
    }
});

test('extractInboundMessageContent & downloadMetaWhatsAppMedia capture UPI screenshot image cleanly', async () => {
    const mediaMod = loadTsModule(
        path.resolve(__dirname, '../zain-pos-api/src/services/whatsappMedia.ts')
    );

    const extracted = mediaMod.extractInboundMessageContent({
        type: 'image',
        image: {
            id: 'media_upi_777',
            mime_type: 'image/jpeg',
            caption: 'Paid 2598 via GPay',
        },
    });
    assert.equal(extracted.type, 'image');
    assert.equal(extracted.mediaId, 'media_upi_777');
    assert.equal(extracted.mediaMimeType, 'image/jpeg');
    assert.equal(extracted.body, 'Paid 2598 via GPay');

    const fakeBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const mockFetch = async (url) => {
        if (String(url).includes('graph.facebook.com')) {
            return {
                ok: true,
                json: async () => ({
                    url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=777',
                    mime_type: 'image/jpeg',
                }),
            };
        }
        return {
            ok: true,
            headers: { get: () => 'image/jpeg' },
            arrayBuffer: async () => fakeBytes.buffer.slice(fakeBytes.byteOffset, fakeBytes.byteOffset + fakeBytes.byteLength),
        };
    };

    const downloaded = await mediaMod.downloadMetaWhatsAppMedia('media_upi_777', 'tok_abc', mockFetch);
    assert.equal(downloaded.mimeType, 'image/jpeg');
    assert.equal(downloaded.base64, fakeBytes.toString('base64'));

    const loc = mediaMod.extractInboundMessageContent({
        type: 'location',
        location: { latitude: 12.2556, longitude: 75.1342, name: 'Nileshwar', address: 'Raja Road' },
    });
    assert.equal(loc.type, 'location');
    assert.match(loc.body, /https:\/\/maps\.google\.com\/\?q=12\.2556,75\.1342/);

    const contact = mediaMod.extractInboundMessageContent({
        type: 'contacts',
        contacts: [{ name: { formatted_name: 'Faisal' }, phones: [{ phone: '+91 9847001122' }] }],
    });
    assert.equal(contact.type, 'contacts');
    assert.match(contact.body, /Faisal: \+91 9847001122/);

    const adReply = mediaMod.extractInboundMessageContent({
        type: 'text',
        text: { body: 'Size XL available?' },
        referral: { source_type: 'ad', headline: 'Pure Linen Shirts' },
    });
    assert.match(adReply.body, /From AD: Pure Linen Shirts/);
    assert.match(adReply.body, /Size XL available\?/);
});


