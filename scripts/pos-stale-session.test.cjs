const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const helperPath = path.resolve(__dirname, '../src/lib/saleEdit.ts');
const helperSource = fs.readFileSync(helperPath, 'utf8');
const compiled = ts.transpileModule(helperSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const helperModule = new Module(helperPath, module);
helperModule.filename = helperPath;
helperModule.paths = Module._nodeModulePaths(path.dirname(helperPath));
helperModule._compile(compiled, helperPath);
const { hasLaterSaleOnBusinessDay } = helperModule.exports;

test('a persisted POS bill is stale when a later bill exists on the same business day', () => {
    const sale = { id: 'sale-2436', createdAt: new Date(2026, 11, 5, 18, 26) };
    const later = { id: 'sale-2437', createdAt: new Date(2026, 11, 5, 19, 13) };
    assert.equal(hasLaterSaleOnBusinessDay(sale, [sale, later]), true);
});

test('a later bill on another business day does not stale this bill', () => {
    const sale = { id: 'sale-2436', createdAt: new Date(2026, 11, 5, 18, 26) };
    const tomorrow = { id: 'sale-2438', createdAt: new Date(2026, 11, 6, 9, 0) };
    assert.equal(hasLaterSaleOnBusinessDay(sale, [tomorrow]), false);
});

test('the same bill and older bills do not count as a later sale', () => {
    const sale = { id: 'sale-2437', createdAt: new Date(2026, 11, 5, 19, 13) };
    const older = { id: 'sale-2436', createdAt: new Date(2026, 11, 5, 18, 26) };
    assert.equal(hasLaterSaleOnBusinessDay(sale, [sale, older]), false);
});

test('POS invalidates an in-flight restore when New is pressed and checks session eligibility', () => {
    const posSource = fs.readFileSync(path.resolve(__dirname, '../src/pages/POS.tsx'), 'utf8');
    assert.match(posSource, /canResumeActiveSession\(sale\.id\)/);
    assert.match(posSource, /const handleNewSale = \(\) => \{\s*\/\/ Invalidate any in-flight saved-session lookup before resetting the cart\.\s*sessionLoadId\.current\+\+/);
    assert.match(posSource, /Expire a completed bill even when the POS window stays open across midnight/);
    assert.match(posSource, /getNextBillNo\(\)\.then/);
});

test('the backend blocks stale same-day sale updates as a final guard', () => {
    const mainSource = fs.readFileSync(path.resolve(__dirname, '../electron/main.ts'), 'utf8');
    const updateStart = mainSource.indexOf("ipcMain.handle('sales:updateSale'");
    const updateEnd = mainSource.indexOf('// Professional Exchange Handler', updateStart);
    assert.notEqual(updateStart, -1);
    assert.notEqual(updateEnd, -1);
    const updateHandler = mainSource.slice(updateStart, updateEnd);
    assert.match(updateHandler, /findLaterSaleOnBusinessDay\(tx, originalSale\)/);
    assert.match(updateHandler, /isSameLocalBusinessDay\(originalSale\.actualSaleDate \|\| originalSale\.createdAt\)/);
});

test('the browser dev bridge exposes the same persisted-session safety check', () => {
    const bridgeSource = fs.readFileSync(path.resolve(__dirname, '../electron/devBridge.cjs'), 'utf8');
    assert.match(bridgeSource, /case 'sales:canResumeActiveSession'/);
    assert.match(bridgeSource, /hasLaterSaleOnBusinessDay\(sale, \[candidate\]\)/);
});
