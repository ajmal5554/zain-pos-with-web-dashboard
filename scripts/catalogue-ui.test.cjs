const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const transpile = source => ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const descriptionExports = {};
vm.runInNewContext(transpile(fs.readFileSync(path.join(root, 'src/lib/catalogueDescription.ts'), 'utf8')),
    { exports: descriptionExports, module: { exports: descriptionExports } });
const labelTemplateExports = {};
vm.runInNewContext(transpile(fs.readFileSync(path.join(root, 'src/lib/labelTemplate.ts'), 'utf8')),
    { exports: labelTemplateExports, module: { exports: labelTemplateExports } });
const catalogueScopeExports = {};
vm.runInNewContext(transpile(fs.readFileSync(path.join(root, 'src/lib/catalogueScope.ts'), 'utf8')),
    { exports: catalogueScopeExports, module: { exports: catalogueScopeExports } });

// Execute the actual component callbacks, not a second implementation of their behavior.
// Every database, IPC, timer and printer dependency below is isolated in memory.
function callback(file, name, bindings = {}) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let initializer;
    function visit(node) {
        if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) initializer = node.initializer;
        ts.forEachChild(node, visit);
    }
    visit(ast);
    assert.ok(initializer, `${file}: missing ${name}`);
    const context = vm.createContext({
        ...descriptionExports,
        ...labelTemplateExports,
        ...catalogueScopeExports,
        console: { error() {}, log() {} },
        crypto: webcrypto,
        useCallback: fn => fn,
        useMemo: fn => fn(),
        setTimeout: fn => { fn(); },
        editLoading: false, editError: '',
        ...bindings,
    });
    vm.runInContext(transpile(`globalThis.subject = ${initializer.getText(ast)};`), context);
    return { run: context.subject, context };
}

const productsFile = 'src/pages/Products.tsx';
const labelsFile = 'src/components/ui/StickerPrintModal.tsx';
const posFile = 'src/pages/POS.tsx';
const variant = {
    id: 'saved-variant', barcode: '0012345', sku: 'SH-XL', size: 'XL', brand: 'Crazy Heart',
    fabric: 'Cotton', quality: 'Oxford', collar: 'Spread', pocket: 'Single', styleRef: 'Premium',
    mrp: 700, sellingPrice: 650, isPrepared: false, updatedAt: 'sale-changed-stock-revision',
    product: { id: 'saved-product', name: 'Shirt', updatedAt: 'catalogue-revision' },
};

function editHarness() {
    const pending = [];
    const state = { modal: false, loading: false, error: '', product: null, form: null, tableLoadingChanges: 0 };
    const bindings = {
        user: { id: 'manager' }, saveInFlight: { current: false }, saveRequest: { current: null },
        editRevision: { current: 0 }, editInFlight: { current: null }, categories: [],
        createEmptyVariant: () => ({ id: 'temp-new' }),
        setShowModal: value => { state.modal = value; },
        setEditLoading: value => { state.loading = value; },
        setEditError: value => { state.error = value; },
        setEditingProduct: value => { state.product = value; },
        setFormData: value => { state.form = value; },
        setLoading: () => { state.tableLoadingChanges++; },
        window: { electronAPI: { catalogue: { getProduct: (id, userId) => new Promise((resolve, reject) => pending.push({ id, userId, resolve, reject })) } } },
    };
    return {
        ...callback(productsFile, 'handleEditProduct', bindings), pending, state, bindings,
        reset: callback(productsFile, 'resetForm', bindings).run,
    };
}

test('Products Edit opens immediately without replacing catalogue rows and waits for fresh complete details', async () => {
    const h = editHarness();
    const waiting = h.run({ id: 'p', name: 'Listed Shirt' });
    assert.equal(h.state.modal, true);
    assert.equal(h.state.loading, true);
    assert.equal(h.state.product.name, 'Listed Shirt');
    assert.equal(h.state.form, null);
    assert.equal(h.state.tableLoadingChanges, 0);
    assert.equal(h.pending[0].userId, 'manager');
    h.pending[0].resolve({ success: true, data: { id: 'p', name: 'Fresh Shirt', updatedAt: 'exact-revision', variants: [variant, { ...variant, id: 'second' }] } });
    await waiting;
    assert.equal(h.state.loading, false);
    assert.equal(h.state.product.updatedAt, 'exact-revision');
    assert.equal(h.state.form.name, 'Fresh Shirt');
    assert.equal(h.state.form.variants.length, 2);
    assert.equal(h.state.form.variants[0].barcode, '0012345');
    assert.equal(h.state.tableLoadingChanges, 0);
});

test('Products Edit coalesces repeated clicks and ignores an older response while another product loads', async () => {
    const h = editHarness();
    const first = h.run({ id: 'a', name: 'A' });
    await h.run({ id: 'a', name: 'A' });
    assert.equal(h.pending.length, 1);
    const second = h.run({ id: 'b', name: 'B' });
    h.pending[0].resolve({ success: true, data: { id: 'a', name: 'Old A', variants: [variant] } });
    await first;
    assert.equal(h.state.product.id, 'b');
    assert.equal(h.state.loading, true);
    assert.equal(h.state.form, null);
    h.pending[1].resolve({ success: true, data: { id: 'b', name: 'Fresh B', variants: [variant] } });
    await second;
    assert.equal(h.state.form.name, 'Fresh B');
    assert.equal(h.state.loading, false);
});

test('Resetting Products editor invalidates late success and failure without overwriting a new draft', async () => {
    for (const fail of [false, true]) {
        const h = editHarness();
        const waiting = h.run({ id: 'p', name: 'Old edit' });
        h.reset();
        assert.equal(h.state.loading, false);
        if (fail) h.pending[0].reject(new Error('Old request failed'));
        else h.pending[0].resolve({ success: true, data: { id: 'p', name: 'Old details', variants: [variant] } });
        await waiting;
        assert.equal(h.state.form.name, '');
        assert.equal(h.state.product, null);
        assert.equal(h.state.error, '');
        assert.equal(h.state.tableLoadingChanges, 0);
    }
});

test('Products editor keeps a failed read in the modal and can retry without flashing the catalogue', async () => {
    const h = editHarness();
    const waiting = h.run({ id: 'p', name: 'Shirt' });
    h.pending[0].resolve({ success: false, error: 'Database busy' });
    await waiting;
    assert.equal(h.state.modal, true);
    assert.equal(h.state.loading, false);
    assert.match(h.state.error, /Database busy/);
    const retry = h.run(h.state.product);
    assert.equal(h.state.error, '');
    assert.equal(h.state.loading, true);
    h.pending[1].resolve({ success: true, data: { id: 'p', name: 'Shirt', variants: [variant] } });
    await retry;
    assert.equal(h.state.error, '');
    assert.equal(h.state.form.name, 'Shirt');
    assert.equal(h.state.tableLoadingChanges, 0);
});

test('Products cannot save an editor that is loading or failed to load', async () => {
    for (const status of [{ editLoading: true }, { editError: 'Read failed' }]) {
        const { run } = callback(productsFile, 'executeSaveProduct', {
            ...status, saveInFlight: { current: false },
            setSaving: () => assert.fail('Saving must not start before complete details load'),
        });
        await run();
    }
});

test('Products load handles denied/malformed responses without storing an error object as rows', async () => {
    for (const response of [{ success: false, error: 'Session expired' }, { success: true, data: {} }]) {
        let rows = [], error = '', loading = false;
        const { run } = callback(productsFile, 'loadData', {
            user: { id: 'user' }, searchQuery: '', loadRevision: { current: 0 },
            categoriesLoaded: { current: false }, hasLoadedProducts: { current: false },
            window: { electronAPI: { catalogue: { listProducts: async () => response } } },
            db: { categories: { findMany: async () => [] } },
            setProducts: value => { rows = value; }, setCategories() {},
            setLoadError: value => { error = value; }, setLoading: value => { loading = value; },
        });
        await run();
        assert.ok(Array.isArray(rows));
        assert.match(error, /Session expired|invalid response/);
        assert.equal(loading, false);
    }
});

test('Products ignores a slower old load and supplies caller identity for compatibility', async () => {
    const pending = [];
    let rows;
    const { run, context } = callback(productsFile, 'loadData', {
        user: { id: 'user' }, searchQuery: 'A', loadRevision: { current: 0 },
        categoriesLoaded: { current: false }, hasLoadedProducts: { current: false },
        window: { electronAPI: { catalogue: { listProducts: args => new Promise(resolve => pending.push({ args, resolve })) } } },
        db: { categories: { findMany: async () => [] } },
        setProducts: value => { rows = value; }, setCategories() {}, setLoadError() {}, setLoading() {},
    });
    const oldLoad = run();
    context.searchQuery = 'B';
    const newLoad = run();
    pending[1].resolve({ success: true, data: [{ id: 'B' }] });
    await newLoad;
    pending[0].resolve({ success: true, data: [{ id: 'A' }] });
    await oldLoad;
    assert.equal(rows[0].id, 'B');
    assert.equal(pending[0].args.userId, 'user');
    assert.equal(pending[0].args.summary, true);
});

test('Products reserves codes through the backend, excludes drafts and never regenerates saved codes', async () => {
    const requests = [];
    const form = { variants: [{ id: 'temp-a', barcode: '1002' }, { id: 'temp-b', barcode: '' }, variant] };
    const { run, context } = callback(productsFile, 'generateSequentialBarcode', {
        user: { id: 'user' }, formData: form, barcodeRequests: { current: new Set() },
        setGeneratingCodes() {}, showToast() {},
        setFormData: update => { context.formData = update(context.formData); },
        window: { electronAPI: { catalogue: { generateBarcode: async args => {
            requests.push(args); return { success: true, data: { barcode: '1003' } };
        } } } },
    });
    await run('temp-b');
    await run(variant.id);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].draftId, 'temp-b');
    assert.ok(requests[0].excludeCodes.includes('1002'));
    assert.ok(requests[0].excludeCodes.includes('0012345'));
    assert.equal(context.formData.variants[1].barcode, '1003');
    assert.equal(context.formData.variants[2].barcode, '0012345');
});

test('Products retries the same payload with one request ID and omits stock, activation and hidden costs', async () => {
    const payloads = [];
    const { run, context } = callback(productsFile, 'executeSaveProduct', {
        user: { id: 'manager', role: 'CASHIER', permViewCostPrice: false },
        editingProduct: null, saveInFlight: { current: false }, saveRequest: { current: null },
        formData: { name: 'Shirt', categoryId: 'shirts', taxRate: 5, hsn: '', variants: [{ ...variant, id: 'temp-a', stock: 99, isPrepared: false }] },
        toNumber: value => Number(value) || 0,
        setSaving() {}, showToast() {}, setShowModal() {}, resetForm() {}, loadData() {},
        window: { electronAPI: { catalogue: { saveProduct: async payload => {
            payloads.push(payload); return { success: false, error: 'Response lost; retry' };
        } } } },
    });
    await run(); await run();
    assert.equal(payloads[0].requestId, payloads[1].requestId);
    assert.equal(payloads[0].userId, 'manager');
    assert.equal(payloads[0].variants[0].barcodeDraftId, 'temp-a');
    for (const key of ['stock', 'isPrepared', 'costPrice']) assert.equal(key in payloads[0].variants[0], false);
    context.formData.name = 'Changed Shirt';
    await run();
    assert.notEqual(payloads[1].requestId, payloads[2].requestId);
});

test('Products omits readonly assigned codes exactly and sends explicit HSN clearing with its edit revision', async () => {
    let payload;
    const { run } = callback(productsFile, 'executeSaveProduct', {
        user: { id: 'admin', role: 'ADMIN' },
        editingProduct: variant.product, saveInFlight: { current: false }, saveRequest: { current: null },
        formData: { name: 'Shirt', categoryId: 'shirts', taxRate: 5, hsn: '', variants: [{ ...variant, sku: 'SH  001' }] },
        toNumber: value => Number(value) || 0,
        setSaving() {}, showToast() {}, setShowModal() {}, resetForm() {}, loadData() {},
        window: { electronAPI: { catalogue: { saveProduct: async value => {
            payload = value; return { success: false, error: 'Stopped before writes' };
        } } } },
    });
    await run();
    assert.equal('sku' in payload.variants[0], false);
    assert.equal('barcode' in payload.variants[0], false);
    assert.equal(payload.hsn, null);
    assert.equal(payload.updatedAt, 'catalogue-revision');
});

test('Products refuses printing drafts and callers without sticker permission', async () => {
    let reads = 0, opened = false;
    const { run, context } = callback(productsFile, 'handlePrintLabel', {
        user: { id: 'user' }, canPrintLabels: true, showToast() {},
        window: { electronAPI: { catalogue: { getProduct: async () => {
            reads++; return { success: true, data: { ...variant.product, variants: [variant] } };
        } } } },
        setSelectedVariant() {}, setSelectedProduct() {}, setShowStickerModal: value => { opened = value; },
    });
    await run({ id: 'temp-a' }, variant.product);
    assert.equal(reads, 0);
    context.canPrintLabels = false;
    await run(variant, variant.product);
    assert.equal(reads, 0);
    context.canPrintLabels = true;
    await run(variant, variant.product);
    assert.equal(reads, 1); assert.equal(opened, true);
});

function labelHarness(overrides = {}) {
    const jobs = [], notices = [];
    let reads = 0;
    const subject = callback(labelsFile, 'handlePrint', {
        quantity: 5, canPrintLabels: true, printing: { current: false }, setIsPrinting() {},
        settingsLoading: false, settingsError: '',
        config: { width: 32, height: 18, perRow: 2, gapX: 2, marginLeft: 2, marginTop: 0, contentScale: 75, rowDelayMs: 300 },
        product: variant.product, variant,
        layout: [
            { visible: true, type: 'product_name', styles: {} },
            { visible: true, type: 'product_code', styles: {} },
        ],
        shopSettings: { shopName: 'Shop' },
        formatIndianCurrency: value => `Rs.${value}`,
        createBarcodeSvgMarkup: () => '<svg />',
        db: { settings: { findUnique: async () => { reads++; return null; } } },
        showToast: (...args) => notices.push(args),
        window: { electronAPI: { print: { label: async data => { jobs.push(data); return { success: true }; } } } },
        ...overrides,
    });
    return { ...subject, jobs, notices, reads: () => reads };
}

test('Labels reject blank, fractional, nonpositive and excessive copy counts before printer access', async () => {
    for (const quantity of ['', 0, -1, 1.5, 201, Infinity]) {
        const harness = labelHarness({ quantity });
        await harness.run();
        assert.equal(harness.jobs.length, 0);
        assert.equal(harness.reads(), 0);
        assert.match(harness.notices[0][0], /whole number.*1 to 200/);
    }
});

test('Labels allow up to 200 copies in a single continuous job and support global/mid-batch cancellation', async () => {
    const storeEvents = [];
    const storeState = {
        cancelRequested: false,
        startJob: job => storeEvents.push({ type: 'start', quantity: job.quantity, rowCount: job.rowCount }),
        finishSpooling: () => storeEvents.push({ type: 'finishSpooling' }),
        clearJob: () => storeEvents.push({ type: 'clearJob' }),
        setRowDelayAbort: () => {},
    };
    const batch200 = labelHarness({ quantity: 200, useLabelPrintStore: { getState: () => storeState } });
    await batch200.run();
    assert.equal(batch200.jobs.length, 1);
    assert.equal(batch200.jobs[0].options.pageCount, 100);
    assert.equal(batch200.jobs[0].auditMeta.labelsInBatch, 200);
    assert.equal((batch200.jobs[0].html.match(/class="sticker"/g) || []).length, 200);
    assert.deepEqual(storeEvents, [{ type: 'start', quantity: 200, rowCount: 100 }, { type: 'finishSpooling' }]);

    const finalized = [];
    const cancelRef = { current: false };
    const rowCancel = labelHarness({
        quantity: 6,
        cancelRequestedRef: cancelRef,
        config: { width: 32, height: 18, perRow: 2, gapX: 2, marginLeft: 2, marginTop: 0, contentScale: 75, rowDelayMs: 300, printMode: 'row_by_row' },
        window: {
            electronAPI: {
                print: {
                    label: async data => {
                        rowCancel.jobs.push(data);
                        cancelRef.current = true;
                        return { success: true };
                    },
                    finalizeLabelJob: async args => { finalized.push(args); return { success: true }; },
                },
            },
        },
    });
    await rowCancel.run();
    assert.equal(rowCancel.jobs.length, 1);
    assert.equal(finalized.length, 1);
    assert.match(finalized[0].abortedReason, /Cancelled/);
    assert.match(rowCancel.notices[0][0], /cancelled/i);
});

test('Labels restore the compact product name, preserve code strings, escape HTML and print five copies in a single continuous job', async () => {
    const harness = labelHarness({ product: { ...variant.product, name: 'Shirt </title><script>bad()</script>' } });
    await harness.run();
    assert.equal(harness.jobs.length, 1);
    const html = harness.jobs[0].html;
    assert.equal((html.match(/class="label-page/g) || []).length, 3);
    assert.equal((html.match(/class="sheet"/g) || []).length, 3);
    assert.equal((html.match(/class="sticker"/g) || []).length, 5);
    assert.equal((html.match(/class="sticker blank"/g) || []).length, 1);
    assert.ok(html.includes('0012345'));
    assert.ok(html.includes('Shirt &lt;/title&gt;&lt;script&gt;bad()&lt;/script&gt;'));
    assert.equal(html.includes('Collar: Spread'), false);
    assert.equal(html.includes('Pocket: Single'), false);
    assert.equal(html.includes('white-space: normal; word-break: break-word'), false);
    assert.ok(html.includes('&lt;/title&gt;&lt;script&gt;'));
    assert.equal(html.includes('<script>bad()'), false);
    assert.equal(harness.jobs[0].options.pageCount, 3);
    assert.equal(harness.jobs[0].auditMeta.labelsInBatch, 5);
    assert.equal(harness.jobs[0].auditMeta.rowCount, 1);
    assert.equal(harness.jobs[0].expectedUpdatedAt, 'catalogue-revision');
    assert.equal(harness.jobs[0].barcode, '0012345');
    assert.equal(harness.context.printing.current, false);
    assert.equal(variant.isPrepared, false);
});

test('Labels support optional row-by-row paced mode for five copies across three rows', async () => {
    const harness = labelHarness({
        config: { width: 32, height: 18, perRow: 2, gapX: 2, marginLeft: 2, marginTop: 0, contentScale: 75, rowDelayMs: 300, printMode: 'row_by_row' },
    });
    await harness.run();
    assert.equal(harness.jobs.length, 3);
    const html = harness.jobs.map(job => job.html).join('');
    assert.equal((html.match(/class="sticker"/g) || []).length, 5);
    assert.equal((html.match(/class="sticker blank"/g) || []).length, 1);
    assert.deepEqual(harness.jobs.map(job => job.auditMeta.labelsInBatch), [2, 2, 1]);
});

test('Labels serialize repeated clicks and stop on a truthful printer failure', async () => {
    let release, calls = 0;
    const harness = labelHarness({ window: { electronAPI: { print: { label: () => {
        calls++;
        return new Promise(resolve => { release = resolve; });
    } } } } });
    const first = harness.run();
    await new Promise(resolve => setImmediate(resolve));
    await harness.run();
    assert.equal(calls, 1);
    release({ success: false, error: 'Printer offline' });
    await first;
    assert.equal(calls, 1);
    assert.match(harness.notices[0][0], /Printer offline/);
    assert.equal(harness.context.printing.current, false);
});

test('Labels deny drafts, unauthorized printing and invalid calibration without printer access', async () => {
    for (const overrides of [
        { variant: { ...variant, id: 'temp-a' } },
        { canPrintLabels: false },
        { config: { perRow: 0 } },
        { settingsLoading: true },
        { settingsError: 'Saved layout could not load' },
    ]) {
        const harness = labelHarness(overrides);
        await harness.run();
        assert.equal(harness.jobs.length, 0);
        assert.equal(harness.reads(), 0);
    }
});

test('Labels report saved settings load failures and retry the actual loader before enabling printing', async () => {
    let loading, error, layout, config;
    const customLayout = [{ id: 'custom-name', type: 'product_name', visible: true, styles: { fontSize: 9 } }];
    let failing = true;
    const { run } = callback(labelsFile, 'loadSettings', {
        settingsLoadId: { current: 0 },
        DEFAULT_LABEL_LAYOUT: labelTemplateExports.DEFAULT_LABEL_LAYOUT,
        DEFAULT_PRINT_CONFIG: labelTemplateExports.DEFAULT_STICKER_CONFIG,
        db: { settings: { findUnique: async args => {
            if (failing) throw new Error('Settings unavailable');
            if (args.where.key === 'LABEL_LAYOUT') return { value: JSON.stringify(customLayout) };
            if (args.where.key === 'STICKER_PRINT_CONFIG') return { value: JSON.stringify({ width: 40 }) };
            return null;
        } } },
        setSettingsLoading: value => { loading = value; }, setSettingsError: value => { error = value; },
        setLayout: value => { layout = value; }, setShopSettings() {}, setConfig: value => { config = value; },
    });
    const initialLoad = run();
    assert.equal(loading, true);
    await initialLoad;
    assert.equal(loading, false);
    assert.match(error, /Settings unavailable/);
    assert.equal(layout, undefined);
    failing = false;
    await run();
    assert.equal(loading, false);
    assert.equal(error, '');
    assert.equal(layout[0].styles.fontSize, 9);
    assert.equal(config.width, 40);
    assert.equal(config.height, 18);
});

test('POS consumes enriched variants, rejects prepared selection and snapshots structured identity', async () => {
    const prepared = { ...variant, isPrepared: true };
    let loaded, item;
    const notices = [];
    const loader = callback(posFile, 'loadProducts', {
        user: { id: 'cashier' },
        window: { electronAPI: { catalogue: { listVariants: async () => ({ success: true, data: [prepared] }) } } },
        setProducts: value => { loaded = value; }, showNotification: (...args) => notices.push(args),
    });
    await loader.run();
    assert.equal(loaded[0].isPrepared, true);
    const selector = callback(posFile, 'handleProductClick', {
        user: { role: 'CASHIER', permAddItem: true },
        showNotification: (...args) => notices.push(args), addItem: value => { item = value; },
        markAsChanged() {}, barcodeInputRef: { current: { focus() {} } },
    });
    selector.run(loaded[0]);
    assert.equal(item, undefined);
    assert.match(notices[0][0], /conversion pending/);
    selector.run(variant);
    assert.ok(item.productName.includes('Oxford'));
    assert.ok(item.productName.includes('Ref: Premium'));
    assert.equal(item.variantInfo, '');
});

test('POS scanning rejects prepared codes before adding an item and keeps leading-zero strings', async () => {
    let item, focusTimers = [];
    const notices = [];
    const { run, context } = callback(posFile, 'handleBarcodeSubmit', {
        barcode: '0012345', items: [], user: { role: 'CASHIER', permAddItem: true },
        barcodeMap: new Map([['0012345', { ...variant, isPrepared: true }]]),
        showNotification: (...args) => notices.push(args), addItem: value => { item = value; },
        setBarcode() {}, markAsChanged() {}, handleCheckout() {},
        barcodeInputRef: { current: { focus() { focusTimers.push('focused'); } } },
    });
    await run({ preventDefault() {} });
    assert.equal(item, undefined);
    assert.match(notices[0][0], /conversion pending/);
    context.barcodeMap.set('0012345', variant);
    await run({ preventDefault() {} });
    assert.equal(item.barcode, '0012345');
    assert.ok(item.productName.includes('Oxford'));
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.ok(focusTimers.length >= 2);
});

test('POS keeps barcode scanner focused after loading completes and on non-input actions', () => {
    const posSource = fs.readFileSync(path.join(root, posFile), 'utf8');
    assert.match(posSource, /loadingSession[\s\S]*barcodeInputRef\.current\?\.focus\(\)/);
    assert.match(posSource, /mouseup[\s\S]*refocusIfIdle/);
    assert.match(posSource, /!\s*isEditable\s*&&\s*barcodeInputRef\.current/);
});

test('Replacement picker searches structured identity and blocks prepared selection', () => {
    const prepared = { ...variant, isPrepared: true };
    const search = callback('src/components/sales/ReplacementProductPicker.tsx', 'filteredProducts', {
        products: [prepared], searchQuery: 'crazy oxford premium',
    });
    assert.equal(search.run.length, 1);
    let selected = false;
    const selector = callback('src/components/sales/ReplacementProductPicker.tsx', 'handleSelect', {
        onSelectProduct: () => { selected = true; }, showToast() {},
        setSearchQuery() {}, setIsOpen() {}, setHighlightedIndex() {}, inputRef: { current: { focus() {} } },
    });
    selector.run(prepared);
    assert.equal(selected, false);
    selector.run(variant);
    assert.equal(selected, true);
});

test('Sales replacement callback separately rejects prepared variants and creates rich new snapshots', () => {
    let replacements = [];
    const selector = callback('src/pages/Sales.tsx', 'handleAddReplacementProduct', {
        showToast() {}, setExchangeNewItems: update => { replacements = update(replacements); },
    });
    selector.run({ ...variant, isPrepared: true });
    assert.equal(replacements.length, 0);
    selector.run(variant);
    assert.ok(replacements[0].productName.includes('Crazy Heart'));
    assert.ok(replacements[0].productName.includes('Oxford'));
});

test('Garment fields keep trouser and unrecognized categories out of a shirt-specific form', () => {
    assert.equal(descriptionExports.getCategoryGarmentFields('Trousers').optional.includes('collar'), false);
    assert.equal(descriptionExports.getCategoryGarmentFields('Accessories').optional.includes('sleeve'), false);
    assert.equal(descriptionExports.getCategoryGarmentFields('Shirts').optional.includes('sleeve'), true);
});

test('Products separation keeps Old Item Chart distinct and excludes legacy/prepared items from audited Out of Stock counts', () => {
    const auditedInStock = {
        id: 'p-audited-ok', name: 'Brooklyn - Plain - L', categoryId: 'shirts',
        hasTrackedVariant: true, hasPreparedVariant: false, totalStock: 10,
        variants: [{ id: 'v1', barcode: '722463', stock: 10, minStock: 5, isTracked: true, isPrepared: false }],
    };
    const auditedLow = {
        id: 'p-audited-low', name: 'Casino Club - Checks - L', categoryId: 'shirts',
        hasTrackedVariant: true, hasPreparedVariant: false, totalStock: 1,
        variants: [{ id: 'v2', barcode: '955049', stock: 1, minStock: 5, isTracked: true, isPrepared: false }],
    };
    const preparedOnly = {
        id: 'p-prepared', name: 'New Draft Shirt', categoryId: 'shirts',
        hasTrackedVariant: false, hasPreparedVariant: true, totalStock: 0,
        variants: [{ id: 'v3', barcode: '100001', stock: 0, minStock: 5, isTracked: false, isPrepared: true }],
    };
    const legacyShirt = {
        id: 'p-legacy-1', name: 'Shirt 1295', categoryId: 'shirts', category: { id: 'shirts', name: 'Shirts' },
        hasTrackedVariant: false, hasPreparedVariant: false, totalStock: 0,
        variants: [{ id: 'v4', barcode: '4649666', stock: 0, minStock: 5, isTracked: false, isPrepared: false }],
    };
    const legacyJockey = {
        id: 'p-legacy-2', name: 'JOCKEY TRUNKS 299', categoryId: 'general', category: { id: 'general', name: 'General' },
        hasTrackedVariant: false, hasPreparedVariant: false, totalStock: 0,
        variants: [{ id: 'v5', barcode: '4649663', stock: 0, minStock: 5, isTracked: false, isPrepared: false }],
    };

    const all = [auditedInStock, auditedLow, preparedOnly, legacyShirt, legacyJockey];
    const audited = all.filter(catalogueScopeExports.isAuditedOrPreparedProduct);
    const legacy = all.filter(p => !catalogueScopeExports.isAuditedOrPreparedProduct(p));
    assert.deepEqual(audited.map(p => p.id), ['p-audited-ok', 'p-audited-low', 'p-prepared']);
    assert.deepEqual(legacy.map(p => p.id), ['p-legacy-1', 'p-legacy-2']);

    const stats = catalogueScopeExports.computeAuditedStockStats(audited);
    assert.deepEqual({ ...stats }, { total: 3, inStock: 1, lowStock: 1, outOfStock: 0, prepared: 1 });

    const auditedList = callback(productsFile, 'filteredProducts', {
        auditedProducts: audited, legacyProducts: legacy,
        catalogueTab: 'AUDITED', stockFilter: 'OUT_OF_STOCK', legacyCategoryFilter: 'ALL',
        sortBy: 'alphabetical', sortDirection: 'asc',
    }).run;
    assert.equal(auditedList.length, 0);

    const legacyList = callback(productsFile, 'filteredProducts', {
        auditedProducts: audited, legacyProducts: legacy,
        catalogueTab: 'LEGACY', stockFilter: 'ALL', legacyCategoryFilter: 'general',
        sortBy: 'alphabetical', sortDirection: 'asc',
    }).run;
    assert.deepEqual(Array.from(legacyList, p => p.id), ['p-legacy-2']);
});

test('Products price update on Old Item Chart omits tracking fields and preserves legacy tab state', async () => {
    let savedPayload;
    let currentTab = 'LEGACY';
    const legacyVariant = {
        id: 'legacy-var-1', barcode: '4649666', sku: 'SKU-4649666', size: 'Standard',
        color: '', brand: '', fabric: '', quality: '', pattern: '', sleeve: '', fit: '',
        collar: '', pocket: '', styleRef: '', isPrepared: false, isTracked: false,
        mrp: 1395, sellingPrice: 1295, costPrice: 700, stock: 0, minStock: 5, isActive: true,
    };
    const { run } = callback(productsFile, 'executeSaveProduct', {
        user: { id: 'admin', role: 'ADMIN', permViewCostPrice: true },
        editingProduct: { id: 'legacy-prod-1', name: 'Shirt 1295', updatedAt: 'rev-1', hasTrackedVariant: false, hasPreparedVariant: false },
        saveInFlight: { current: false }, saveRequest: { current: null },
        formData: { name: 'Shirt 1295', categoryId: 'shirts', taxRate: 5, hsn: '', variants: [legacyVariant] },
        toNumber: (value, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback),
        setSaving() {}, showToast() {}, setShowModal() {}, resetForm() {}, loadData() {},
        setCatalogueTab: value => { currentTab = value; },
        window: {
            electronAPI: {
                catalogue: {
                    saveProduct: async payload => {
                        savedPayload = payload;
                        return { success: true, data: { id: 'legacy-prod-1' } };
                    },
                },
            },
        },
    });
    await run();
    assert.equal(currentTab, 'LEGACY');
    assert.equal('isTracked' in savedPayload.variants[0], false);
    assert.equal('isPrepared' in savedPayload.variants[0], false);
    assert.equal('stock' in savedPayload.variants[0], false);
    assert.equal(savedPayload.variants[0].mrp, 1395);
    assert.equal(savedPayload.variants[0].sellingPrice, 1295);
});

test('Products create sends catalogueType=OLD_CHART and switches to Old Item Chart tab when adding an old chart item', async () => {
    const payloads = [];
    let currentTab = 'AUDITED';
    const baseVariant = {
        id: 'temp-old-1999', barcode: '4649999', sku: '', size: '', color: '',
        brand: '', fabric: '', quality: '', pattern: '', sleeve: '', fit: '',
        collar: '', pocket: '', styleRef: '', isPrepared: false,
        mrp: 1999, sellingPrice: 1999, costPrice: '', stock: 0, minStock: 5, isActive: true,
    };
    const { run, context } = callback(productsFile, 'executeSaveProduct', {
        user: { id: 'admin', role: 'ADMIN', permViewCostPrice: true },
        editingProduct: null,
        createCatalogueType: 'OLD_CHART',
        saveInFlight: { current: false }, saveRequest: { current: null },
        formData: { name: 'Shirt 1999', categoryId: 'shirts', taxRate: 5, hsn: '', variants: [baseVariant] },
        toNumber: (value, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback),
        setSaving() {}, showToast() {}, setShowModal() {}, resetForm() {}, loadData() {},
        setCatalogueTab: value => { currentTab = value; },
        window: {
            electronAPI: {
                catalogue: {
                    saveProduct: async payload => {
                        payloads.push(payload);
                        return { success: true, data: { id: 'new-old-1' } };
                    },
                },
            },
        },
    });
    await run();
    assert.equal(payloads[0].catalogueType, 'OLD_CHART');
    assert.equal('isPrepared' in payloads[0].variants[0], false);
    assert.equal('isTracked' in payloads[0].variants[0], false);
    assert.equal(currentTab, 'LEGACY');

    context.createCatalogueType = 'PREPARED';
    context.formData = { name: 'Crazy Heart - Plain - L', categoryId: 'shirts', taxRate: 5, hsn: '', variants: [{ ...baseVariant, id: 'temp-new-1299', barcode: '100999', mrp: 1299, sellingPrice: 1299 }] };
    await run();
    assert.equal('catalogueType' in payloads[1], false);
    assert.equal(currentTab, 'AUDITED');
});
