import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Modal } from './Modal';
import { Button } from './Button';
import { ConfirmDialog } from './ConfirmDialog';
import { formatIndianCurrency } from '../../lib/format';
import { db } from '../../lib/db';
import { Settings, XCircle } from 'lucide-react';
import { showToast } from './Toast';
import { escapeHtml, formatVariantDescription } from '../../lib/catalogueDescription';
import { useAuthStore } from '../../store/authStore';
import { useLabelPrintStore } from '../../store/labelPrintStore';

import { DEFAULT_LABEL_LAYOUT, DEFAULT_STICKER_CONFIG as DEFAULT_PRINT_CONFIG, restoreLegacyLabelCode, validateStickerConfig, labelOverflow } from '../../lib/labelTemplate';
import type { LabelBlock } from '../../lib/labelTemplate';
export type { LabelBlock } from '../../lib/labelTemplate';
import { LabelStickerPreview } from './LabelStickerPreview';
interface StickerPrintModalProps {
    isOpen: boolean;
    onClose: () => void;
    product: any;
    variant: any;
}

export const StickerPrintModal: React.FC<StickerPrintModalProps> = ({
    isOpen,
    onClose,
    product,
    variant,
}) => {
    // Barcode rendering tuned for thermal label scanners:
    // add quiet zone and avoid ultra-thin bars that fail intermittently.
    const BARCODE_MODULE_WIDTH = 1.4;
    const BARCODE_QUIET_MARGIN = 6;

    const [quantity, setQuantity] = useState<number | ''>(1);
    const [layout, setLayout] = useState<LabelBlock[]>(DEFAULT_LABEL_LAYOUT);
    const [shopSettings, setShopSettings] = useState<any>({ shopName: 'Zain POS' });
    const [showConfig, setShowConfig] = useState(false);
    const [isPrinting, setIsPrinting] = useState(false);
    const [settingsLoading, setSettingsLoading] = useState(true);
    const [settingsError, setSettingsError] = useState('');
    const [showLargeBatchConfirm, setShowLargeBatchConfirm] = useState(false);
    const activeLabelJob = useLabelPrintStore((s) => s.activeJob);
    const cancellingPrint = useLabelPrintStore((s) => s.cancelling);
    const printing = useRef(false);
    const settingsLoadId = useRef(0);
    const quantityInputRef = useRef<HTMLInputElement>(null);
    const cancelRequestedRef = useRef(false);
    const { user } = useAuthStore();
    const canPrintLabels = user?.role === 'ADMIN' || Boolean(user?.permPrintSticker);

    // Print Configuration State (Defaults updated to match user's physical configuration)
    const [config, setConfig] = useState(DEFAULT_PRINT_CONFIG);




    useEffect(() => {
        let rafId = 0;
        if (isOpen) {
            setQuantity(1);
            setShowLargeBatchConfirm(false);
            cancelRequestedRef.current = false;
            loadSettings();
            if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
                rafId = window.requestAnimationFrame(() => {
                    quantityInputRef.current?.focus();
                    quantityInputRef.current?.select();
                });
            }
        } else {
            setShowLargeBatchConfirm(false);
        }
        return () => {
            settingsLoadId.current++;
            if (rafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
                window.cancelAnimationFrame(rafId);
            }
        };
    }, [isOpen, variant?.id]);

    // Load saved settings
    const loadSettings = async () => {
        const loadId = ++settingsLoadId.current;
        setSettingsLoading(true);
        setSettingsError('');
        try {
            const [layoutResult, shopResult, configResult] = await Promise.all([
                db.settings.findUnique({ where: { key: 'LABEL_LAYOUT' } }),
                db.settings.findUnique({ where: { key: 'SHOP_SETTINGS' } }),
                db.settings.findUnique({ where: { key: 'STICKER_PRINT_CONFIG' } })
            ]);

            const nextLayout = restoreLegacyLabelCode(layoutResult?.value ? JSON.parse(layoutResult.value) : DEFAULT_LABEL_LAYOUT);
            const nextShop = shopResult?.value ? JSON.parse(shopResult.value) : { shopName: 'Zain POS' };
            const savedConfig = validateStickerConfig(configResult?.value ? JSON.parse(configResult.value) : DEFAULT_PRINT_CONFIG);
            if (!Array.isArray(nextLayout) || nextLayout.some(block => !block || typeof block.type !== 'string' || !block.styles) ||
                !nextShop || typeof nextShop !== 'object' || Array.isArray(nextShop) ||
                !savedConfig || typeof savedConfig !== 'object' || Array.isArray(savedConfig)) {
                throw new Error('Saved label settings are invalid. Check printer settings and retry.');
            }
            if (loadId !== settingsLoadId.current) return;
            setLayout(nextLayout);
            setShopSettings(nextShop);
            setConfig({ ...DEFAULT_PRINT_CONFIG, ...savedConfig });
        } catch (error) {
            if (loadId !== settingsLoadId.current) return;
            console.error('Failed to load settings:', error);
            setSettingsError((error as Error).message || 'Could not load saved label settings.');
        } finally {
            if (loadId === settingsLoadId.current) setSettingsLoading(false);
        }
    };

    const createBarcodeSvgMarkup = (code: string, height: number) => {
        try {
            const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            JsBarcode(svgEl, code, {
                format: 'CODE128',
                width: BARCODE_MODULE_WIDTH,
                height,
                displayValue: false,
                margin: BARCODE_QUIET_MARGIN,
                lineColor: '#000000',
                background: '#ffffff'
            });
            return new XMLSerializer().serializeToString(svgEl);
        } catch (error) {
            console.error('Failed to build barcode markup:', error);
            return '';
        }
    };

    const handlePrint = async () => {
        if (printing.current) return;
        if (settingsLoading || settingsError) {
            showToast(settingsError || 'Wait for saved label settings to load before printing.', 'error');
            return;
        }
        if (!canPrintLabels) {
            showToast('Permission denied: you cannot print labels.', 'warning');
            return;
        }
        if (!product?.id || !variant?.id || variant.id.startsWith('temp-') || !(variant.barcode || variant.sku)) {
            showToast('Save this variant with a unique code before printing labels.', 'warning');
            return;
        }
        if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 200) {
            showToast('Enter a whole number of labels from 1 to 200.', 'error');
            return;
        }
        if (!Number.isInteger(config.perRow) || config.perRow < 1 || config.perRow > 10 ||
            !Number.isFinite(config.width) || config.width <= 0 ||
            !Number.isFinite(config.height) || config.height <= 0 ||
            !Number.isFinite(config.contentScale) || config.contentScale <= 0) {
            showToast('Printer calibration is invalid. Check label settings before printing.', 'error');
            return;
        }
        if (typeof cancelRequestedRef !== 'undefined') cancelRequestedRef.current = false;
        const printStore = typeof useLabelPrintStore !== 'undefined' ? useLabelPrintStore.getState() : null;
        printing.current = true;
        setIsPrinting(true);
        let printCompleted = false;
        try {
        let labelPrinterName: string | undefined;
        try {
            const printerSetting = await db.settings.findUnique({ where: { key: 'PRINTER_CONFIG' } });
            if (printerSetting?.value) {
                const parsed = JSON.parse(printerSetting.value);
                if (parsed?.labelPrinter && typeof parsed.labelPrinter === 'string') {
                    labelPrinterName = parsed.labelPrinter.trim();
                }
            }
        } catch (error) {
            console.error('Failed to load printer config for label print:', error);
        }

        const safeQuantity = quantity;
        const safeMarginLeft = Math.max(0, Number(config.marginLeft) || 0);
        const safeMarginTop = Math.max(0, Number(config.marginTop) || 0);
        const rowDelayMs = Math.max(300, Number((config as any).rowDelayMs) || 1200);
        const printMode = (config as any).printMode === 'row_by_row' ? 'row_by_row' : 'single_job';
        const rowCount = Math.ceil(safeQuantity / config.perRow);
        const rowPitchMm = config.height;
        const sheetWidthMm = (config.width * config.perRow) + (config.gapX * (config.perRow - 1));
        const pageWidthMm = sheetWidthMm + safeMarginLeft;
        const pageHeightMm = rowPitchMm + safeMarginTop;
        const safePageBoxHeightMm = Number(Math.max(1, pageHeightMm - 0.25).toFixed(2));
        const printJobId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `lbl-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const variantLabel = formatVariantDescription(product.name, variant);
        const labelSource = variant.isPrepared ? 'Stock Audit / Preparation' : 'Sticker Print Modal';
        printStore?.startJob({
            printJobId,
            quantity: safeQuantity,
            rowCount,
            productName: String(product.name || 'Label'),
            deviceName: labelPrinterName,
            printMode,
        });

        const buildStickerHtml = () => {
            const blocksHTML = layout.map(block => {
                if (!block.visible) return '';

                const style = `
                    text-align: ${block.styles.align || 'center'};
                    font-size: ${block.styles.fontSize || 10}pt;
                    font-weight: ${block.styles.bold ? 'bold' : 'normal'};
                    margin-top: ${block.styles.marginTop || 0}px;
                    margin-bottom: ${block.styles.marginBottom || 0}px;
                    line-height: 1.1;
                    white-space: nowrap;
                    overflow: hidden;
                `;

                switch (block.type) {
                    case 'shop_name':
                        return `<div style="${style}">${escapeHtml(block.content || shopSettings.shopName || '')}</div>`;
                    case 'product_name': {
                        return `<div style="${style}">${escapeHtml(String(block.content || product.name))}</div>`;
                    }
                    case 'price':
                        return `<div style="${style}">MRP: ${formatIndianCurrency(variant.mrp)}</div>`;
                    case 'barcode':
                        const barcodeMarkup = createBarcodeSvgMarkup(
                            String(variant.barcode || variant.sku || ''),
                            block.styles.height || 30
                        );
                        return `<div style="${style} display: flex; justify-content: ${block.styles.align || 'center'};">
                                    ${barcodeMarkup || `<div style="font-size:8pt;">${escapeHtml(String(variant.barcode || variant.sku || ''))}</div>`}
                                </div>`;
                    case 'text':
                        return `<div style="${style}">${escapeHtml(block.content || '')}</div>`;
                    case 'product_code':
                        return `<div style="${style}">${escapeHtml(String(variant.barcode || variant.sku || ''))}</div>`;
                    case 'meta_row':
                        return `<div style="${style} display: flex; justify-content: space-between;">
                                    <span>${escapeHtml(String(variant.barcode || variant.sku || ''))}</span>
                                    <span>${formatIndianCurrency(variant.sellingPrice)}</span>
                                </div>`;
                    case 'divider':
                        return `<div style="border-top: 1px solid black; margin: 2px 0;"></div>`;
                    case 'spacer':
                        return `<div style="height: ${block.styles.height || 10}px"></div>`;
                    default: return '';
                }
            }).join('');

            return `<div class="sticker">
                        <div class="content-wrapper">
                            ${blocksHTML}
                        </div>
                    </div>`;
        };

        try {
            const singleStickerHtml = buildStickerHtml();
            const buildRowSheetHtml = (stickersInThisRow: number) => {
                const rowStickers = Array(stickersInThisRow).fill(singleStickerHtml);
                const emptySlots = Math.max(0, config.perRow - stickersInThisRow);
                for (let i = 0; i < emptySlots; i++) {
                    rowStickers.push(`<div class="sticker blank"></div>`);
                }
                return `<div class="sheet">${rowStickers.join('')}</div>`;
            };

            const buildDocumentHtml = (rowSheets: string[]) => {
                const pagesHtml = rowSheets
                    .map((sheetHtml, index) =>
                        `<div class="label-page${index < rowSheets.length - 1 ? ' has-break' : ''}">${sheetHtml}</div>`
                    )
                    .join('');
                return `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <title>Print Stickers - ${escapeHtml(product.name)}</title>
                        <style>
                            @media print {
                                @page {
                                    size: ${pageWidthMm}mm ${pageHeightMm}mm;
                                    margin: 0mm;
                                }
                                html, body {
                                    margin: 0;
                                    padding: 0;
                                }
                            }
                            html, body {
                                width: ${pageWidthMm}mm;
                                margin: 0;
                                padding: 0;
                                background: #fff;
                            }
                            body {
                                font-family: Arial, sans-serif;
                                box-sizing: border-box;
                            }
                            .label-page {
                                width: ${pageWidthMm}mm;
                                height: ${safePageBoxHeightMm}mm;
                                overflow: hidden;
                                margin: 0;
                                padding: 0;
                                box-sizing: border-box;
                                page-break-inside: avoid;
                                break-inside: avoid;
                            }
                            .label-page.has-break {
                                page-break-after: always;
                                break-after: page;
                            }
                            .sheet {
                                width: ${sheetWidthMm}mm;
                                height: ${rowPitchMm}mm;
                                display: grid;
                                grid-template-columns: repeat(${config.perRow}, ${config.width}mm);
                                grid-auto-rows: ${config.height}mm;
                                column-gap: ${config.gapX}mm;
                                transform: translate(${safeMarginLeft}mm, ${safeMarginTop}mm);
                                transform-origin: top left;
                            }
                            .sticker {
                                width: ${config.width}mm;
                                height: ${config.height}mm;
                                padding: 1mm;
                                box-sizing: border-box;
                                display: block;
                                overflow: hidden;
                                flex-direction: column;
                            }
                            .sticker.blank {
                                visibility: hidden;
                            }
                            .sticker > div {
                                font-size: 10pt;
                            }
                            .content-wrapper svg { max-width: 100%; height: auto; flex-shrink: 1; }
                            .content-wrapper {
                                transform: scale(${config.contentScale / 100});
                                transform-origin: top left;
                                width: ${100 * (100 / config.contentScale)}%;
                                height: ${100 * (100 / config.contentScale)}%;
                            }
                        </style>
                    </head>
                    <body>${pagesHtml}</body>
                    </html>
                `;
            };

            const isCancelled = () =>
                (typeof cancelRequestedRef !== 'undefined' && Boolean(cancelRequestedRef.current)) ||
                Boolean(typeof useLabelPrintStore !== 'undefined' && useLabelPrintStore.getState().cancelRequested);

            if (printMode === 'single_job') {
                const rowSheets: string[] = [];
                for (let row = 0; row < rowCount; row++) {
                    const stickersInThisRow = Math.min(config.perRow, safeQuantity - (row * config.perRow));
                    rowSheets.push(buildRowSheetHtml(stickersInThisRow));
                }

                const result = await window.electronAPI.print.label({
                    html: buildDocumentHtml(rowSheets),
                    variantId: variant.id,
                    productId: product.id,
                    barcode: String(variant.barcode || variant.sku),
                    expectedUpdatedAt: product.updatedAt,
                    options: {
                        pageWidthMm,
                        pageHeightMm,
                        pageCount: rowCount,
                        deviceName: labelPrinterName,
                    },
                    auditMeta: {
                        printJobId,
                        labelsInBatch: safeQuantity,
                        requestedTotal: safeQuantity,
                        rowIndex: 0,
                        rowCount: 1,
                        productName: product.name,
                        variantLabel,
                        source: labelSource,
                    },
                });
                if (result?.cancelled || isCancelled()) {
                    printStore?.clearJob();
                    showToast('Label print job cancelled.', 'warning');
                    return;
                }
                if (!result?.success) {
                    printStore?.clearJob();
                    showToast(`Label print failed: ${result?.error || 'Unknown error'}`, 'error');
                    return;
                }
            } else {
                for (let row = 0; row < rowCount; row++) {
                    if (isCancelled()) {
                        void window.electronAPI.print.finalizeLabelJob?.({
                            printJobId,
                            abortedReason: 'Cancelled by user',
                        });
                        printStore?.clearJob();
                        showToast('Label print cancelled.', 'warning');
                        return;
                    }
                    const stickersInThisRow = Math.min(config.perRow, safeQuantity - (row * config.perRow));
                    const result = await window.electronAPI.print.label({
                        html: buildDocumentHtml([buildRowSheetHtml(stickersInThisRow)]),
                        variantId: variant.id,
                        productId: product.id,
                        barcode: String(variant.barcode || variant.sku),
                        expectedUpdatedAt: product.updatedAt,
                        options: {
                            pageWidthMm,
                            pageHeightMm,
                            pageCount: 1,
                            deviceName: labelPrinterName
                        },
                        auditMeta: {
                            printJobId,
                            labelsInBatch: stickersInThisRow,
                            requestedTotal: safeQuantity,
                            rowIndex: row,
                            rowCount,
                            productName: product.name,
                            variantLabel,
                            source: labelSource,
                        }
                    });
                    if (result?.cancelled || isCancelled()) {
                        void window.electronAPI.print.finalizeLabelJob?.({
                            printJobId,
                            abortedReason: 'Cancelled by user',
                        });
                        printStore?.clearJob();
                        showToast('Label print cancelled.', 'warning');
                        return;
                    }
                    if (!result?.success) {
                        void window.electronAPI.print.finalizeLabelJob?.({
                            printJobId,
                            abortedReason: result?.error || 'Print failed',
                        });
                        printStore?.clearJob();
                        showToast(`Label print failed on row ${row + 1}: ${result?.error || 'Unknown error'}`, 'error');
                        return;
                    }

                    // Optional pacing delay for thermal drivers configured to print row-by-row.
                    if (row < rowCount - 1) {
                        await new Promise<void>((resolve) => {
                            const timer = setTimeout(() => {
                                printStore?.setRowDelayAbort(null);
                                resolve();
                            }, rowDelayMs);
                            printStore?.setRowDelayAbort(() => {
                                clearTimeout(timer);
                                printStore?.setRowDelayAbort(null);
                                resolve();
                            });
                        });
                        if (isCancelled()) {
                            void window.electronAPI.print.finalizeLabelJob?.({
                                printJobId,
                                abortedReason: 'Cancelled by user',
                            });
                            printStore?.clearJob();
                            showToast('Label print cancelled.', 'warning');
                            return;
                        }
                    }
                }
            }
            printCompleted = true;
            showToast(`Print job completed for ${safeQuantity} sticker${safeQuantity > 1 ? 's' : ''}.`, 'success');
        } catch (error: any) {
            void window.electronAPI.print.finalizeLabelJob?.({
                printJobId,
                abortedReason: error?.message || 'Unexpected print error',
            });
            printStore?.clearJob();
            showToast(`Label print failed: ${error?.message || error}`, 'error');
        }
        } finally {
            printing.current = false;
            setIsPrinting(false);
            if (printCompleted) {
                printStore?.finishSpooling();
            } else {
                printStore?.clearJob();
            }
        }
    };

    const handleCancelPrintJob = async () => {
        cancelRequestedRef.current = true;
        await useLabelPrintStore.getState().cancelActiveJob();
    };

    const requestPrint = () => {
        if (printing.current) return;
        if (!settingsLoading && !settingsError && canPrintLabels &&
            typeof quantity === 'number' && Number.isInteger(quantity) && quantity > 50 && quantity <= 200) {
            setShowLargeBatchConfirm(true);
            return;
        }
        void handlePrint();
    };

    if (!product || !variant) return null;

    return (
        <Modal isOpen={isOpen} onClose={() => { if (!printing.current && !showLargeBatchConfirm) onClose(); }} title="Print Product Sticker">
            <div className="space-y-4">

                <div className="flex items-center gap-2 p-3 bg-blue-50 dark:bg-blue-900/10 rounded-lg border border-blue-100 dark:border-blue-900/30">
                    <Settings className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-semibold text-blue-700 uppercase">Printer Calibration: {config.width}x{config.height}mm</span>
                </div>
                {variant.isPrepared && <p className="text-sm text-amber-700 dark:text-amber-300">Preparation/test labels only. Keep selling stock under its current labels until conversion is ready.</p>}
                {settingsError && <div role="alert" className="text-sm text-red-600 dark:text-red-400 space-y-2">
                    <p>{settingsError}</p>
                    <Button variant="secondary" onClick={() => void loadSettings()} disabled={settingsLoading}>Retry loading label settings</Button>
                </div>}

                {/* Preview (fixed min-height prevents the quantity input below from shifting on load) */}
                {!settingsError && (
                    <div className="flex items-center justify-center min-h-[220px] bg-gray-100 dark:bg-gray-900 p-4 rounded overflow-auto">
                        {settingsLoading ? (
                            <p role="status" className="text-sm text-gray-500">Loading saved label settings...</p>
                        ) : (
                            <div className="grid shrink-0" style={{ gridTemplateColumns: `repeat(${config.perRow}, ${config.width}mm)`, columnGap: `${config.gapX}mm`, rowGap: `${config.gapY}mm`, width: `${config.width * config.perRow + config.gapX * (config.perRow - 1)}mm` }}>
                                {/* Show just enough stickers to visualize the row and gap */}
                                {Array.from({ length: Math.min(config.perRow * 2, 4) }).map((_, i) => (
                                    <div
                                        key={i}
                                        className="bg-white outline outline-1 outline-dashed outline-gray-400 overflow-hidden relative shrink-0"
                                        style={{
                                            width: `${config.width}mm`,
                                            height: `${config.height}mm`,
                                            padding: 0,
                                            transform: 'scale(1)', // render 1:1 roughly
                                        }}
                                    >
                                        <div className="absolute top-0 right-0 bg-gray-200 text-[8px] px-1 opacity-50">#{i + 1}</div>
                                        <LabelStickerPreview blocks={layout} config={config} shopName={shopSettings.shopName} productName={product.name} code={String(variant.barcode || variant.sku || '')} mrp={variant.mrp} sellingPrice={variant.sellingPrice} />
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {labelOverflow(layout, config) && <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">This layout may clip the code or price. Open Settings → label designer and use Fit content to height, or reduce barcode/font height.</p>}
                {/* Quantity */}
                <div className="mt-4">
                    <label className="block text-sm font-medium mb-2">Number of Stickers</label>
                    <input
                        ref={quantityInputRef}
                        autoFocus
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="200"
                        step="1"
                        disabled={isPrinting}
                        value={quantity}
                        onFocus={(e) => e.currentTarget.select()}
                        onWheel={(e) => e.currentTarget.blur()}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !isPrinting && canPrintLabels && !settingsLoading && !settingsError) {
                                e.preventDefault();
                                requestPrint();
                            }
                        }}
                        onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                                setQuantity('');
                                return;
                            }
                            const parsed = Number(raw);
                            if (Number.isFinite(parsed)) {
                                setQuantity(parsed);
                            }
                        }}
                        className="w-full px-3 py-2 border rounded-lg"
                    />
                    <p className="text-[11px] text-gray-500 mt-1">Allowed range: 1 to 200 labels per batch (batches over 50 ask for confirmation).</p>
                </div>

                {/* Batch Mode & Dimensions Info */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-gray-500">
                    <p>Total Print Width: ~{Math.ceil(config.width * config.perRow + config.gapX * (config.perRow - 1) + config.marginLeft)}mm</p>
                    <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-700 p-0.5 bg-gray-100 dark:bg-gray-800/70">
                        <button
                            type="button"
                            disabled={isPrinting}
                            onClick={() => setConfig((prev) => ({ ...prev, printMode: 'single_job' }))}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${(config as any).printMode !== 'row_by_row' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-300 shadow-xs' : 'text-gray-600 dark:text-gray-400'}`}
                        >
                            Single Job (Continuous)
                        </button>
                        <button
                            type="button"
                            disabled={isPrinting}
                            onClick={() => setConfig((prev) => ({ ...prev, printMode: 'row_by_row' }))}
                            className={`px-2.5 py-1 rounded-md font-medium transition-colors ${(config as any).printMode === 'row_by_row' ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-300 shadow-xs' : 'text-gray-600 dark:text-gray-400'}`}
                        >
                            Row-by-Row
                        </button>
                    </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap gap-2 justify-between items-center">
                    <div>
                        {(isPrinting || Boolean(activeLabelJob && (activeLabelJob.rowCount ?? 1) > 5)) && (
                            <Button variant="danger" onClick={() => void handleCancelPrintJob()} disabled={cancellingPrint}>
                                <XCircle className="w-4 h-4 mr-2" />
                                {cancellingPrint ? 'Cancelling...' : 'Cancel Print Job'}
                            </Button>
                        )}
                    </div>
                    <div className="flex gap-2 justify-end">
                        <Button variant="secondary" onClick={onClose} disabled={isPrinting}>
                            Close
                        </Button>
                        <Button onClick={requestPrint} disabled={isPrinting || !canPrintLabels || settingsLoading || Boolean(settingsError)}>
                            <PrinterIcon className="w-4 h-4 mr-2" />
                            {isPrinting
                                ? 'Printing...'
                                : typeof quantity === 'number' && Number.isInteger(quantity) && quantity >= 1
                                    ? `Print ${quantity} Label${quantity === 1 ? '' : 's'}`
                                    : 'Print Labels'}
                        </Button>
                    </div>
                </div>
            </div>

            <ConfirmDialog
                isOpen={showLargeBatchConfirm}
                title={`Print ${typeof quantity === 'number' ? quantity : ''} Labels?`}
                message={`You are about to print ${typeof quantity === 'number' ? quantity : 0} labels (${typeof quantity === 'number' ? Math.ceil(quantity / config.perRow) : 0} row${typeof quantity === 'number' && Math.ceil(quantity / config.perRow) === 1 ? '' : 's'}). Continue?`}
                confirmText={`Print ${typeof quantity === 'number' ? quantity : ''} Labels`}
                confirmVariant="warning"
                onClose={() => setShowLargeBatchConfirm(false)}
                onConfirm={() => {
                    setShowLargeBatchConfirm(false);
                    void handlePrint();
                }}
            />
        </Modal>
    );
};

function PrinterIcon(props: React.SVGProps<SVGSVGElement>) {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            {...props}
        >
            <polyline points="6 9 6 2 18 2 18 9" />
            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2-2v5a2 2 0 0 1-2 2h-2" />
            <rect x="6" y="14" width="12" height="8" />
        </svg>
    );
}
