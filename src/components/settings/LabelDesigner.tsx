
import React, { useState, useEffect, useRef } from 'react';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Trash2, Type, Image as ImageIcon, Layout, AlignLeft, AlignCenter, AlignRight, Bold, Columns, RotateCcw, Download, Upload } from 'lucide-react';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useAuthStore } from '../../store/authStore';

import { DEFAULT_LABEL_LAYOUT, DEFAULT_STICKER_CONFIG, restoreLegacyLabelCode, validateLabelLayout, validateStickerConfig, labelOverflow, labelContentHeight } from '../../lib/labelTemplate';
import type { LabelBlock } from '../../lib/labelTemplate';
export type { LabelBlock } from '../../lib/labelTemplate';
import { LabelStickerPreview } from '../ui/LabelStickerPreview';
import { showToast } from '../ui/Toast';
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
        case 'barcode': return <ImageIcon className="w-4 h-4 text-blue-500" />;
        case 'text':
        case 'shop_name':
        case 'product_name': return <Type className="w-4 h-4 text-gray-500" />;
        case 'meta_row': return <Columns className="w-4 h-4 text-green-500" />;
        default: return <Layout className="w-4 h-4 text-gray-400" />;
    }
};

// --- Main Designer Component ---
export const LabelDesigner: React.FC = () => {
    const { user } = useAuthStore();
    const [blocks, setBlocks] = useState<LabelBlock[]>(DEFAULT_LABEL_LAYOUT);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [loadError, setLoadError] = useState<string>('');
    const [shopDetails, setShopDetails] = useState({
        shopName: 'Zain POS',
    });
    const [stickConfig, setStickConfig] = useState(DEFAULT_STICKER_CONFIG);
    const [showResetConfirm, setShowResetConfirm] = useState(false);

    const selectedBlock = blocks.find(b => b.id === selectedId) || null;

    const sensors = useSensors(
        useSensor(PointerSensor),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );

    const [loading, setLoading] = useState(true);
    const requestId = useRef(0);
    const savingRef = useRef(false);
    const baseline = useRef<{ expectedLayout: string | null; expectedConfig: string | null }>({ expectedLayout: null, expectedConfig: null });
    const allowed = Boolean(user && user.isActive !== false && (user.role === 'ADMIN' || user.permEditSettings));
    useEffect(() => {
        if (allowed) void loadLayout();
        return () => { requestId.current++; };
    }, [user?.id, allowed]);
    const loadLayout = async () => {
        const request = ++requestId.current;
        setLoading(true); setLoadError('');
        try {
            const results = await Promise.all(['LABEL_LAYOUT', 'SHOP_SETTINGS', 'STICKER_PRINT_CONFIG'].map(key => window.electronAPI.settings.get({ key, userId: user?.id })));
            const failed = results.find(result => !result?.success);
            if (failed) throw new Error(failed.error || 'Could not load saved label settings.');
            const [layout, shop, calibration] = results;
            const nextBlocks = restoreLegacyLabelCode(layout.data ? JSON.parse(layout.data as string) : DEFAULT_LABEL_LAYOUT);
            const nextConfig = validateStickerConfig(calibration.data ? JSON.parse(calibration.data as string) : DEFAULT_STICKER_CONFIG);
            const nextShop = shop.data ? JSON.parse(shop.data as string) : { shopName: 'Zain POS' };
            if (!nextShop || typeof nextShop !== 'object' || Array.isArray(nextShop)) throw new Error('Invalid shop settings.');
            if (request !== requestId.current) return;
            setBlocks(nextBlocks); setStickConfig(nextConfig); setShopDetails({ shopName: String(nextShop.shopName || 'Zain POS') }); setSelectedId(null);
            baseline.current = { expectedLayout: layout.data as string || null, expectedConfig: calibration.data as string || null };
        } catch (error) { if (request === requestId.current) setLoadError((error as Error).message || 'Could not load label settings.'); }
        finally { if (request === requestId.current) setLoading(false); }
    };
    const handleSave = async () => {
        if (!allowed || loading || loadError || savingRef.current) return;
        savingRef.current = true; setSaving(true);
        try {
            const nextBlocks = validateLabelLayout(blocks), nextConfig = validateStickerConfig(stickConfig);
            const result = await window.electronAPI.settings.saveLabelTemplate({ blocks: nextBlocks, config: nextConfig, ...baseline.current });
            if (!result?.success || !result.data) throw new Error(result?.error || 'Could not confirm saved label settings. Retry the same save.');
            baseline.current = { expectedLayout: result.data.layoutValue, expectedConfig: result.data.configValue };
            showToast('Label layout and printer calibration saved.', 'success');
        } catch (error) { showToast((error as Error).message || 'Failed to save label settings.', 'error'); }
        finally { savingRef.current = false; setSaving(false); }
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
                type: 'label',
                name: 'Label Template',
                blocks,
                stickConfig,
                createdAt: new Date().toISOString(),
                createdBy: user?.name || 'Unknown'
            };

            const json = JSON.stringify(template, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);

            const a = document.createElement('a');
            a.href = url;
            a.download = `label-template-${Date.now()}.json`;
            a.click();

            URL.revokeObjectURL(url);
            showToast('Template exported.', 'success');
        } catch (error) {
            showToast((error as Error).message || 'Failed to export template.', 'error');
        }
    };

    const handleImportTemplate = () => {
        if (loading || savingRef.current || loadError) return;
        const importRequest = requestId.current;
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';

        input.onchange = async (e) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;
            if (file.size > 1024 * 1024) { showToast('Template files must be smaller than 1 MB.', 'error'); return; }

            try {
                const text = await file.text();
                if (importRequest !== requestId.current || savingRef.current) return;
                const template = JSON.parse(text);

                // Validate template structure
                if (template.version !== '1.0' || template.type !== 'label') {
                    throw new Error('Invalid template file. Expected label template version 1.0.');
                }

                if (!template.blocks || !template.stickConfig) {
                    throw new Error('Invalid template file. Missing required fields.');
                }

                // Apply template
                const importedBlocks = restoreLegacyLabelCode(template.blocks);
                const importedConfig = validateStickerConfig(template.stickConfig);
                setBlocks(importedBlocks);
                setStickConfig(importedConfig);
                setSelectedId(null);

                showToast('Template imported. Review the preview, then save to apply it.', 'success');
            } catch (error) {
                showToast((error as Error).message || 'Failed to import template.', 'error');
            }
        };

        input.click();
    };

    const addBlock = (type: LabelBlock['type']) => {
        const newBlock: LabelBlock = {
            id: crypto.randomUUID(),
            type,
            content: '',
            styles: { align: 'center', fontSize: 10, bold: false, marginTop: 0, marginBottom: 0, ...(type === 'barcode' ? { height: 30 } : type === 'spacer' ? { height: 10 } : {}) },
            visible: true
        };
        setBlocks([...blocks, newBlock]);
        setSelectedId(newBlock.id);
    };

    const updateSelectedBlock = (updates: Partial<LabelBlock> | Partial<LabelBlock['styles']>) => {
        if (!selectedId) return;

        setBlocks(prev => prev.map(b => {
            if (b.id !== selectedId) return b;

            if ('align' in updates || 'fontSize' in updates || 'bold' in updates || 'marginTop' in updates || 'marginBottom' in updates || 'height' in updates) {
                return { ...b, styles: { ...b.styles, ...updates } };
            }
            return { ...b, ...updates };
        }));
    };

    const removeBlock = (id: string) => {
        setBlocks(blocks.filter(b => b.id !== id));
        if (selectedId === id) setSelectedId(null);
    };

    const mmScale = 4; // 1mm ~= 4px for calibration visual
    const paperWidthMm = 110; // fixed canvas so frame never "moves"
    const paperHeightMm = 70;
    const anchorX = 14; // fixed print anchor (reference origin) in mm
    const anchorY = 10;
    const baselineGapX = 2;
    const baselineGapY = 1;

    const refX = anchorX;
    const refY = anchorY;
    const curX = anchorX + stickConfig.marginLeft;
    const curY = anchorY + stickConfig.marginTop;

    if (!allowed) return <p className="text-sm text-gray-500">You need settings access to edit label templates.</p>;
    return (
        <div className="flex flex-col gap-6" onWheelCapture={event => { const target = event.target; if (target instanceof HTMLInputElement && target.type === 'number' && document.activeElement === target) target.blur(); }}>
            {/* Load Error Alert */}
            {loadError && (
                <div className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-700 dark:text-red-400">
                    <div className="flex items-start gap-2">
                        <span className="text-lg">⚠️</span>
                        <div>
                            <p className="font-semibold">Failed to Load Template</p>
                            <p className="text-xs mt-1">{loadError}</p>
                            <p className="text-xs mt-1 text-red-600 dark:text-red-500">Saving is disabled until the saved settings load successfully.</p><Button variant="outline" size="sm" onClick={() => { void loadLayout(); }}>Retry loading saved settings</Button>
                        </div>
                    </div>
                </div>
            )}

            {loading && <p role="status">Loading saved label settings…</p>}
            {/* Main Designer Area */}
            <fieldset disabled={loading || saving || Boolean(loadError)} className="flex h-[calc(100vh-320px)] min-h-[500px] gap-4 min-w-0">
                {/* LEFT: Tools */}
                <div className="w-80 shrink-0 flex flex-col gap-4 bg-gray-50 dark:bg-gray-800/50 p-4 rounded-lg border border-gray-200 dark:border-gray-700">
                    <div>
                        <h3 className="text-xs font-bold uppercase text-gray-500 mb-2">Add Elements</h3>
                        <div className="grid grid-cols-2 gap-2">
                            <Button variant="secondary" size="sm" onClick={() => addBlock('shop_name')} className="justify-start text-xs">Shop Name</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('product_name')} className="justify-start text-xs">Product Name</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('price')} className="justify-start text-xs">Price</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('barcode')} className="justify-start text-xs">Barcode</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('product_code')} className="justify-start text-xs">Product Code</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('meta_row')} className="justify-start text-xs">Code | Price</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('text')} className="justify-start text-xs">Custom Text</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('divider')} className="justify-start text-xs">Divider</Button>
                            <Button variant="secondary" size="sm" onClick={() => addBlock('spacer')} className="justify-start text-xs">Spacer</Button>
                        </div>
                    </div>

                    <div className="flex-1 overflow-hidden flex flex-col">
                        <h3 className="text-xs font-bold uppercase text-gray-500 mb-2">Layers</h3>
                        <div className="flex-1 overflow-y-auto pr-2">
                            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                                <SortableContext items={blocks} strategy={verticalListSortingStrategy}>
                                    {blocks.map((block) => (
                                        <SortableBlock
                                            key={block.id}
                                            block={block}
                                            onRemove={removeBlock}
                                            onEdit={(b: any) => setSelectedId(b.id)}
                                            isSelected={selectedId === block.id}
                                        />
                                    ))}
                                </SortableContext>
                            </DndContext>
                        </div>
                    </div>
                </div>

                {/* Same physical dimensions, scale and barcode renderer as the print modal. */}
                <div className="flex-1 min-w-0 relative bg-gray-100 dark:bg-gray-900 flex flex-col gap-4 justify-center items-center p-6 overflow-auto">
                    <div style={{ width: `${stickConfig.width * 2}mm`, height: `${stickConfig.height * 2}mm`, flexShrink: 0 }}>
                        <div style={{ transform: 'scale(2)', transformOrigin: 'top left' }}>
                            <LabelStickerPreview blocks={blocks} config={stickConfig} shopName={shopDetails.shopName} productName="Shirt 750" code="4649350" mrp={750} selectedId={selectedId} onSelect={setSelectedId} />
                        </div>
                    </div>
                    <p className="text-xs text-gray-500">2× preview · {stickConfig.width} × {stickConfig.height} mm · content {stickConfig.contentScale}%</p>
                    <p className="text-xs text-gray-500">Sample: Shirt 750 · code 4649350. Printing uses the selected item's actual code.</p>
                    {blocks.some(block => block.visible && block.type === 'barcode') && !blocks.some(block => block.visible && (block.type === 'product_code' || block.type === 'meta_row')) && <div role="alert" className="text-xs text-amber-700 bg-amber-50 rounded-lg p-3">The readable code is missing or hidden.<Button size="sm" variant="outline" className="mt-2" onClick={() => { const code = blocks.find(block => block.type === 'product_code') || { ...DEFAULT_LABEL_LAYOUT[3], id: crypto.randomUUID() }; const next = blocks.filter(block => block.id !== code.id); next.splice(next.findIndex(block => block.type === 'barcode') + 1, 0, { ...code, visible: true }); setBlocks(next); }}>Restore code below barcode</Button></div>}
                    {labelOverflow(blocks, stickConfig) && <div role="alert" className="text-xs text-amber-700 bg-amber-50 rounded-lg p-3">Content exceeds the label height and may be clipped. Reduce font size, barcode height or content scale.<Button size="sm" variant="outline" className="mt-2" onClick={() => setStickConfig(previous => ({ ...previous, contentScale: Math.max(10, Math.floor((previous.height - 2) * 96 / 25.4 / labelContentHeight(blocks) * 100)) }))}>Fit content to height</Button></div>}
                </div>
                {/* RIGHT: Properties */}
                <div className="w-72 shrink-0 overflow-y-auto bg-gray-50 dark:bg-gray-800/50 p-4 rounded-lg border border-gray-200 dark:border-gray-700">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="text-lg font-bold">Properties</h3>
                        <div className="flex gap-1">
                            <Button size="sm" variant="secondary" onClick={handleReset} title="Reset to Default"><RotateCcw className="w-4 h-4" /></Button>
                            <Button size="sm" onClick={handleSave} disabled={saving || loading || Boolean(loadError) || !allowed}>{saving ? 'Saving...' : 'Save Layout'}</Button>
                        </div>
                    </div>

                    {/* Template Import/Export */}
                    <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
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

                    {selectedId && selectedBlock ? (
                        <div className="space-y-4">
                            <div className="p-3 bg-blue-50 dark:bg-blue-900/10 rounded-lg border border-blue-100 dark:border-blue-900/30 mb-4">
                                <p className="text-[10px] font-black text-blue-600 uppercase mb-1">Editing Element</p>
                                <div className="font-mono text-sm font-bold capitalize">{selectedBlock.type.replace('_', ' ')}</div>
                            </div>

                            {/* Alignment */}
                            <div>
                                <label className="text-xs font-bold text-gray-500 uppercase mb-1 block">Alignment</label>
                                <div className="flex bg-white dark:bg-gray-900 rounded border border-gray-200 dark:border-gray-700 p-1">
                                    <button onClick={() => updateSelectedBlock({ align: 'left' })} className={`flex-1 p-1 rounded hover:bg-gray-100 ${selectedBlock.styles.align === 'left' ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><AlignLeft className="w-4 h-4 mx-auto" /></button>
                                    <button onClick={() => updateSelectedBlock({ align: 'center' })} className={`flex-1 p-1 rounded hover:bg-gray-100 ${selectedBlock.styles.align === 'center' ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><AlignCenter className="w-4 h-4 mx-auto" /></button>
                                    <button onClick={() => updateSelectedBlock({ align: 'right' })} className={`flex-1 p-1 rounded hover:bg-gray-100 ${selectedBlock.styles.align === 'right' ? 'bg-gray-200 dark:bg-gray-700' : ''}`}><AlignRight className="w-4 h-4 mx-auto" /></button>
                                </div>
                            </div>

                            {/* Typography */}
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Size (pt)</label>
                                    <Input type="number" value={selectedBlock.styles.fontSize} onChange={(e) => updateSelectedBlock({ fontSize: parseInt(e.target.value) })} />
                                </div>
                                <div className="flex items-end">
                                    <button
                                        onClick={() => updateSelectedBlock({ bold: !selectedBlock.styles.bold })}
                                        className={`w-full h-10 border border-gray-300 rounded flex items-center justify-center ${selectedBlock.styles.bold ? 'bg-gray-200 font-bold' : 'bg-white'}`}
                                    >
                                        <Bold className="w-4 h-4" /> Bold
                                    </button>
                                </div>
                            </div>

                            {/* Custom Text Content */}
                            {selectedBlock.type === 'product_code' && <p className="text-xs text-gray-500">Prints the actual barcode number for each item, including leading zeros. No fixed text is needed.</p>}
                            {(selectedBlock.type === 'text' || selectedBlock.type === 'shop_name' || selectedBlock.type === 'product_name') && (
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Content</label>
                                    <Input
                                        value={selectedBlock.content || ''}
                                        placeholder={selectedBlock.type === 'shop_name' ? shopDetails.shopName : ''}
                                        onChange={(e) => updateSelectedBlock({ content: e.target.value })}
                                    />
                                </div>
                            )}

                            {/* Barcode Height */}
                            {(selectedBlock.type === 'barcode' || selectedBlock.type === 'spacer') && (
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Height (px)</label>
                                    <Input type="number" min="1" max="300" placeholder="30" value={selectedBlock.styles.height ?? ''} onChange={(e) => updateSelectedBlock({ height: e.target.value === '' ? undefined : Number(e.target.value) })} />
                                </div>
                            )}

                            {/* Margins */}
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Top</label>
                                    <Input type="number" placeholder="0" value={selectedBlock.styles.marginTop ?? ''} onChange={(e) => updateSelectedBlock({ marginTop: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-gray-500 uppercase">Bottom</label>
                                    <Input type="number" placeholder="0" value={selectedBlock.styles.marginBottom ?? ''} onChange={(e) => updateSelectedBlock({ marginBottom: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
                                </div>
                            </div>

                            <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input type="checkbox" checked={selectedBlock.visible} onChange={(e) => updateSelectedBlock({ visible: e.target.checked })} />
                                    <span className="text-sm">Visible</span>
                                </label>
                            </div>
                        </div>
                    ) : (
                        <div className="text-center text-gray-400 py-20 bg-gray-50/50 dark:bg-gray-900/20 rounded-lg border-2 border-dashed border-gray-200 dark:border-gray-800">
                            <p className="text-sm">Select an element in the preview to edit its properties.</p>
                        </div>
                    )}
                </div>
            </fieldset>

            {/* Bottom Calibration Panel */}
            <fieldset disabled={loading || saving || Boolean(loadError)} className="p-6 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm animate-in fade-in slide-in-from-bottom-4 duration-500 min-w-0">
                <div className="grid grid-cols-1 xl:grid-cols-[240px_minmax(0,1fr)] gap-6 items-start">
                    <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/20 p-4">
                        <h4 className="text-sm font-black text-gray-500 uppercase mb-2 flex items-center gap-2 tracking-wide">
                            <Settings className="w-4 h-4" />
                            Printer Calibration
                        </h4>
                        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
                            Fine-tune label size, spacing, margins, and timing so the printed output aligns with your physical labels.
                        </p>
                        <div className="mt-3 inline-flex rounded-full bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-3 py-1 text-xs font-semibold text-gray-500">
                            Target: 32 x 18 mm
                        </div>
                    </div>

                    <div className="space-y-4">
                        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                            <h5 className="text-xs font-black uppercase tracking-widest text-gray-400 mb-3">Label Setup</h5>
                            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
                                <Input label="Width (mm)" type="number" placeholder="32" value={Number.isNaN(stickConfig.width) ? '' : stickConfig.width} onChange={e => setStickConfig({ ...stickConfig, width: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.width)) setStickConfig({ ...stickConfig, width: 32 }); }} />
                                <Input label="Height (mm)" type="number" placeholder="18" value={Number.isNaN(stickConfig.height) ? '' : stickConfig.height} onChange={e => setStickConfig({ ...stickConfig, height: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.height)) setStickConfig({ ...stickConfig, height: 18 }); }} />
                                <Input label="Per Row" type="number" placeholder="2" value={Number.isNaN(stickConfig.perRow) ? '' : stickConfig.perRow} onChange={e => setStickConfig({ ...stickConfig, perRow: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.perRow)) setStickConfig({ ...stickConfig, perRow: 2 }); }} />
                                <Input label="Zoom (%)" type="number" placeholder="100" value={Number.isNaN(stickConfig.contentScale) ? '' : stickConfig.contentScale} onChange={e => setStickConfig({ ...stickConfig, contentScale: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.contentScale)) setStickConfig({ ...stickConfig, contentScale: 100 }); }} />
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Batch Mode</label>
                                    <select
                                        value={(stickConfig as any).printMode === 'row_by_row' ? 'row_by_row' : 'single_job'}
                                        onChange={e => setStickConfig({ ...stickConfig, printMode: e.target.value === 'row_by_row' ? 'row_by_row' : 'single_job' })}
                                        className="w-full h-10 px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
                                    >
                                        <option value="single_job">Single Job (Continuous)</option>
                                        <option value="row_by_row">Row-by-Row (Paced)</option>
                                    </select>
                                </div>
                                <Input label="Row Delay (ms)" type="number" disabled={(stickConfig as any).printMode !== 'row_by_row'} placeholder="1200" value={Number.isNaN((stickConfig as any).rowDelayMs) ? '' : ((stickConfig as any).rowDelayMs ?? 1200)} onChange={e => setStickConfig({ ...stickConfig, rowDelayMs: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN((stickConfig as any).rowDelayMs)) setStickConfig({ ...stickConfig, rowDelayMs: 1200 }); }} />
                            </div>
                        </div>

                        <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                            <h5 className="text-xs font-black uppercase tracking-widest text-gray-400 mb-3">Spacing & Offsets</h5>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                <Input label="Gap X" type="number" placeholder="0" value={Number.isNaN(stickConfig.gapX) ? '' : stickConfig.gapX} onChange={e => setStickConfig({ ...stickConfig, gapX: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.gapX)) setStickConfig({ ...stickConfig, gapX: 0 }); }} />
                                <Input label="Preview row gap (mm)" type="number" placeholder="0" value={Number.isNaN(stickConfig.gapY) ? '' : stickConfig.gapY} onChange={e => setStickConfig({ ...stickConfig, gapY: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.gapY)) setStickConfig({ ...stickConfig, gapY: 0 }); }} />
                                <Input label="Margin L" type="number" placeholder="0" value={Number.isNaN(stickConfig.marginLeft) ? '' : stickConfig.marginLeft} onChange={e => setStickConfig({ ...stickConfig, marginLeft: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.marginLeft)) setStickConfig({ ...stickConfig, marginLeft: 0 }); }} />
                                <Input label="Margin T" type="number" placeholder="0" value={Number.isNaN(stickConfig.marginTop) ? '' : stickConfig.marginTop} onChange={e => setStickConfig({ ...stickConfig, marginTop: e.target.value === '' ? NaN : Number(e.target.value) })} onBlur={() => { if (Number.isNaN(stickConfig.marginTop)) setStickConfig({ ...stickConfig, marginTop: 0 }); }} />
                            </div>
                            <p className="text-xs text-gray-500 mt-2">
                                {(stickConfig as any).printMode === 'row_by_row'
                                    ? 'Row-by-Row sends one print job per row with Row Delay pacing. Physical vertical label gaps and feed are controlled by the printer driver.'
                                    : 'Single Job (Continuous) sends all rows together in one print job so thermal printers flow continuously without retracting between rows.'}
                            </p>
                        </div>
                    </div>
                </div>

                <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
                    <h5 className="text-xs font-black uppercase text-gray-400 mb-3 tracking-widest">Calibration Visual (Live)</h5>
                    <p className="text-xs text-gray-500 mb-4">Gray boxes = reference (0 margin, gap 2/1). Orange boxes = your current values. Only orange should move.</p>
                    <div className="overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/30 p-4">
                        <div
                            className="relative bg-white border border-dashed border-gray-300"
                            style={{
                                width: `${paperWidthMm * mmScale}px`,
                                height: `${paperHeightMm * mmScale}px`
                            }}
                        >
                            <div className="absolute left-0 top-0 text-[10px] text-gray-500 font-bold px-1 py-0.5 bg-white/90 border-b border-r border-gray-200">Fixed Paper</div>

                            {/* Fixed anchor */}
                            <div
                                className="absolute w-2 h-2 bg-blue-600 rounded-full"
                                style={{
                                    left: `${anchorX * mmScale - 4}px`,
                                    top: `${anchorY * mmScale - 4}px`
                                }}
                            />
                            <div
                                className="absolute text-[10px] font-bold text-blue-700"
                                style={{
                                    left: `${anchorX * mmScale + 6}px`,
                                    top: `${anchorY * mmScale - 10}px`
                                }}
                            >
                                Anchor
                            </div>

                            {/* Reference layer */}
                            <div
                                className="absolute border border-gray-400 bg-gray-100/40 rounded"
                                style={{
                                    left: `${refX * mmScale}px`,
                                    top: `${refY * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />
                            <div
                                className="absolute border border-gray-400 bg-gray-100/40 rounded"
                                style={{
                                    left: `${(refX + stickConfig.width + baselineGapX) * mmScale}px`,
                                    top: `${refY * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />
                            <div
                                className="absolute border border-gray-300 bg-gray-100/20 rounded"
                                style={{
                                    left: `${refX * mmScale}px`,
                                    top: `${(refY + stickConfig.height + baselineGapY) * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />
                            <div
                                className="absolute border border-gray-300 bg-gray-100/20 rounded"
                                style={{
                                    left: `${(refX + stickConfig.width + baselineGapX) * mmScale}px`,
                                    top: `${(refY + stickConfig.height + baselineGapY) * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />

                            {/* Current layer */}
                            <div
                                className="absolute border-2 border-orange-500 bg-orange-50/60 rounded"
                                style={{
                                    left: `${curX * mmScale}px`,
                                    top: `${curY * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            >
                                <span className="absolute left-1 top-1 text-[10px] font-bold text-orange-700">Current</span>
                            </div>
                            <div
                                className="absolute border-2 border-orange-500 bg-orange-50/60 rounded"
                                style={{
                                    left: `${(curX + stickConfig.width + stickConfig.gapX) * mmScale}px`,
                                    top: `${curY * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />
                            <div
                                className="absolute border-2 border-orange-300 bg-orange-50/30 rounded"
                                style={{
                                    left: `${curX * mmScale}px`,
                                    top: `${(curY + stickConfig.height + stickConfig.gapY) * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />
                            <div
                                className="absolute border-2 border-orange-300 bg-orange-50/30 rounded"
                                style={{
                                    left: `${(curX + stickConfig.width + stickConfig.gapX) * mmScale}px`,
                                    top: `${(curY + stickConfig.height + stickConfig.gapY) * mmScale}px`,
                                    width: `${stickConfig.width * mmScale}px`,
                                    height: `${stickConfig.height * mmScale}px`
                                }}
                            />

                            {/* Margin indicators */}
                            <div
                                className="absolute top-2 border-t-2 border-emerald-500"
                                style={{
                                    left: `${anchorX * mmScale}px`,
                                    width: `${Math.abs(stickConfig.marginLeft) * mmScale}px`,
                                    transform: stickConfig.marginLeft < 0 ? 'translateX(-100%)' : 'none'
                                }}
                            >
                                <span className="absolute -top-5 left-0 text-[10px] font-bold text-emerald-700">Margin L: {stickConfig.marginLeft}mm</span>
                            </div>
                            <div
                                className="absolute left-2 border-l-2 border-purple-500"
                                style={{
                                    top: `${anchorY * mmScale}px`,
                                    height: `${Math.abs(stickConfig.marginTop) * mmScale}px`,
                                    transform: stickConfig.marginTop < 0 ? 'translateY(-100%)' : 'none'
                                }}
                            >
                                <span className="absolute -left-1 -top-5 text-[10px] font-bold text-purple-700">Margin T: {stickConfig.marginTop}mm</span>
                            </div>
                            {/* Gap indicators */}
                            <div
                                className="absolute border-t-2 border-rose-500"
                                style={{
                                    left: `${(curX + stickConfig.width) * mmScale}px`,
                                    top: `${(curY + stickConfig.height / 2) * mmScale}px`,
                                    width: `${Math.max(0, stickConfig.gapX) * mmScale}px`
                                }}
                            >
                                <span className="absolute -top-5 left-0 text-[10px] font-bold text-rose-700">Gap X: {stickConfig.gapX}mm</span>
                            </div>
                            <div
                                className="absolute border-l-2 border-cyan-500"
                                style={{
                                    left: `${(curX + stickConfig.width / 2) * mmScale}px`,
                                    top: `${(curY + stickConfig.height) * mmScale}px`,
                                    height: `${Math.max(0, stickConfig.gapY) * mmScale}px`
                                }}
                            >
                                <span className="absolute -left-1 -top-5 text-[10px] font-bold text-cyan-700">Gap Y: {stickConfig.gapY}mm</span>
                            </div>

                            {/* Legend */}
                            <div className="absolute right-2 top-2 text-[10px] bg-white/90 border border-gray-200 rounded px-2 py-1 space-y-1">
                                <div className="flex items-center gap-1"><span className="inline-block w-3 h-2 bg-gray-200 border border-gray-400"></span> Reference</div>
                                <div className="flex items-center gap-1"><span className="inline-block w-3 h-2 bg-orange-100 border-2 border-orange-500"></span> Current Output</div>
                            </div>
                        </div>
                    </div>
                </div>
            </fieldset>

            <ConfirmDialog
                isOpen={showResetConfirm}
                title="Reset Label Layout"
                message="Restore the standard elements, including the code below the barcode? Saved printer dimensions and calibration will be kept. Click Save Layout afterwards to apply it."
                confirmText="Reset Layout"
                confirmVariant="warning"
                onClose={() => setShowResetConfirm(false)}
                onConfirm={() => {
                    setBlocks(DEFAULT_LABEL_LAYOUT);
                    setSelectedId(null);
                    setShowResetConfirm(false);
                }}
            />
        </div>
    );
};

function Settings(props: any) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>
    )
}
