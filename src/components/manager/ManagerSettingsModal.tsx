import React, { useEffect, useState } from 'react';
import { SlidersHorizontal, ShieldCheck } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import type { ManagerConfig } from '../../types/manager';

interface ManagerSettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    config: ManagerConfig & { hasGeminiKey?: boolean; maskedGeminiKey?: string };
    canEdit: boolean;
    onSave: (next: Partial<ManagerConfig>) => Promise<void>;
}

export const ManagerSettingsModal: React.FC<ManagerSettingsModalProps> = ({
    isOpen,
    onClose,
    config,
    canEdit,
    onSave,
}) => {
    const [minGrossMarginPercent, setMinGrossMarginPercent] = useState(config.minGrossMarginPercent);
    const [deadStockDays, setDeadStockDays] = useState(config.deadStockDays);
    const [slowStockDays, setSlowStockDays] = useState(config.slowStockDays);
    const [leadTimeDays, setLeadTimeDays] = useState(config.leadTimeDays);
    const [bufferDays, setBufferDays] = useState(config.bufferDays);
    const [highBillDiscountPercent, setHighBillDiscountPercent] = useState(config.highBillDiscountPercent);
    const [includeTaxInFloorCheck, setIncludeTaxInFloorCheck] = useState(config.includeTaxInFloorCheck);
    const [geminiApiKey, setGeminiApiKey] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setMinGrossMarginPercent(config.minGrossMarginPercent);
            setDeadStockDays(config.deadStockDays);
            setSlowStockDays(config.slowStockDays);
            setLeadTimeDays(config.leadTimeDays);
            setBufferDays(config.bufferDays);
            setHighBillDiscountPercent(config.highBillDiscountPercent);
            setIncludeTaxInFloorCheck(config.includeTaxInFloorCheck);
            setGeminiApiKey('');
        }
    }, [isOpen, config]);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            await onSave({
                minGrossMarginPercent: Number.isFinite(minGrossMarginPercent) ? minGrossMarginPercent : 0,
                deadStockDays: Number.isFinite(deadStockDays) ? deadStockDays : config.deadStockDays,
                slowStockDays: Number.isFinite(slowStockDays) ? slowStockDays : config.slowStockDays,
                leadTimeDays: Number.isFinite(leadTimeDays) ? leadTimeDays : 0,
                bufferDays: Number.isFinite(bufferDays) ? bufferDays : 1,
                highBillDiscountPercent: Number.isFinite(highBillDiscountPercent) ? highBillDiscountPercent : config.highBillDiscountPercent,
                includeTaxInFloorCheck,
                ...(geminiApiKey.trim() ? { geminiApiKey: geminiApiKey.trim() } : {}),
            });
            onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="AI Store Manager Guardrails & Settings" size="md">
            <form onSubmit={handleSave} className="space-y-4">
                <div className="p-3.5 rounded-xl bg-primary-50 dark:bg-primary-950/30 border border-primary-100 dark:border-primary-900/40 text-xs text-primary-900 dark:text-primary-200 flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-primary-600" />
                    <p>
                        These rules control how conservative your AI Manager is when suggesting reorder quantities, flagging dead stock, and protecting your profit margin during discounts.
                    </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <label className="label text-xs">Minimum Profit Margin % (Discount Floor)</label>
                        <input
                            type="number"
                            min={0}
                            max={60}
                            placeholder="0"
                            value={Number.isNaN(minGrossMarginPercent) ? '' : minGrossMarginPercent}
                            onChange={(e) => setMinGrossMarginPercent(e.target.value === '' ? NaN : Number(e.target.value))}
                            className="input text-sm"
                            disabled={!canEdit}
                        />
                        <p className="text-[11px] text-gray-500 mt-1">Never suggest discounts leaving less than this % margin.</p>
                    </div>
                    <div>
                        <label className="label text-xs">High Bill Discount Leak Alert (%)</label>
                        <input
                            type="number"
                            min={1}
                            max={80}
                            placeholder="1"
                            value={Number.isNaN(highBillDiscountPercent) ? '' : highBillDiscountPercent}
                            onChange={(e) => setHighBillDiscountPercent(e.target.value === '' ? NaN : Number(e.target.value))}
                            className="input text-sm"
                            disabled={!canEdit}
                        />
                        <p className="text-[11px] text-gray-500 mt-1">Flag counter bills discounted above this %.</p>
                    </div>
                    <div>
                        <label className="label text-xs">Dead Stock Threshold (Days Unsold)</label>
                        <input
                            type="number"
                            min={14}
                            max={365}
                            placeholder="14"
                            value={Number.isNaN(deadStockDays) ? '' : deadStockDays}
                            onChange={(e) => setDeadStockDays(e.target.value === '' ? NaN : Number(e.target.value))}
                            className="input text-sm"
                            disabled={!canEdit}
                        />
                    </div>
                    <div>
                        <label className="label text-xs">Slow Moving Threshold (Days)</label>
                        <input
                            type="number"
                            min={7}
                            max={180}
                            placeholder="7"
                            value={Number.isNaN(slowStockDays) ? '' : slowStockDays}
                            onChange={(e) => setSlowStockDays(e.target.value === '' ? NaN : Number(e.target.value))}
                            className="input text-sm"
                            disabled={!canEdit}
                        />
                    </div>
                    <div>
                        <label className="label text-xs">Supplier Lead Time (Days)</label>
                        <input
                            type="number"
                            min={0}
                            max={90}
                            placeholder="0"
                            value={Number.isNaN(leadTimeDays) ? '' : leadTimeDays}
                            onChange={(e) => setLeadTimeDays(e.target.value === '' ? NaN : Number(e.target.value))}
                            className="input text-sm"
                            disabled={!canEdit}
                        />
                    </div>
                    <div>
                        <label className="label text-xs">Target Stock Buffer (Days)</label>
                        <input
                            type="number"
                            min={1}
                            max={90}
                            placeholder="1"
                            value={Number.isNaN(bufferDays) ? '' : bufferDays}
                            onChange={(e) => setBufferDays(e.target.value === '' ? NaN : Number(e.target.value))}
                            className="input text-sm"
                            disabled={!canEdit}
                        />
                    </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-dark-bg p-3 rounded-xl border border-gray-200 dark:border-dark-border cursor-pointer">
                    <input
                        type="checkbox"
                        checked={includeTaxInFloorCheck}
                        onChange={(e) => setIncludeTaxInFloorCheck(e.target.checked)}
                        disabled={!canEdit}
                        className="mt-0.5"
                    />
                    <span>
                        <strong>Conservative GST Protection:</strong> Deduct output GST from selling price before verifying margin against landed cost.
                    </span>
                </label>

                <div className="space-y-1.5 pt-2 border-t border-gray-200 dark:border-dark-border">
                    <label className="label text-xs flex items-center justify-between">
                        <span>Gemini API Key (Optional — for Conversational AI & Fresh Ideas)</span>
                        {config.hasGeminiKey && (
                            <span className="text-emerald-600 font-semibold">
                                Active {config.maskedGeminiKey ? `(${config.maskedGeminiKey})` : '(via Cloud/Env)'}
                            </span>
                        )}
                    </label>
                    <input
                        type="password"
                        value={geminiApiKey}
                        onChange={(e) => setGeminiApiKey(e.target.value)}
                        placeholder={config.hasGeminiKey ? 'Paste new key to replace existing...' : 'AIza... (optional — works offline without it)'}
                        className="input text-sm"
                        disabled={!canEdit}
                    />
                    <p className="text-[11px] text-gray-500">
                        If Cloud Sync is enabled and Social Auto-Post already has a Gemini key, AI Store Manager automatically uses it too.
                    </p>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-dark-border">
                    <Button type="button" variant="secondary" onClick={onClose}>
                        Close
                    </Button>
                    {canEdit && (
                        <Button type="submit" variant="primary" disabled={saving}>
                            <SlidersHorizontal className="w-4 h-4 mr-1.5" />
                            {saving ? 'Saving...' : 'Save Guardrails'}
                        </Button>
                    )}
                </div>
            </form>
        </Modal>
    );
};
