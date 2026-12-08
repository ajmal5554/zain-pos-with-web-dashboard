import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Percent, ShieldCheck } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { simulateDiscount } from '../../lib/managerDiscount';
import type { ManagerConfig, SafeDiscountPlan } from '../../types/manager';

interface DiscountSimulatorModalProps {
    isOpen: boolean;
    onClose: () => void;
    plan: SafeDiscountPlan | null;
    config: ManagerConfig;
    costAccessGranted: boolean;
    onApplyPrice: (args: {
        variantId: string;
        newSellingPriceRupees: number;
        allowBelowFloorOverride: boolean;
        reason: string;
    }) => Promise<void>;
}

const fmtRs = (paise: number | null) =>
    paise === null
        ? 'Unavailable'
        : `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

export const DiscountSimulatorModal: React.FC<DiscountSimulatorModalProps> = ({
    isOpen,
    onClose,
    plan,
    config,
    costAccessGranted,
    onApplyPrice,
}) => {
    const [discountPct, setDiscountPct] = useState<number>(10);
    const [allowOverride, setAllowOverride] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (plan) {
            setDiscountPct(
                plan.recommendedDiscountPercent && plan.recommendedDiscountPercent > 0
                    ? plan.recommendedDiscountPercent
                    : 10
            );
            setAllowOverride(false);
            setConfirmOpen(false);
        }
    }, [plan?.variantId, isOpen]);

    const sim = useMemo(() => {
        if (!plan) return null;
        return simulateDiscount({
            currentSellingPaise: plan.currentSellingPaise,
            landedCostPaise: costAccessGranted ? plan.landedCostPaise : null,
            taxRate: plan.taxRate,
            minMarginPercent: config.minGrossMarginPercent,
            includeTaxInFloorCheck: config.includeTaxInFloorCheck,
            discountPercent: discountPct,
        });
    }, [plan, discountPct, costAccessGranted, config.minGrossMarginPercent, config.includeTaxInFloorCheck]);

    if (!plan || !sim) return null;

    const newSellingRupees = Math.round(sim.newSellingPaise / 100);
    const currentSellingRupees = Math.round(plan.currentSellingPaise / 100);
    const cashUnlockRupees = newSellingRupees * plan.stock;
    const canSubmit =
        newSellingRupees > 0 &&
        newSellingRupees <= Math.round(plan.mrpPaise / 100) &&
        (sim.safe || (allowOverride && costAccessGranted));

    const handleConfirm = async () => {
        setSaving(true);
        try {
            await onApplyPrice({
                variantId: plan.variantId,
                newSellingPriceRupees: newSellingRupees,
                allowBelowFloorOverride: allowOverride,
                reason: `${discountPct}% AI Manager clearance simulation`,
            });
            setConfirmOpen(false);
            onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <Modal
                isOpen={isOpen}
                onClose={onClose}
                title={`Discount Guardrail · ${plan.name}${plan.size ? ` (${plan.size})` : ''}`}
                size="md"
            >
                <div className="space-y-5">
                    {/* Summary strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-gray-50 dark:bg-dark-bg p-3.5 rounded-xl border border-gray-200 dark:border-dark-border text-xs">
                        <div>
                            <span className="text-gray-500 block">Current Price</span>
                            <strong className="text-sm text-gray-900 dark:text-white">{fmtRs(plan.currentSellingPaise)}</strong>
                        </div>
                        <div>
                            <span className="text-gray-500 block">Stock Remaining</span>
                            <strong className="text-sm text-gray-900 dark:text-white">{plan.stock} pcs</strong>
                        </div>
                        <div>
                            <span className="text-gray-500 block">Landed Cost</span>
                            <strong className="text-sm text-gray-900 dark:text-white">
                                {costAccessGranted ? fmtRs(plan.landedCostPaise) : 'Restricted'}
                            </strong>
                        </div>
                        <div>
                            <span className="text-gray-500 block">Safe Floor ({config.minGrossMarginPercent}% margin)</span>
                            <strong className="text-sm text-emerald-700 dark:text-emerald-400">
                                {costAccessGranted ? fmtRs(plan.floorPricePaise) : 'Restricted'}
                            </strong>
                        </div>
                    </div>

                    {/* Discount slider & quick buttons */}
                    <div className="space-y-3">
                        <div className="flex items-center justify-between">
                            <label className="text-sm font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                                <Percent className="w-4 h-4 text-primary-600" />
                                Test Discount Percentage
                            </label>
                            <span className="text-lg font-bold text-primary-600">{discountPct}% OFF</span>
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={50}
                            step={1}
                            value={discountPct}
                            onChange={(e) => setDiscountPct(Number(e.target.value))}
                            className="w-full accent-primary-600 cursor-pointer"
                        />
                        <div className="flex flex-wrap gap-2">
                            {[5, 10, 15, 20, 25, 30].map((pct) => (
                                <button
                                    key={pct}
                                    type="button"
                                    onClick={() => setDiscountPct(pct)}
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                                        discountPct === pct
                                            ? 'bg-primary-600 text-white border-primary-600'
                                            : 'bg-white dark:bg-dark-card text-gray-700 dark:text-gray-300 border-gray-200 dark:border-dark-border hover:bg-gray-50'
                                    }`}
                                >
                                    {pct}%
                                </button>
                            ))}
                            {plan.maxSafeDiscountPercent !== null && plan.maxSafeDiscountPercent > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setDiscountPct(Math.floor(plan.maxSafeDiscountPercent!))}
                                    className="px-3 py-1 rounded-lg text-xs font-semibold border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                >
                                    Max Safe ({plan.maxSafeDiscountPercent}%)
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Live Simulation Outcome */}
                    <div
                        className={`p-4 rounded-xl border space-y-2 ${
                            sim.belowCost
                                ? 'bg-red-50 border-red-200 text-red-900'
                                : sim.safe
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                    >
                        <div className="flex items-start gap-2.5">
                            {sim.safe ? (
                                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                            ) : (
                                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                            )}
                            <div className="space-y-1 text-sm">
                                <p className="font-semibold">
                                    New Price: ₹{newSellingRupees.toLocaleString('en-IN')} (down from ₹{currentSellingRupees.toLocaleString('en-IN')}) · Unlocks ₹
                                    {cashUnlockRupees.toLocaleString('en-IN')} cash across {plan.stock} pcs
                                </p>
                                <p className="text-xs opacity-90">{sim.message}</p>
                                <p className="text-[11px] opacity-75">{plan.basisNote}</p>
                            </div>
                        </div>
                    </div>

                    {!sim.safe && costAccessGranted && (
                        <label className="flex items-start gap-2.5 text-xs text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-dark-bg p-3 rounded-lg border border-gray-200 dark:border-dark-border cursor-pointer">
                            <input
                                type="checkbox"
                                checked={allowOverride}
                                onChange={(e) => setAllowOverride(e.target.checked)}
                                className="mt-0.5"
                            />
                            <span>
                                <strong>Owner Clearance Override:</strong> I understand this drops below my{' '}
                                {config.minGrossMarginPercent}% target margin and still want to clear this old stock.
                            </span>
                        </label>
                    )}

                    <div className="flex items-center justify-between pt-3 border-t border-gray-200 dark:border-dark-border">
                        <span className="text-xs text-gray-500 flex items-center gap-1">
                            <ShieldCheck className="w-4 h-4 text-primary-600" />
                            Updates POS selling price & marks item for sync
                        </span>
                        <div className="flex gap-2">
                            <Button variant="secondary" onClick={onClose}>
                                Cancel
                            </Button>
                            <Button
                                variant="primary"
                                disabled={!canSubmit || newSellingRupees === currentSellingRupees}
                                onClick={() => setConfirmOpen(true)}
                            >
                                Apply ₹{newSellingRupees.toLocaleString('en-IN')} Price
                            </Button>
                        </div>
                    </div>
                </div>
            </Modal>

            <ConfirmDialog
                isOpen={confirmOpen}
                onClose={() => setConfirmOpen(false)}
                onConfirm={handleConfirm}
                loading={saving}
                variant={sim.safe ? 'primary' : 'warning'}
                title="Confirm New Selling Price"
                message={`Update selling price of "${plan.name}${plan.size ? ` (${plan.size})` : ''}" from ₹${currentSellingRupees.toLocaleString('en-IN')} to ₹${newSellingRupees.toLocaleString('en-IN')} (${discountPct}% off)?\n\nThis immediately applies at the billing counter and logs an audit record.`}
                confirmText={`Confirm ₹${newSellingRupees.toLocaleString('en-IN')}`}
            />
        </>
    );
};
