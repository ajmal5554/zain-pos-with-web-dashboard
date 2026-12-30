import type { AuditCategory } from '../src/lib/auditContract';

export interface WriteAuditLogInput {
    action: string;
    userId?: string | null;
    summary?: string;
    details?: string | Record<string, any>;
    type?: string;
    category?: AuditCategory;
    source?: string;
    entity?: {
        kind: string;
        id?: string;
        label?: string;
        code?: string;
        billNo?: string;
    };
    metrics?: Record<string, string | number | boolean | null | undefined>;
    before?: Record<string, any>;
    after?: Record<string, any>;
    reason?: string;
    metadata?: Record<string, any>;
    createdAt?: Date;
    id?: string;
}

export interface LabelPrintAuditMeta {
    printJobId?: string;
    labelsInBatch?: number;
    requestedTotal?: number;
    rowIndex?: number;
    rowCount?: number;
    productName?: string;
    variantLabel?: string;
    barcode?: string;
    productId?: string;
    variantId?: string;
    source?: string;
}

interface ActiveLabelPrintJob {
    key: string;
    printJobId: string;
    userId: string;
    printedCount: number;
    requestedTotal: number;
    rowsCompleted: number;
    rowCount: number;
    productId?: string;
    variantId?: string;
    productName?: string;
    variantLabel?: string;
    barcode?: string;
    source?: string;
    startedAt: number;
    timer?: NodeJS.Timeout;
}

const SECRET_SETTING_KEYS = new Set([
    'CLOUD_SYNC_SECRET',
    'JWT_SECRET',
    'GEMINI_API_KEY',
    'MESSAGING_CONFIG',
]);

export function sanitizeSettingValueForAudit(key: string, rawValue: unknown): {
    isSensitive: boolean;
    summarySuffix: string;
    preview?: string;
} {
    const cleanKey = String(key || '').trim();
    if (SECRET_SETTING_KEYS.has(cleanKey.toUpperCase()) || /SECRET|PASSWORD|TOKEN|KEY/i.test(cleanKey)) {
        if (cleanKey.toUpperCase() === 'MESSAGING_CONFIG') {
            try {
                const parsed = typeof rawValue === 'string' ? JSON.parse(rawValue) : rawValue;
                if (parsed && typeof parsed === 'object') {
                    return {
                        isSensitive: true,
                        summarySuffix: `(WhatsApp: ${parsed.whatsappProvider || 'DIRECT'}, SMS: ${parsed.smsProvider || 'DIRECT'}; credentials masked)`,
                    };
                }
            } catch {
                // fall through
            }
        }
        return {
            isSensitive: true,
            summarySuffix: '(credential/secret updated — value redacted)',
        };
    }

    const str = typeof rawValue === 'string' ? rawValue : JSON.stringify(rawValue ?? '');
    if (cleanKey === 'CLOUD_API_URL') {
        return {
            isSensitive: false,
            summarySuffix: str ? `set to ${str.slice(0, 120)}` : 'cleared',
            preview: str.slice(0, 120),
        };
    }
    return {
        isSensitive: false,
        summarySuffix: str ? `updated (${str.length} chars)` : 'cleared',
    };
}

export function serializeAuditDetails(input: WriteAuditLogInput): string {
    if (typeof input.details === 'string') {
        return input.details;
    }

    const baseObj =
        input.details && typeof input.details === 'object'
            ? { ...input.details }
            : {};

    const payload: Record<string, any> = {
        version: 2,
        type: input.type || baseObj.type || input.action,
        ...(input.category ? { category: input.category } : {}),
        ...(input.summary ? { summary: input.summary } : {}),
        ...(input.source ? { source: input.source } : {}),
        ...(input.entity ? { entity: input.entity } : {}),
        ...(input.metrics ? { metrics: input.metrics } : {}),
        ...(input.before ? { before: input.before } : {}),
        ...(input.after ? { after: input.after } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
        ...baseObj,
    };

    if (!payload.summary && input.summary) {
        payload.summary = input.summary;
    }
    return JSON.stringify(payload);
}

/**
 * Safely writes an AuditLog row inside an existing Prisma client or transaction.
 * If a minimal unit-test mock client does not implement `auditLog.create`, returns null safely.
 */
export async function writeAuditLog(
    client: any,
    input: WriteAuditLogInput,
    options: { includeUser?: boolean } = {}
): Promise<any | null> {
    if (!client?.auditLog || typeof client.auditLog.create !== 'function') {
        return null;
    }

    const details = serializeAuditDetails(input);
    const cleanUserId =
        input.userId &&
        typeof input.userId === 'string' &&
        !['SYSTEM', 'system', 'anonymous', 'default-user', 'unknown'].includes(input.userId)
            ? input.userId
            : null;

    const data: Record<string, any> = {
        action: String(input.action || '').trim().toUpperCase(),
        details,
        userId: cleanUserId,
        createdAt: input.createdAt || new Date(),
    };
    if (input.id) {
        data.id = input.id;
    }

    const queryArgs: Record<string, any> = { data };
    if (options.includeUser) {
        queryArgs.include = {
            user: {
                select: {
                    id: true,
                    username: true,
                    name: true,
                    role: true,
                    isActive: true,
                },
            },
        };
    }

    return await client.auditLog.create(queryArgs);
}

export function triggerAuditCloudSync(cloudSync: any, auditRow: any | null): void {
    if (!cloudSync || !auditRow || typeof cloudSync.syncAuditLogs !== 'function') return;
    Promise.resolve(cloudSync.syncAuditLogs([auditRow])).catch((err) => {
        console.warn('Audit sync skipped:', err?.message || err);
    });
}

export async function recordAndSyncAuditLog(
    prisma: any,
    cloudSync: any,
    input: WriteAuditLogInput
): Promise<any | null> {
    try {
        const created = await writeAuditLog(prisma, input, { includeUser: true });
        triggerAuditCloudSync(cloudSync, created);
        return created;
    } catch (err: any) {
        console.warn(`Non-fatal audit log error for ${input.action}:`, err?.message || err);
        return null;
    }
}

export function buildLabelPrintAuditInput(params: {
    userId?: string | null;
    printedCount: number;
    requestedTotal: number;
    productId?: string;
    variantId?: string;
    productName?: string;
    variantLabel?: string;
    barcode?: string;
    source?: string;
    abortedReason?: string;
}): WriteAuditLogInput {
    const qty = Math.max(0, Math.round(params.printedCount || 0));
    const req = Math.max(qty, Math.round(params.requestedTotal || qty));
    const itemName = (params.variantLabel || params.productName || 'Item').trim();
    const codePart = params.barcode ? ` [${params.barcode}]` : '';
    const countPhrase =
        params.abortedReason && qty < req
            ? `${qty} of ${req} label${req === 1 ? '' : 's'} (stopped: ${params.abortedReason})`
            : `${qty} label${qty === 1 ? '' : 's'}`;

    return {
        action: 'LABEL_PRINT',
        type: 'LABEL_PRINT',
        category: 'inventory',
        userId: params.userId,
        source: params.source || 'Label Printer',
        summary: `Printed ${countPhrase} for ${itemName}${codePart}`,
        entity: {
            kind: 'product_variant',
            id: params.variantId || params.productId,
            label: itemName,
            code: params.barcode,
        },
        metrics: {
            printedCount: qty,
            requestedTotal: req,
            productId: params.productId || null,
            variantId: params.variantId || null,
            barcode: params.barcode || null,
            aborted: Boolean(params.abortedReason),
        },
        ...(params.abortedReason ? { reason: params.abortedReason } : {}),
    };
}

/**
 * Coordinates multi-row thermal label jobs across IPC calls so that printing N stickers
 * across multiple spooler-paced rows produces ONE immutable AuditLog with the exact count printed.
 */
export class LabelPrintAuditCoordinator {
    private readonly jobs = new Map<string, ActiveLabelPrintJob>();

    constructor(
        private readonly onFlush: (input: WriteAuditLogInput) => Promise<any>,
        private readonly staleFlushMs = 15000
    ) {}

    private clearTimer(job: ActiveLabelPrintJob) {
        if (job.timer) {
            clearTimeout(job.timer);
            job.timer = undefined;
        }
    }

    async recordBatchSuccess(userId: string, meta: LabelPrintAuditMeta): Promise<void> {
        const copies = Math.max(1, Math.round(Number(meta.labelsInBatch || 1)));
        const requestedTotal = Math.max(copies, Math.round(Number(meta.requestedTotal || copies)));
        const rowCount = Math.max(1, Math.round(Number(meta.rowCount || 1)));
        const rowIndex = Math.max(0, Math.round(Number(meta.rowIndex ?? 0)));

        // Single-shot job: flush immediately
        if (!meta.printJobId || rowCount <= 1) {
            await this.onFlush(
                buildLabelPrintAuditInput({
                    userId,
                    printedCount: copies,
                    requestedTotal,
                    productId: meta.productId,
                    variantId: meta.variantId,
                    productName: meta.productName,
                    variantLabel: meta.variantLabel,
                    barcode: meta.barcode,
                    source: meta.source,
                })
            );
            return;
        }

        const key = `${userId}:${meta.printJobId}`;
        let job = this.jobs.get(key);
        if (!job) {
            job = {
                key,
                printJobId: meta.printJobId,
                userId,
                printedCount: 0,
                requestedTotal,
                rowsCompleted: 0,
                rowCount,
                productId: meta.productId,
                variantId: meta.variantId,
                productName: meta.productName,
                variantLabel: meta.variantLabel,
                barcode: meta.barcode,
                source: meta.source,
                startedAt: Date.now(),
            };
            this.jobs.set(key, job);
        }

        this.clearTimer(job);
        job.printedCount += copies;
        job.rowsCompleted += 1;

        if (rowIndex >= rowCount - 1 || job.printedCount >= job.requestedTotal) {
            this.jobs.delete(key);
            await this.onFlush(
                buildLabelPrintAuditInput({
                    userId: job.userId,
                    printedCount: job.printedCount,
                    requestedTotal: job.requestedTotal,
                    productId: job.productId,
                    variantId: job.variantId,
                    productName: job.productName,
                    variantLabel: job.variantLabel,
                    barcode: job.barcode,
                    source: job.source,
                })
            );
            return;
        }

        // Safety fallback flush in case renderer closes mid-print
        job.timer = setTimeout(() => {
            void this.flushJob(userId, meta.printJobId!, 'Print session ended before remaining rows');
        }, this.staleFlushMs);
    }

    async flushJob(userId: string, printJobId: string, abortedReason?: string): Promise<boolean> {
        const key = `${userId}:${printJobId}`;
        const job = this.jobs.get(key);
        if (!job) return false;
        this.clearTimer(job);
        this.jobs.delete(key);
        if (job.printedCount <= 0) return false;

        await this.onFlush(
            buildLabelPrintAuditInput({
                userId: job.userId,
                printedCount: job.printedCount,
                requestedTotal: job.requestedTotal,
                productId: job.productId,
                variantId: job.variantId,
                productName: job.productName,
                variantLabel: job.variantLabel,
                barcode: job.barcode,
                source: job.source,
                abortedReason,
            })
        );
        return true;
    }

    async flushAllPending(): Promise<void> {
        const keys = Array.from(this.jobs.keys());
        for (const key of keys) {
            const job = this.jobs.get(key);
            if (!job) continue;
            await this.flushJob(job.userId, job.printJobId, 'Application closing');
        }
    }
}
