const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');
const { createRequire } = require('node:module');

function loadTsModule(filePath, stubs = {}) {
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
        if (Object.prototype.hasOwnProperty.call(stubs, name)) {
            return stubs[name];
        }
        if (name.startsWith('.')) {
            const absolute = path.resolve(path.dirname(filePath), name);
            const tsPath = absolute.endsWith('.ts') ? absolute : `${absolute}.ts`;
            if (fs.existsSync(tsPath)) return loadTsModule(tsPath, stubs);
        }
        return sourceRequire(name);
    };
    new Function('require', 'exports', 'module', compiled)(localRequire, mod.exports, mod);
    return mod.exports;
}

const qrCode = loadTsModule(path.resolve(__dirname, '../src/lib/qrCode.ts'));
const printServiceMod = loadTsModule(
    path.resolve(__dirname, '../src/services/print.service.ts'),
    {
        './barcode.service': { barcodeService: {} },
        '../lib/db': { db: {} },
    }
);

const sampleReceiptData = {
    billNo: 2045,
    date: new Date('2026-11-12T12:00:00Z'),
    shopName: 'ZAIN GENTS PALACE',
    shopAddress: 'RAJA ROAD, NILESHWAR',
    shopPhone: '9037106449',
    gstin: '32PVGPS0686J1ZV',
    customerName: 'Walk-in Customer',
    items: [{ name: 'Cotton Shirt', quantity: 1, mrp: 800, rate: 750, total: 750 }],
    subtotal: 750,
    discount: 0,
    cgst: 17.86,
    sgst: 17.86,
    grandTotal: 750,
    paymentMethod: 'CASH',
    paidAmount: 750,
    changeAmount: 0,
    userName: 'Staff',
};

test('generateQrSvg generates a crisp black-on-white SVG and handles empty input', () => {
    assert.equal(qrCode.generateQrSvg(''), '');
    assert.equal(qrCode.generateQrSvg('   '), '');

    const svg = qrCode.generateQrSvg('https://g.page/r/zain-gents-palace/review', 120);
    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.includes('width="120"'));
    assert.ok(svg.includes('height="120"'));
    assert.ok(svg.includes('fill="#ffffff"'));
    assert.ok(svg.includes('fill="#000000"'));
    assert.ok(svg.includes('<rect '));
});

test('generateReceiptHtml renders QR code when reviewUrl is configured and hides it when blank', () => {
    const htmlWithReview = printServiceMod.generateReceiptHtml(
        { ...sampleReceiptData, reviewUrl: 'https://g.page/r/zain-gents-palace/review' },
        printServiceMod.DEFAULT_RECEIPT_LAYOUT
    );
    assert.ok(htmlWithReview.includes('<svg '));
    assert.ok(htmlWithReview.includes('Scan to leave a Google Review'));

    const htmlWithoutReview = printServiceMod.generateReceiptHtml(
        { ...sampleReceiptData, reviewUrl: '' },
        printServiceMod.DEFAULT_RECEIPT_LAYOUT
    );
    assert.ok(!htmlWithoutReview.includes('<svg '));
    assert.ok(!htmlWithoutReview.includes('Scan to leave a Google Review'));

    const interactiveWithoutReview = printServiceMod.generateReceiptHtml(
        { ...sampleReceiptData, reviewUrl: '' },
        printServiceMod.DEFAULT_RECEIPT_LAYOUT,
        undefined,
        { interactive: true }
    );
    assert.ok(interactiveWithoutReview.includes('[GOOGLE REVIEW QR'));
});

test('generateReceiptHtml honors block-level custom qrUrl override', () => {
    const customBlocks = [
        {
            id: 'qr-custom',
            type: 'qr_code',
            content: 'Rate us!',
            styles: { align: 'center', fontSize: 10, qrSize: 96, qrUrl: 'https://example.com/custom-review' },
            visible: true,
        },
    ];

    const html = printServiceMod.generateReceiptHtml(
        { ...sampleReceiptData, reviewUrl: '' },
        customBlocks
    );
    assert.ok(html.includes('<svg '));
    assert.ok(html.includes('width="96"'));
    assert.ok(html.includes('Rate us!'));
});

