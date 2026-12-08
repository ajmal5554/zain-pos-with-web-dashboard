
import React, { useState, useEffect } from 'react';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Trash2, Type, Image as ImageIcon, Layout, AlignLeft, AlignCenter, AlignRight, Bold, RotateCcw, CreditCard, Menu, DollarSign, Percent, Hash, Download, Upload, QrCode } from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { showToast } from '../ui/Toast';
import { DEFAULT_RECEIPT_PRINTER_CONFIG, generateReceiptHtml, type ReceiptData, type ReceiptPrinterConfig } from '../../services/print.service';
import { useAuthStore } from '../../store/authStore';

interface ReceiptDesignerProps {
    printerSettings?: any;
}

// --- Types ---

export interface ReceiptBlock {
    id: string;
    type: 'logo' | 'text' | 'header' | 'bill_info' | 'divider' | 'items_table' | 'totals' | 'footer' | 'spacer' | 'qr_code' |
    'header_row_1' | 'shop_title' | 'section_shop_title' | 'shop_details' | 'user_line' | 'grand_total' | 'item_count' | 'amount_words' | 'tax_breakdown' | 'totals';
    content?: string;
    styles: {
        align?: 'left' | 'center' | 'right';
        fontSize?: number;
        bold?: boolean;
        marginTop?: number;
        marginBottom?: number;
        showVariantInfo?: boolean;
        tableHeaderBold?: boolean;
        tableRowBold?: boolean;
        showRate?: boolean;
        showRateSubline?: boolean;
        showMRP?: boolean;
        fontFamily?: string;
        qrSize?: number;
        qrUrl?: string;
    };
    visible: boolean;
}

const DEFAULT_LAYOUT: ReceiptBlock[] = [
    { id: '1', type: 'header', content: 'TAX INVOICE', visible: true, styles: { align: 'center', fontSize: 14, bold: true, marginBottom: 5 } },
    { id: '2', type: 'section_shop_title', content: '{{shopName}}', visible: true, styles: { align: 'center', fontSize: 16, bold: true } },
    { id: '3', type: 'text', content: '{{address}}\nPh: {{phone}}\nGSTIN: {{gstin}}', visible: true, styles: { align: 'center', fontSize: 11 } },
    { id: '4', type: 'divider', visible: true, styles: { marginTop: 5, marginBottom: 5 } },
    { id: '5', type: 'bill_info', visible: true, styles: { fontSize: 11, bold: true } },
    { id: '6', type: 'divider', visible: true, styles: { marginTop: 5, marginBottom: 5 } },
    { id: '7', type: 'items_table', visible: true, styles: { fontSize: 11, showVariantInfo: false, tableHeaderBold: true, tableRowBold: false } },
    { id: '8', type: 'divider', visible: true, styles: { marginTop: 5, marginBottom: 5 } },
    { id: '9', type: 'totals', visible: true, styles: { align: 'right', fontSize: 11 } },
    { id: '10', type: 'divider', visible: true, styles: { marginTop: 5, marginBottom: 5 } },
    { id: '11', type: 'footer', content: 'Thank You! Visit Again', visible: true, styles: { align: 'center', fontSize: 11, marginBottom: 10 } },
    { id: '13', type: 'qr_code', content: 'Enjoyed shopping with us?\nScan to leave a Google Review', visible: true, styles: { align: 'center', fontSize: 10, qrSize: 104, marginTop: 6, marginBottom: 8 } },
    { id: '12', type: 'text', content: 'Authorised Signatory', visible: true, styles: { align: 'right', fontSize: 11, marginTop: 20 } }
];

// --- Sortable Item Component ---
const SortableBlock = ({ block, onRemove, onEdit, isSelected }: any) => {
    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: block.id });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    return (
        <div ref={setNodeRef} style={style} className={`bg-white dark:bg-gray-800 border p-3 rounded mb-2 flex items-center gap-3 ${isSelected ? 'border-primary-500 ring-1 ring-primary-500' : 'border-gray-200 dark:border-gray-700'}`}>
            <div {...attributes} {...listeners} className="cursor-grab text-gray-400 hover:text-gray-600">
                <GripVertical className="w-5 h-5" />
            </div>

            <div className="flex-1 cursor-pointer" onClick={() => onEdit(block)}>
                <div className="flex items-center gap-2 mb-1">
                    {getBlockIcon(block.type)}
                    <span className="font-bold text-sm capitalize">{block.type.replace('_', ' ')}</span>
                    {!block.visible && <span className="text-xs bg-gray-100 text-gray-500 px-1 rounded">Hidden</span>}
                </div>
            </div>

            <button onClick={() => onRemove(block.id)} className="text-gray-400 hover:text-red-500">
                <Trash2 className="w-4 h-4" />
            </button>
        </div>
    );
};

const getBlockIcon = (type: string) => {
    switch (type) {
        case 'logo': return <ImageIcon className="w-4 h-4 text-blue-500" />;
        case 'text': return <Type className="w-4 h-4 text-gray-500" />;
        case 'header_row_1': return <CreditCard className="w-4 h-4 text-purple-500" />;
        case 'shop_title':
        case 'shop_details': return <Type className="w-4 h-4 text-blue-600" />;
        case 'items_table': return <Menu className="w-4 h-4 text-orange-500" />;
        case 'grand_total': return <DollarSign className="w-4 h-4 text-green-600" />;
        case 'tax_breakdown': return <Percent className="w-4 h-4 text-red-500" />;
        case 'item_count': return <Hash className="w-4 h-4 text-gray-600" />;
        case 'amount_words': return <Type className="w-4 h-4 text-indigo-500" />;
        case 'divider': return <div className="w-4 border-b border-dashed border-gray-400" />;
        case 'qr_code': return <QrCode className="w-4 h-4 text-emerald-600" />;
        default: return <Layout className="w-4 h-4 text-gray-400" />;
    }
};

// --- Main Designer Component ---
export const ReceiptDesigner: React.FC<ReceiptDesignerProps> = ({ printerSettings }) => {
    const { user } = useAuthStore();
    const [blocks, setBlocks] = useState<ReceiptBlock[]>(DEFAULT_LAYOUT);
    const [selectedBlock, setSelectedBlock] = useState<ReceiptBlock | null>(null);
    const [saving, setSaving] = useState(false);
    const [previewHtml, setPreviewHtml] = useState('');
    const [printerConfig, setPrinterConfig] = useState<ReceiptPrinterConfig>(DEFAULT_RECEIPT_PRINTER_CONFIG);
    const [showResetConfirm, setShowResetConfirm] = useState(false);
    const [shopDetails, setShopDetails] = useState({
        shopName: 'YOUR SHOP NAME',
        address: '123 Business Street, City',
        phone: '0000000000',
        gstin: 'GSTINPlaceholder'
    });

    const sensors = useSensors(
        useSensor(PointerSensor),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );

    useEffect(() => {
        loadLayout();
        loadShopDetails();
        loadPrinterConfig();
    }, []);

    useEffect(() => {
        if (printerSettings) {
            setPrinterConfig({ ...DEFAULT_RECEIPT_PRINTER_CONFIG, ...printerSettings });
        }
    }, [printerSettings]);

    useEffect(() => {
        const previewData: ReceiptData = {
            billNo: 1172,
            date: new Date(),
            shopName: shopDetails.shopName || 'YOUR SHOP NAME',
            shopAddress: shopDetails.address || '',
            shopPhone: shopDetails.phone || '',
            shopEmail: (shopDetails as any).email || 'shop@example.com',
            gstin: shopDetails.gstin || '',
            customerName: 'Walk-in',
            items: [
                { name: 'S K C Cotton Shirt', categoryName: 'Shirts', variantInfo: 'Size L', quantity: 2, mrp: 750, rate: 700, discount: 0, taxRate: 5, total: 1400 },
                { name: 'Denim Jeans Pant', categoryName: 'Jeans', variantInfo: 'Size 32', quantity: 1, mrp: 1100, rate: 1000, discount: 0, taxRate: 5, total: 1000 },
            ],
            subtotal: 2400,
            discount: 0,
            cgst: 57.14,
            sgst: 57.14,
            grandTotal: 2400,
            paymentMethod: 'CASH',
            paidAmount: 2400,
            changeAmount: 0,
            payments: [{ paymentMode: 'CASH', amount: 2400 }],
            userName: 'Admin',
            logo: (shopDetails as any).logo || '',
            reviewUrl: (shopDetails as any).reviewUrl || '',
        };

        setPreviewHtml(generateReceiptHtml(previewData, blocks, printerConfig, { interactive: true, selectedBlockId: selectedBlock?.id || undefined }));
    }, [blocks, shopDetails, printerConfig, selectedBlock]);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const payload: any = event.data;
            if (!payload || payload.type !== 'receipt-preview-select' || !payload.blockId) return;
            const match = blocks.find((b) => b.id === payload.blockId);
            if (match) setSelectedBlock(match);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [blocks]);

    const loadShopDetails = async () => {
        try {
            const result = await window.electronAPI.settings.get({ key: 'SHOP_SETTINGS' });
            if (result?.success && result.data) {
                const data = JSON.parse(result.data as string);
                setShopDetails(data);
            }
        } catch (error) {
            console.error("Failed to load shop settings", error);
        }
    };

    const loadLayout = async () => {
        try {
            const result = await window.electronAPI.settings.get({ key: 'RECEIPT_LAYOUT' });
            if (result?.success && result.data) {
                setBlocks(JSON.parse(result.data as string));
            }
        } catch (error) {
            console.error("Failed to load layout", error);
        }
    };

    const loadPrinterConfig = async () => {
        try {
            const result = await window.electronAPI.settings.get({ key: 'PRINTER_CONFIG' });
            if (result?.success && result.data) {
                setPrinterConfig({ ...DEFAULT_RECEIPT_PRINTER_CONFIG, ...JSON.parse(result.data as string) });
            }
        } catch (error) {
            console.error("Failed to load printer config", error);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const userId = user?.id || 'default-user';
            const result = await window.electronAPI.settings.set({
                key: 'RECEIPT_LAYOUT',
                value: JSON.stringify(blocks),
                userId
            });
            if (!result?.success) {
                throw new Error(result?.error || 'Failed to save layout');
            }
            await window.electronAPI.settings.set({
                key: 'PRINTER_CONFIG',
                value: JSON.stringify(printerConfig),
                userId
            });
            showToast('Receipt layout & settings saved successfully!', 'success');
        } catch (error) {
            console.error('Failed to save layout:', error);
            showToast('Failed to save layout', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleDragEnd = (event: any) => {
        const { active, over } = event;

        // Validate both active and over exist and are different
        if (!active?.id || !over?.id || active.id === over.id) {
            return; // Invalid drag operation, do nothing
        }

        setBlocks((items) => {
            const oldIndex = items.findIndex((i) => i.id === active.id);
            const newIndex = items.findIndex((i) => i.id === over.id);

            // Validate indices are valid
            if (oldIndex === -1 || newIndex === -1) {
                console.warn('Invalid drag operation - item not found', { oldIndex, newIndex });
                return items; // Return unchanged
            }

            return arrayMove(items, oldIndex, newIndex);
        });
    };

    const handleReset = () => {
        setShowResetConfirm(true);
    };

    const handleExportTemplate = () => {
        try {
            const template = {
                version: '1.0',
                type: 'receipt',
                name: 'Receipt Template',
                blocks,
                printerConfig,
                createdAt: new Date().toISOString(),
                createdBy: user?.name || 'Unknown'
            };

            const json = JSON.stringify(template, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `receipt-template-${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            alert('Template exported successfully!');
        } catch (error) {
            alert(`Failed to export template: ${(error as Error).message}`);
        }
    };

    const handleImportTemplate = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';

        input.onchange = async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;

            try {
                const text = await file.text();
                const template = JSON.parse(text);

                if (template.version !== '1.0' || template.type !== 'receipt') {
                    throw new Error('Invalid template file. Expected receipt template version 1.0.');
                }

                if (!template.blocks) {
                    throw new Error('Invalid template file. Missing blocks.');
                }

                setBlocks(template.blocks);
                if (template.printerConfig) {
                    setPrinterConfig({ ...DEFAULT_RECEIPT_PRINTER_CONFIG, ...template.printerConfig });
                }
                setSelectedBlock(null);
                showToast('Template imported successfully!', 'success');
            } catch (error) {
                showToast(`Failed to import template: ${(error as Error).message}`, 'error');
            }
        };

        input.click();
    };

    const addBlock = (type: ReceiptBlock['type']) => {
        const newBlock: ReceiptBlock = {
            id: Date.now().toString(),
            type,
            content: type === 'text'
                ? 'New Text'
                : type === 'qr_code'
                    ? 'Enjoyed shopping with us?\nScan to leave a Google Review'
                    : '',
            styles: type === 'qr_code'
                ? { align: 'center', fontSize: 10, bold: false, qrSize: 104, marginTop: 6, marginBottom: 8 }
                : { align: 'center', fontSize: 10, bold: false },
            visible: true
        };
        setBlocks([...blocks, newBlock]);
        setSelectedBlock(newBlock);
    };

    const updateSelectedBlock = (updates: Partial<ReceiptBlock> | Partial<ReceiptBlock['styles']>) => {
        if (!selectedBlock) return;
        let updatedBlock;
        if (
            'align' in updates ||
            'fontSize' in updates ||
            'bold' in updates ||
            'marginTop' in updates ||
            'marginBottom' in updates ||
            'showVariantInfo' in updates ||
            'tableHeaderBold' in updates ||
            'tableRowBold' in updates ||
            'showRate' in updates ||
            'showRateSubline' in updates ||
            'showMRP' in updates ||
            'fontFamily' in updates ||
            'qrSize' in updates ||
            'qrUrl' in updates
        ) {
            updatedBlock = { ...selectedBlock, styles: { ...selectedBlock.styles, ...updates } };
        } else {
            updatedBlock = { ...selectedBlock, ...updates };
        }
        setSelectedBlock(updatedBlock);
        setBlocks(blocks.map(b => b.id === selectedBlock.id ? updatedBlock : b));
    };

    const removeBlock = (id: string) => {
        setBlocks(blocks.filter(b => b.id !== id));
        if (selectedBlock?.id === id) setSelectedBlock(null);
    };

    // --- Unified Render Function to Prevent Doubling ---
    const renderBlockContent = (block: ReceiptBlock) => {
        switch (block.type) {
            case 'logo':
                const logoWidth = block.styles.fontSize || 60;
                return (
                    <div
                        className="bg-gray-200 flex items-center justify-center text-xs text-gray-500 font-mono border border-dashed border-gray-400 mb-2"
                        style={{ width: `${logoWidth}%`, margin: '0 auto', height: '64px' }}
                    >
                        [LOGO {logoWidth}%]
                    </div>
                );

            case 'header_row_1':
                return (
                    <div className="flex justify-between font-bold text-[10px] mb-1">
                        <span>Date: {new Date().toLocaleDateString('en-GB')} {new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                        <span>Bill No: 1172</span>
                    </div>
                );

            case 'shop_title':
            case 'section_shop_title': // Handle the new type from default layout
            case 'shop_details':
            case 'text':
            case 'header': // Added header support
                return (
                    <div className="whitespace-pre-line">
                        {block.content
                            ?.replace(/{{shopName}}/g, shopDetails.shopName || 'Shop Name')
                            .replace(/{{address}}/g, shopDetails.address || 'Address')
                            .replace(/{{phone}}/g, shopDetails.phone || 'Phone')
                            .replace(/{{email}}/g, (shopDetails as any).email || 'shop@example.com')
                            .replace(/{{gstin}}/g, shopDetails.gstin || 'GSTIN')}
                    </div>
                );

            case 'bill_info':
                return (
                    <div className="font-bold text-[10px]">
                        <div className="flex justify-between">
                            <div>Bill No: 1172</div>
                            <div>Date: {new Date().toLocaleDateString('en-GB')}</div>
                        </div>
                        <div className="flex justify-between mt-0.5">
                            <div>Customer: Walk-in Customer</div>
                        </div>
                    </div>
                );

            case 'totals':
                return (
                    <div className="text-[10px]" style={{ textAlign: 'right' }}>
                        <table className="w-full text-right" style={{ fontSize: 'inherit' }}>
                            <tbody>
                                <tr><td>Total Items:</td><td>2</td></tr>
                                <tr className="font-bold"><td>Gross Subtotal (incl. GST):</td><td>135.00</td></tr>
                                <tr><td>Discount:</td><td>0.00</td></tr>
                                <tr><td>Taxable Amount (Excl. GST):</td><td>128.57</td></tr>
                                <tr><td>CGST @2.5%:</td><td>3.21</td></tr>
                                <tr><td>SGST @2.5%:</td><td>3.21</td></tr>
                                <tr className="font-bold border-t border-dashed border-black">
                                    <td className="py-1">NET AMOUNT:</td>
                                    <td className="py-1">₹135.00</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                );

            case 'user_line':
                return <div className="text-[10px]">User : Administrator</div>;

            case 'divider':
                return <div className="border-t border-dashed border-black"></div>;

            case 'items_table':
                return (
                    <table className="w-full text-left text-[9px] border-collapse">
                        <thead className="border-b border-dashed border-black">
                            <tr>
                                <th className="text-center w-[5%] py-1">#</th>
                                <th className="text-left w-auto py-1">Item</th>
                                <th className="text-right w-[15%] py-1">MRP</th>
                                <th className="text-right w-[15%] py-1">Rate</th>
                                <th className="text-center w-[10%] py-1">Qty</th>
                                <th className="text-right w-[10%] py-1">Dis</th>
                                <th className="text-right w-[20%] py-1">Amt</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td className="text-center py-1">1</td>
                                <td className="font-bold py-1">
                                    <div>S K C Cotton Shirt</div>
                                    <div className="text-[8px] text-gray-500 font-normal">2 @ ₹700.00</div>
                                </td>
                                <td className="text-right py-1">750.00</td>
                                <td className="text-right py-1">700.00</td>
                                <td className="text-center py-1">2</td>
                                <td className="text-right py-1">0.00</td>
                                <td className="text-right font-bold py-1">1400.00</td>
                            </tr>
                        </tbody>
                    </table>
                );

            case 'grand_total':
                return (
                    <div className="flex justify-between items-center py-1 border-t border-b border-dashed border-black">
                        <div className="font-bold text-sm">Grand Total</div>
                        <div className="font-bold text-lg">135.00</div>
                    </div>
                );

            case 'item_count':
                return <div className="text-center text-[10px]">Items : 1</div>;

            case 'amount_words':
                return <div className="font-medium text-[9px] italic">Rupees One Hundred Thirty Five only</div>;

            case 'tax_breakdown':
                return (
                    <div className="text-[8px]">
                        <table className="w-full text-right border-collapse">
                            <thead>
                                <tr className="border-t border-black">
                                    <th className="text-left">Tax Slab</th>
                                    <th>Basic</th>
                                    <th>CGST</th>
                                    <th>SGST</th>
                                    <th>Total</th>
                                </tr>
                            </thead>
                            <tbody className="border-t border-black border-dashed">
                                <tr>
                                    <td className="text-left">GST @ 5.00%</td>
                                    <td>128.57</td>
                                    <td>3.21</td>
                                    <td>3.21</td>
                                    <td>135.00</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                );

            case 'footer':
                return <div className="whitespace-pre-line text-[10px]">{block.content || 'Footer Text'}</div>;

            case 'spacer':
                return <div style={{ height: block.styles.marginTop || 20 }}></div>;

            default:
                return null;
        }
    };

    return (
        <div className="flex h-[600px] gap-3 overflow-x-auto">
            {/* LEFT: Tools & Layers */}
            <div className="w-56 flex-shrink-0 flex flex-col gap-4 bg-gray-50 dark:bg-gray-800/50 p-3 rounded-lg border border-gray-200 dark:border-gray-700">
                <div>
                    <h3 className="text-xs font-bold uppercase text-gray-500 mb-2">Add Elements</h3>
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="secondary" size="sm" onClick={() => addBlock('header')} className="justify-start"><Type className="w-4 h-4 mr-2" /> Header</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('section_shop_title')} className="justify-start"><Type className="w-4 h-4 mr-2" /> Shop Title</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('bill_info')} className="justify-start"><CreditCard className="w-4 h-4 mr-2" /> Bill Info</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('items_table')} className="justify-start"><Menu className="w-4 h-4 mr-2" /> Items Table</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('totals')} className="justify-start"><DollarSign className="w-4 h-4 mr-2" /> Totals</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('text')} className="justify-start"><Type className="w-4 h-4 mr-2" /> Text</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('divider')} className="justify-start"><div className="w-4 border-b border-dashed border-gray-500 mr-2"></div> Divider</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('logo')} className="justify-start"><ImageIcon className="w-4 h-4 mr-2" /> Logo</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('qr_code')} className="justify-start"><QrCode className="w-4 h-4 mr-2" /> Review QR</Button>
                        <Button variant="secondary" size="sm" onClick={() => addBlock('spacer')} className="justify-start"><div className="w-4 h-4 mr-2 border border-dashed border-gray-400"></div> Spacer</Button>
                    </div>
                </div>

                <div className="flex-1 overflow-hidden flex flex-col">
                    <h3 className="text-xs font-bold uppercase text-gray-500 mb-2">Layers (Drag to Reorder)</h3>
                    <div className="flex-1 overflow-y-auto pr-2">
                        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                            <SortableContext items={blocks} strategy={verticalListSortingStrategy}>
                                {blocks.map((block) => (
                                    <SortableBlock key={block.id} block={block} onRemove={removeBlock} onEdit={setSelectedBlock} isSelected={selectedBlock?.id === block.id} />
                                ))}
                            </SortableContext>
                        </DndContext>
                    </div>
                </div>
            </div>

            {/* MIDDLE: Preview Canvas */}
            <div className="flex-1 bg-gray-100 dark:bg-gray-900 flex justify-center p-8 overflow-y-auto">
                <div className="bg-white text-black shadow-lg w-[320px] min-h-[400px] overflow-hidden border border-gray-200">
                    <iframe
                        title="Receipt Preview"
                        srcDoc={previewHtml}
                        className="w-full h-[760px] border-0 bg-white"
                        sandbox="allow-scripts allow-same-origin"
                    />
                </div>
            </div>

            {/* RIGHT: Properties Panel */}
            <div className="w-56 flex-shrink-0 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700 flex flex-col h-full overflow-hidden">
                <div className="flex justify-between items-center p-3 pb-0">
                    <h3 className="text-lg font-bold">Properties</h3>
                    <div className="flex gap-1">
                        <Button size="sm" variant="secondary" onClick={handleReset} title="Reset to Default"><RotateCcw className="w-4 h-4" /></Button>
                        <Button size="sm" onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save'}</Button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3 pt-4">
                    <div className="border-t border-gray-200 dark:border-gray-700 pt-4 mb-4">
                        <h4 className="text-xs font-bold text-gray-500 uppercase mb-2">Template Backup</h4>
                        <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={handleExportTemplate} title="Export template as JSON">
                            <Download className="w-4 h-4" />
                            Export
                        </Button>
                        <Button size="sm" variant="outline" onClick={handleImportTemplate} title="Import template from JSON">
                            <Upload className="w-4 h-4" />
                            Import
                        </Button>
                        </div>
                    </div>

                    {selectedBlock ? (
                        <div className="space-y-4">
                        <div>
                            <label className="text-xs font-bold text-gray-500 uppercase">Type: {selectedBlock.type}</label>
                        </div>

                        {(selectedBlock.type === 'text' || selectedBlock.type === 'header' || selectedBlock.type === 'footer' || selectedBlock.type === 'shop_title' || selectedBlock.type === 'section_shop_title' || selectedBlock.type === 'shop_details') && (
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase">Content</label>
                                <textarea className="input w-full h-20 text-sm" value={selectedBlock.content} onChange={(e) => updateSelectedBlock({ content: e.target.value })} />
                                <p className="text-[10px] text-gray-400 mt-1">Shortcodes: {"{{shopName}}"}, {"{{address}}"}, {"{{phone}}"}, {"{{email}}"}, {"{{gstin}}"}</p>
                            </div>
                        )}

                        {selectedBlock.type === 'qr_code' && (
                            <div className="space-y-3 p-3 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Caption Text</label>
                                    <textarea
                                        className="input w-full h-16 text-sm mt-1"
                                        value={selectedBlock.content || ''}
                                        onChange={(e) => updateSelectedBlock({ content: e.target.value })}
                                        placeholder="Scan to leave a Google Review"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">QR Size (px)</label>
                                    <Input
                                        type="number"
                                        min={64}
                                        max={200}
                                        placeholder="104"
                                        value={selectedBlock.styles.qrSize ?? ''}
                                        onChange={(e) => updateSelectedBlock({ qrSize: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })}
                                    />
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Custom URL (Optional)</label>
                                    <Input
                                        type="url"
                                        value={selectedBlock.styles.qrUrl || ''}
                                        onChange={(e) => updateSelectedBlock({ qrUrl: e.target.value })}
                                        placeholder="Uses Shop Info Google Review Link"
                                    />
                                    <p className="text-[10px] text-gray-400 mt-1">Leave blank to automatically use the Google Review Link from Settings → Shop Info.</p>
                                </div>
                            </div>
                        )}

                        {selectedBlock.type === 'items_table' && (
                            <div className="space-y-3 p-3 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
                                <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">Items Table Options</label>

                                <div className="space-y-2 pt-1 border-t border-gray-100 dark:border-gray-800">
                                    <span className="text-[11px] font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wide">Rate & Price Display</span>

                                    <label className="flex items-start gap-2 cursor-pointer select-none text-sm">
                                        <input
                                            type="checkbox"
                                            className="mt-0.5 rounded text-blue-600"
                                            checked={(selectedBlock.styles.showRate !== undefined ? selectedBlock.styles.showRate : printerConfig.showRate) === true}
                                            onChange={(e) => {
                                                updateSelectedBlock({ showRate: e.target.checked });
                                                setPrinterConfig(prev => ({ ...prev, showRate: e.target.checked }));
                                            }}
                                        />
                                        <div>
                                            <span className="font-medium text-gray-800 dark:text-gray-200">Rate Column</span>
                                            <p className="text-[10px] text-gray-500 dark:text-gray-400">Order: Item | Rate | Qty | Amt</p>
                                        </div>
                                    </label>

                                    <label className="flex items-start gap-2 cursor-pointer select-none text-sm">
                                        <input
                                            type="checkbox"
                                            className="mt-0.5 rounded text-blue-600"
                                            checked={(selectedBlock.styles.showRateSubline !== undefined ? selectedBlock.styles.showRateSubline : (printerConfig.showRateSubline ?? false)) === true}
                                            onChange={(e) => {
                                                updateSelectedBlock({ showRateSubline: e.target.checked });
                                                setPrinterConfig(prev => ({ ...prev, showRateSubline: e.target.checked }));
                                            }}
                                        />
                                        <div>
                                            <span className="font-medium text-gray-800 dark:text-gray-200">Rate Subline (when Qty &gt; 1)</span>
                                            <p className="text-[10px] text-gray-500 dark:text-gray-400">Prints &quot;2 @ ₹700.00&quot; under item name</p>
                                        </div>
                                    </label>

                                    <label className="flex items-center gap-2 cursor-pointer select-none text-sm pt-1">
                                        <input
                                            type="checkbox"
                                            className="rounded text-blue-600"
                                            checked={(selectedBlock.styles.showMRP !== undefined ? selectedBlock.styles.showMRP : printerConfig.showMRP) === true}
                                            onChange={(e) => {
                                                updateSelectedBlock({ showMRP: e.target.checked });
                                                setPrinterConfig(prev => ({ ...prev, showMRP: e.target.checked }));
                                            }}
                                        />
                                        <span>Show MRP Column</span>
                                    </label>
                                </div>

                                <div className="space-y-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                                    <span className="text-[11px] font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wide">Styling & Labels</span>

                                    <label className="flex items-center gap-2 cursor-pointer select-none text-sm">
                                        <input
                                            type="checkbox"
                                            className="rounded text-blue-600"
                                            checked={selectedBlock.styles.showVariantInfo === true}
                                            onChange={(e) => updateSelectedBlock({ showVariantInfo: e.target.checked })}
                                        />
                                        <span>Show Item Size / Variant</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer select-none text-sm">
                                        <input
                                            type="checkbox"
                                            className="rounded text-blue-600"
                                            checked={selectedBlock.styles.tableHeaderBold !== false}
                                            onChange={(e) => updateSelectedBlock({ tableHeaderBold: e.target.checked })}
                                        />
                                        <span>Header Bold</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer select-none text-sm">
                                        <input
                                            type="checkbox"
                                            className="rounded text-blue-600"
                                            checked={selectedBlock.styles.tableRowBold === true}
                                            onChange={(e) => updateSelectedBlock({ tableRowBold: e.target.checked })}
                                        />
                                        <span>Item Rows Bold</span>
                                    </label>
                                </div>
                            </div>
                        )}

                        {selectedBlock.type !== 'logo' && (
                            <div className="flex flex-col gap-2">
                                <label className="text-xs font-bold text-gray-500 uppercase">Align & Style</label>
                                <div className="flex bg-white dark:bg-gray-900 rounded border border-gray-200 dark:border-gray-700 p-1">
                                    <button onClick={() => updateSelectedBlock({ align: 'left' })} className={`flex-1 p-1 rounded ${selectedBlock.styles.align === 'left' ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><AlignLeft className="w-4 h-4 mx-auto" /></button>
                                    <button onClick={() => updateSelectedBlock({ align: 'center' })} className={`flex-1 p-1 rounded ${selectedBlock.styles.align === 'center' ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><AlignCenter className="w-4 h-4 mx-auto" /></button>
                                    <button onClick={() => updateSelectedBlock({ align: 'right' })} className={`flex-1 p-1 rounded ${selectedBlock.styles.align === 'right' ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><AlignRight className="w-4 h-4 mx-auto" /></button>
                                    <button onClick={() => updateSelectedBlock({ bold: !selectedBlock.styles.bold })} className={`flex-1 p-1 rounded border-l ${selectedBlock.styles.bold ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><Bold className="w-4 h-4 mx-auto" /></button>
                                </div>
                            </div>
                        )}

                        {selectedBlock.type !== 'logo' && (
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase">Font Family</label>
                                <select
                                    className="input w-full text-sm"
                                    value={selectedBlock.styles.fontFamily || 'Arial, sans-serif'}
                                    onChange={(e) => updateSelectedBlock({ fontFamily: e.target.value })}
                                >
                                    <option value="Arial, sans-serif">Arial</option>
                                    <option value="'Times New Roman', serif">Times New Roman</option>
                                    <option value="'Courier New', monospace">Courier New</option>
                                    <option value="Georgia, serif">Georgia</option>
                                    <option value="Verdana, sans-serif">Verdana</option>
                                    <option value="Tahoma, sans-serif">Tahoma</option>
                                </select>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase">
                                    {selectedBlock.type === 'logo' ? 'Width %' : 'Size'}
                                </label>
                                <Input
                                    type="number"
                                    min={selectedBlock.type === 'logo' ? 10 : 6}
                                    max={selectedBlock.type === 'logo' ? 100 : 72}
                                    placeholder={selectedBlock.type === 'logo' ? '60' : '12'}
                                    value={selectedBlock.styles.fontSize ?? ''}
                                    onChange={(e) => updateSelectedBlock({ fontSize: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })}
                                />
                            </div>
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase">Visible</label>
                                <div className="h-10 flex items-center"><input type="checkbox" checked={selectedBlock.visible} onChange={(e) => updateSelectedBlock({ visible: e.target.checked })} /></div>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase">Margin T</label>
                                <Input type="number" placeholder="0" value={selectedBlock.styles.marginTop ?? ''} onChange={(e) => updateSelectedBlock({ marginTop: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
                            </div>
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase">Margin B</label>
                                <Input type="number" placeholder="0" value={selectedBlock.styles.marginBottom ?? ''} onChange={(e) => updateSelectedBlock({ marginBottom: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
                            </div>
                        </div>
                        </div>
                    ) : (
                        <div className="text-center text-gray-400 mt-10 italic text-sm">Select a block to edit</div>
                    )}
                </div>
            </div>

            <ConfirmDialog
                isOpen={showResetConfirm}
                title="Reset Receipt Layout"
                message="Are you sure you want to reset to the default layout? Any unsaved modifications will be lost."
                confirmText="Reset Layout"
                confirmVariant="warning"
                onClose={() => setShowResetConfirm(false)}
                onConfirm={() => {
                    setBlocks(DEFAULT_LAYOUT);
                    setSelectedBlock(null);
                    setShowResetConfirm(false);
                }}
            />
        </div>
    );
};
