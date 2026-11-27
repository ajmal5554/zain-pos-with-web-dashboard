const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');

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
    new Function('require', 'exports', 'module', compiled)(require, mod.exports, mod);
    return mod.exports;
}

const { isMissingSavedSaleError, shouldRequireDiscountWarning, getBalanceDisplayState } = loadTsModule(
    path.resolve(__dirname, '../src/lib/saleEdit.ts')
);

test('isMissingSavedSaleError identifies missing sale errors and preserves real failures', () => {
    assert.equal(isMissingSavedSaleError('Sale not found'), true);
    assert.equal(isMissingSavedSaleError('Could not verify the current bill. Sale not found'), true);
    assert.equal(isMissingSavedSaleError('SQLITE_BUSY: database is locked'), false);
    assert.equal(isMissingSavedSaleError(''), false);
    assert.equal(isMissingSavedSaleError(null), false);
});

test('new sale triggers high discount and zero discount warnings normally', () => {
    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: false,
            originalSale: null,
            subtotal: 1000,
            discount: 150,
        }),
        { needsHighDiscountConfirm: true, needsNoDiscountConfirm: false }
    );

    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: false,
            originalSale: null,
            subtotal: 1000,
            discount: 0,
        }),
        { needsHighDiscountConfirm: false, needsNoDiscountConfirm: true }
    );

    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: false,
            originalSale: null,
            subtotal: 1000,
            discount: 50,
        }),
        { needsHighDiscountConfirm: false, needsNoDiscountConfirm: false }
    );
});

test('editing sale without changing discount skips duplicate warnings (e.g. Cash to UPI)', () => {
    // Previously confirmed >10% discount remains unchanged
    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: true,
            originalSale: { subtotal: 1000, discount: 200 },
            subtotal: 1000,
            discount: 200,
        }),
        { needsHighDiscountConfirm: false, needsNoDiscountConfirm: false }
    );

    // Previously confirmed 0 discount remains unchanged
    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: true,
            originalSale: { subtotal: 1000, discount: 0 },
            subtotal: 1000,
            discount: 0,
        }),
        { needsHighDiscountConfirm: false, needsNoDiscountConfirm: false }
    );
});

test('editing sale warns when discount is increased above 10% or removed to zero', () => {
    // Discount increased from 15% to 25%
    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: true,
            originalSale: { subtotal: 1000, discount: 150 },
            subtotal: 1000,
            discount: 250,
        }),
        { needsHighDiscountConfirm: true, needsNoDiscountConfirm: false }
    );

    // Existing discount removed completely
    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: true,
            originalSale: { subtotal: 1000, discount: 100 },
            subtotal: 1000,
            discount: 0,
        }),
        { needsHighDiscountConfirm: false, needsNoDiscountConfirm: true }
    );

    // Fixed discount kept while items removed raises effective percentage from 10% to 20%
    assert.deepEqual(
        shouldRequireDiscountWarning({
            isEditMode: true,
            originalSale: { subtotal: 2000, discount: 200 },
            subtotal: 1000,
            discount: 200,
        }),
        { needsHighDiscountConfirm: true, needsNoDiscountConfirm: false }
    );
});

test('getBalanceDisplayState shows exact Refund Due, Balance Due, and Net Payable without clamping negative refunds to 0', () => {
    // New sale
    assert.deepEqual(
        getBalanceDisplayState({ isSavedBill: false, balanceDue: 700, remainingDue: 700 }),
        { label: 'Net Payable', amount: 700, tone: 'primary' }
    );

    // Saved bill, customer increased discount from 70 to 100 -> -30 balanceDue => Refund Due ₹30
    assert.deepEqual(
        getBalanceDisplayState({ isSavedBill: true, balanceDue: -30, remainingDue: 600 }),
        { label: 'Refund Due', amount: 30, tone: 'refund' }
    );

    // Saved bill, customer removed 70 discount -> +70 balanceDue => Balance Due ₹70
    assert.deepEqual(
        getBalanceDisplayState({ isSavedBill: true, balanceDue: 70, remainingDue: 700 }),
        { label: 'Balance Due', amount: 70, tone: 'collect' }
    );

    // Saved bill balanced at 0
    assert.deepEqual(
        getBalanceDisplayState({ isSavedBill: true, balanceDue: 0, remainingDue: 630 }),
        { label: 'Balance Due', amount: 0, tone: 'primary' }
    );
});
