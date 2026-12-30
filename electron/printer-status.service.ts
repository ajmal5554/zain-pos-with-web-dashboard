import { execFile } from 'child_process';

// Winspool.h printer attribute & status bitflags
export const PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400;
export const PRINTER_STATUS_PAUSED = 0x00000001;
export const PRINTER_STATUS_ERROR = 0x00000002;
export const PRINTER_STATUS_PENDING_DELETION = 0x00000004;
export const PRINTER_STATUS_PAPER_JAM = 0x00000008;
export const PRINTER_STATUS_PAPER_OUT = 0x00000010;
export const PRINTER_STATUS_PAPER_PROBLEM = 0x00000040;
export const PRINTER_STATUS_OFFLINE = 0x00000080;
export const PRINTER_STATUS_NOT_AVAILABLE = 0x00001000;
export const PRINTER_STATUS_USER_INTERVENTION = 0x00100000;
export const PRINTER_STATUS_DOOR_OPEN = 0x00400000;

export interface PrinterStatusEvaluation {
    ready: boolean;
    statusLabel: string;
    reason?: string;
}

export interface WindowsPrinterStatusResult extends PrinterStatusEvaluation {
    installed: boolean;
    attributes?: number;
    status?: number;
    jobs?: number;
}

export function evaluateWinspoolPrinterStatus(
    printerName: string,
    attributes: number,
    status: number
): PrinterStatusEvaluation {
    const attr = Number(attributes) || 0;
    const st = Number(status) || 0;

    if (
        (attr & PRINTER_ATTRIBUTE_WORK_OFFLINE) !== 0 ||
        (st & PRINTER_STATUS_OFFLINE) !== 0 ||
        (st & PRINTER_STATUS_NOT_AVAILABLE) !== 0
    ) {
        return {
            ready: false,
            statusLabel: 'Offline',
            reason: `Printer "${printerName}" is offline. Turn it on and check the USB/network cable.`,
        };
    }

    if ((st & PRINTER_STATUS_PENDING_DELETION) !== 0) {
        return {
            ready: false,
            statusLabel: 'Removing',
            reason: `Printer "${printerName}" is being removed in Windows.`,
        };
    }

    if ((st & PRINTER_STATUS_PAUSED) !== 0) {
        return {
            ready: false,
            statusLabel: 'Paused',
            reason: `Printer "${printerName}" is paused in Windows. Resume it in Printers & scanners.`,
        };
    }

    if ((st & PRINTER_STATUS_DOOR_OPEN) !== 0) {
        return {
            ready: false,
            statusLabel: 'Cover Open',
            reason: `Printer "${printerName}" cover is open. Close the cover firmly before printing.`,
        };
    }

    if ((st & PRINTER_STATUS_PAPER_OUT) !== 0) {
        return {
            ready: false,
            statusLabel: 'Out of Paper',
            reason: `Printer "${printerName}" is out of paper/labels.`,
        };
    }

    if ((st & (PRINTER_STATUS_PAPER_JAM | PRINTER_STATUS_PAPER_PROBLEM)) !== 0) {
        return {
            ready: false,
            statusLabel: 'Paper Issue',
            reason: `Printer "${printerName}" has a paper jam or media feed error.`,
        };
    }

    if ((st & (PRINTER_STATUS_ERROR | PRINTER_STATUS_USER_INTERVENTION)) !== 0) {
        return {
            ready: false,
            statusLabel: 'Error',
            reason: `Printer "${printerName}" reported an error or needs attention. Check the printer indicator.`,
        };
    }

    return {
        ready: true,
        statusLabel: 'Ready',
    };
}

const WINSPOOL_CHECK_SCRIPT = [
    '$printer = $env:ZAIN_CHECK_PRINTER',
    'if ([string]::IsNullOrWhiteSpace($printer)) { Write-Output "NOT_OPEN"; exit 0 }',
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class ZainWinspoolStatus {',
    '    [StructLayout(LayoutKind.Sequential)]',
    '    public struct PRINTER_INFO_2_HDR {',
    '        public IntPtr pServerName; public IntPtr pPrinterName; public IntPtr pShareName; public IntPtr pPortName;',
    '        public IntPtr pDriverName; public IntPtr pComment; public IntPtr pLocation; public IntPtr pDevMode;',
    '        public IntPtr pSepFile; public IntPtr pPrintProcessor; public IntPtr pDatatype; public IntPtr pParameters;',
    '        public IntPtr pSecurityDescriptor;',
    '        public uint Attributes; public uint Priority; public uint DefaultPriority;',
    '        public uint StartTime; public uint UntilTime; public uint Status; public uint cJobs; public uint AveragePPM;',
    '    }',
    '    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]',
    '    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);',
    '    [DllImport("winspool.drv", SetLastError = true)]',
    '    public static extern bool ClosePrinter(IntPtr hPrinter);',
    '    [DllImport("winspool.drv", EntryPoint = "GetPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]',
    '    public static extern bool GetPrinter(IntPtr hPrinter, int Level, IntPtr pPrinter, int cbBuf, out int pcbNeeded);',
    '    public static string Query(string name) {',
    '        IntPtr h;',
    '        if (!OpenPrinter(name, out h, IntPtr.Zero)) return "NOT_OPEN";',
    '        try {',
    '            int needed = 0;',
    '            GetPrinter(h, 2, IntPtr.Zero, 0, out needed);',
    '            if (needed <= 0) return "NO_INFO";',
    '            IntPtr buf = Marshal.AllocHGlobal(needed);',
    '            try {',
    '                if (!GetPrinter(h, 2, buf, needed, out needed)) return "GET_FAIL";',
    '                var info = Marshal.PtrToStructure<PRINTER_INFO_2_HDR>(buf);',
    '                return "OK|" + info.Attributes + "|" + info.Status + "|" + info.cJobs;',
    '            } finally { Marshal.FreeHGlobal(buf); }',
    '        } finally { ClosePrinter(h); }',
    '    }',
    '}',
    '"@ -ErrorAction Stop',
    'Write-Output ([ZainWinspoolStatus]::Query($printer))',
].join('\n');

export async function checkWindowsPrinterStatus(printerName: string): Promise<WindowsPrinterStatusResult> {
    const cleanName = String(printerName || '').trim();
    if (!cleanName) {
        return { installed: false, ready: false, statusLabel: 'Missing', reason: 'No printer selected.' };
    }
    if (process.platform !== 'win32') {
        return { installed: true, ready: true, statusLabel: 'Ready' };
    }

    return new Promise((resolve) => {
        execFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', WINSPOOL_CHECK_SCRIPT],
            {
                env: { ...process.env, ZAIN_CHECK_PRINTER: cleanName },
                timeout: 5000,
                windowsHide: true,
            },
            (err, stdout) => {
                if (err) {
                    resolve({ installed: true, ready: true, statusLabel: 'Unverified' });
                    return;
                }
                const lastLine = String(stdout || '').trim().split(/\r?\n/).pop() || '';
                if (lastLine === 'NOT_OPEN') {
                    resolve({
                        installed: false,
                        ready: false,
                        statusLabel: 'Not Installed',
                        reason: `Printer "${cleanName}" is not installed in Windows.`,
                    });
                    return;
                }
                if (lastLine.startsWith('OK|')) {
                    const [, attrStr, statusStr, jobsStr] = lastLine.split('|');
                    const attributes = Number(attrStr || 0);
                    const status = Number(statusStr || 0);
                    const jobs = Number(jobsStr || 0);
                    const evaluation = evaluateWinspoolPrinterStatus(cleanName, attributes, status);
                    resolve({
                        installed: true,
                        ...evaluation,
                        attributes,
                        status,
                        jobs: Number.isFinite(jobs) ? jobs : 0,
                    });
                    return;
                }
                resolve({ installed: true, ready: true, statusLabel: 'Unverified' });
            }
        );
    });
}

export async function assertPrinterReady(
    webContents: { getPrintersAsync: () => Promise<Array<{ name: string; isDefault?: boolean; status?: number }>> },
    requestedDeviceName?: string,
    kind: 'label' | 'receipt' = 'label',
    statusChecker: (name: string) => Promise<WindowsPrinterStatusResult> = checkWindowsPrinterStatus
): Promise<{ name: string; isDefault: boolean; statusLabel: string }> {
    const labelNoun = kind === 'receipt' ? 'Receipt' : 'Label';
    const trimmed = typeof requestedDeviceName === 'string' ? requestedDeviceName.trim() : '';
    const printers = await webContents.getPrintersAsync();

    const target = trimmed
        ? printers.find((p) => p.name === trimmed)
        : printers.find((p) => p.isDefault);

    if (!target) {
        if (trimmed) {
            throw new Error(
                `${labelNoun} printer "${trimmed}" is not installed in Windows. Select a connected printer in Settings → Printing.`
            );
        }
        throw new Error(
            `No ${kind} printer is configured and no default Windows printer was found. Select one in Settings → Printing.`
        );
    }

    const winStatus = await statusChecker(target.name);
    if (!winStatus.ready) {
        throw new Error(winStatus.reason || `${labelNoun} printer "${target.name}" is not ready (${winStatus.statusLabel}).`);
    }

    return {
        name: target.name,
        isDefault: Boolean(target.isDefault),
        statusLabel: winStatus.statusLabel,
    };
}
