import { create } from 'zustand';
import { showToast } from '../components/ui/Toast';

export interface ActiveLabelPrintJob {
    printJobId: string;
    quantity: number;
    rowCount?: number;
    productName: string;
    deviceName?: string;
    printMode: 'single_job' | 'row_by_row';
    startedAt: number;
}

interface LabelPrintStoreState {
    activeJob: ActiveLabelPrintJob | null;
    isSpooling: boolean;
    cancelRequested: boolean;
    cancelling: boolean;
    rowDelayAbort: (() => void) | null;
    startJob: (job: Omit<ActiveLabelPrintJob, 'startedAt'>) => void;
    finishSpooling: () => void;
    clearJob: () => void;
    setRowDelayAbort: (abortFn: (() => void) | null) => void;
    cancelActiveJob: () => Promise<void>;
}

let hideTimer: ReturnType<typeof setTimeout> | null = null;

function clearHideTimer() {
    if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
    }
}

export const useLabelPrintStore = create<LabelPrintStoreState>((set, get) => ({
    activeJob: null,
    isSpooling: false,
    cancelRequested: false,
    cancelling: false,
    rowDelayAbort: null,

    startJob: (job) => {
        clearHideTimer();
        set({
            activeJob: { ...job, startedAt: Date.now() },
            isSpooling: true,
            cancelRequested: false,
            cancelling: false,
            rowDelayAbort: null,
        });
    },

    finishSpooling: () => {
        clearHideTimer();
        const { activeJob, cancelRequested } = get();
        const rowCount = Math.max(1, Number(activeJob?.rowCount) || 1);
        if (
            !activeJob ||
            cancelRequested ||
            activeJob.printMode === 'row_by_row' ||
            activeJob.quantity <= 1 ||
            rowCount <= 2
        ) {
            set({ activeJob: null, isSpooling: false, rowDelayAbort: null });
            return;
        }
        // Keep the stop pill only for the estimated physical feed time of this batch.
        const estimatedPrintMs = Math.min(45000, Math.max(2500, rowCount * 350 + 1000));
        set({ isSpooling: false, rowDelayAbort: null });
        hideTimer = setTimeout(() => {
            hideTimer = null;
            set({ activeJob: null, isSpooling: false, cancelRequested: false });
        }, estimatedPrintMs);
    },

    clearJob: () => {
        clearHideTimer();
        const { rowDelayAbort } = get();
        rowDelayAbort?.();
        set({
            activeJob: null,
            isSpooling: false,
            cancelRequested: false,
            cancelling: false,
            rowDelayAbort: null,
        });
    },

    setRowDelayAbort: (abortFn) => {
        set({ rowDelayAbort: abortFn });
    },

    cancelActiveJob: async () => {
        const { cancelling, activeJob, rowDelayAbort } = get();
        if (cancelling) return;
        clearHideTimer();
        set({ cancelRequested: true, cancelling: true });
        rowDelayAbort?.();

        try {
            const res = await window.electronAPI.print.cancelLabelJobs?.({
                deviceName: activeJob?.deviceName,
            });
            set({
                activeJob: null,
                isSpooling: false,
                cancelling: false,
                rowDelayAbort: null,
            });

            if (!res?.success) {
                showToast(res?.error || 'Could not clear printer queue.', 'error');
                return;
            }
            if (res.removedSpoolerJobs > 0 || res.cancelledInApp || res.sentTsplCancel) {
                const details: string[] = [];
                if (res.removedSpoolerJobs > 0) {
                    details.push(`${res.removedSpoolerJobs} queued job${res.removedSpoolerJobs === 1 ? '' : 's'} cleared`);
                }
                if (res.sentTsplCancel) {
                    details.push('hardware cancel sent');
                }
                const suffix = details.length ? ` (${details.join(', ')})` : '';
                showToast(`Print stop sent${suffix}.`, 'warning');
            } else {
                showToast(
                    'No pending jobs left in Windows queue. If labels are still feeding from printer memory, press Pause/Cancel on the printer.',
                    'warning'
                );
            }
        } catch (err: any) {
            set({ cancelling: false, isSpooling: false, activeJob: null, rowDelayAbort: null });
            showToast(err?.message || 'Could not cancel print job.', 'error');
        }
    },
}));
