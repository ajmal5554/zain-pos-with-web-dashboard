const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const svc = {};
vm.runInNewContext(
    ts.transpileModule(fs.readFileSync(path.join(root, 'electron/printer-status.service.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    {
        exports: svc,
        module: { exports: svc },
        require: (name) => (name === 'child_process' ? { execFile() {} } : {}),
        process,
        Buffer,
    }
);

test('evaluateWinspoolPrinterStatus blocks offline, paused, cover open, paper out, jam and error states', () => {
    const ready = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720, 0);
    assert.equal(ready.ready, true);
    assert.equal(ready.statusLabel, 'Ready');

    const offline = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720 | svc.PRINTER_ATTRIBUTE_WORK_OFFLINE, 0);
    assert.equal(offline.ready, false);
    assert.equal(offline.statusLabel, 'Offline');
    assert.match(offline.reason, /offline/i);

    const paused = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720, svc.PRINTER_STATUS_PAUSED);
    assert.equal(paused.ready, false);
    assert.equal(paused.statusLabel, 'Paused');

    const doorOpen = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720, svc.PRINTER_STATUS_DOOR_OPEN);
    assert.equal(doorOpen.ready, false);
    assert.equal(doorOpen.statusLabel, 'Cover Open');

    const paperOut = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720, svc.PRINTER_STATUS_PAPER_OUT);
    assert.equal(paperOut.ready, false);
    assert.equal(paperOut.statusLabel, 'Out of Paper');

    const jam = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720, svc.PRINTER_STATUS_PAPER_JAM);
    assert.equal(jam.ready, false);
    assert.equal(jam.statusLabel, 'Paper Issue');

    const error = svc.evaluateWinspoolPrinterStatus('TSC TE244', 6720, svc.PRINTER_STATUS_ERROR);
    assert.equal(error.ready, false);
    assert.equal(error.statusLabel, 'Error');
});

test('assertPrinterReady blocks missing, unconfigured, or offline printers and passes ready printers', async () => {
    const fakeWebContents = {
        getPrintersAsync: async () => [
            { name: 'TSC TE244', isDefault: false, status: 0 },
            { name: 'EPSON TM-T82X Receipt', isDefault: true, status: 0 },
        ],
    };

    await assert.rejects(
        () => svc.assertPrinterReady(fakeWebContents, 'Missing Printer', 'label', async () => ({ installed: true, ready: true, statusLabel: 'Ready' })),
        /not installed in Windows/
    );

    await assert.rejects(
        () => svc.assertPrinterReady({ getPrintersAsync: async () => [] }, '', 'label', async () => ({ installed: true, ready: true, statusLabel: 'Ready' })),
        /No label printer is configured/
    );

    await assert.rejects(
        () => svc.assertPrinterReady(fakeWebContents, 'TSC TE244', 'label', async () => ({
            installed: true,
            ready: false,
            statusLabel: 'Offline',
            reason: 'Printer "TSC TE244" is offline.',
        })),
        /is offline/
    );

    const okDefault = await svc.assertPrinterReady(fakeWebContents, '', 'receipt', async () => ({
        installed: true,
        ready: true,
        statusLabel: 'Ready',
    }));
    assert.equal(okDefault.name, 'EPSON TM-T82X Receipt');
    assert.equal(okDefault.isDefault, true);
    assert.equal(okDefault.statusLabel, 'Ready');
});
