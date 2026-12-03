const IST_OFFSET_MS = 5.5 * 3600 * 1000;

export function istDay(d: Date = new Date()): string {
    return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function fmtIstDateTime(d: Date | string | null | undefined): string {
    if (!d) return 'Unknown';
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return 'Unknown';
    return dt.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    });
}

export function shiftIstDay(day: string, deltaDays: number): string {
    const ms = Date.parse(`${day}T00:00:00Z`) + deltaDays * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
}

export function fmtRsFromPaise(paise: number | null | undefined): string {
    return paise === null || paise === undefined
        ? 'Unavailable'
        : `₹${Math.round(Number(paise) / 100).toLocaleString('en-IN')}`;
}

export function fmtRs(rupees: number | null | undefined): string {
    return rupees === null || rupees === undefined || !Number.isFinite(Number(rupees))
        ? 'Unavailable'
        : `₹${Math.round(Number(rupees)).toLocaleString('en-IN')}`;
}

export function isDemoRecord(val?: string | null): boolean {
    return /^\s*(?:\[)?DEMO(?:\b|[-_])/i.test(String(val || ''));
}

/**
 * Masks any customer/contact phone number while preserving the last 4 digits
 * so the owner can still recognize repeat buyers or match a customer bill.
 */
export function maskPhone(raw?: string | null): string | null {
    const str = String(raw || '').trim();
    if (!str) return null;
    const digits = str.replace(/\D+/g, '');
    if (!digits || digits.length < 5) return '****';
    return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Masks phone-like sequences inside free-text fields (audit details, bill remarks,
 * WhatsApp message bodies, notifications, strategy notes, drawer notes) down to last 4 digits
 * while leaving dates, prices, invoice numbers, and 10/13-digit EAN barcodes untouched.
 */
export function maskPhonesInText(text?: string | null): string {
    const src = String(text || '');
    if (!src) return '';
    return src
        .replace(/\+\d{1,3}[\s-]?(?:\d[\s-]?){7,12}\d(?=$|[^\d])/g, (match) => maskPhone(match) || '****')
        .replace(/(?:^|(?<=[^\d]))0?[6-9](?:[\s-]?\d){9}(?=$|[^\d])/g, (match) => maskPhone(match) || '****')
        .replace(/(?:^|(?<=[^\d]))0\d{2,4}[\s-]\d{6,8}(?=$|[^\d])/g, (match) => maskPhone(match) || '****');
}

export function phoneMatchesSearch(rawPhone: string | null | undefined, query: string): boolean {
    const qDigits = query.replace(/\D+/g, '');
    if (qDigits.length !== 4) return false;
    const pDigits = String(rawPhone || '').replace(/\D+/g, '');
    return pDigits.length >= 5 && pDigits.endsWith(qDigits);
}

/**
 * Resolves a clean product name so legacy `"Shirt 650"` and POS-formatted
 * `"Shirt 650 | Standard"` collapse into one canonical item row.
 */
export function resolveCanonicalProductName(
    saleItemName?: string | null,
    linkedProductName?: string | null
): string {
    if (linkedProductName && linkedProductName.trim()) {
        return linkedProductName.trim();
    }
    const raw = String(saleItemName || 'Unknown Item').trim().replace(/\s+/g, ' ');
    return raw.replace(/(?:\s*\|\s*Standard(?:\s+Garment)?)+$/i, '').trim() || raw;
}

export interface ResolvedDateRange {
    label: string;
    startDay: string;
    endDay: string;
    start: Date;
    endExclusive: Date;
    dayCount: number;
    prevStartDay?: string;
    prevEndDay?: string;
    prevStart?: Date;
    prevEndExclusive?: Date;
}

export function resolveIstDateRange(params: {
    days?: number;
    start_date?: string;
    end_date?: string;
    compare_previous?: boolean;
    defaultDays?: number;
    maxDays?: number;
}): ResolvedDateRange {
    const today = istDay(new Date());
    const defaultDays = params.defaultDays ?? 30;
    const maxDays = params.maxDays ?? 366;
    const rawStart = typeof params.start_date === 'string' ? params.start_date.trim() : '';
    const rawEnd = typeof params.end_date === 'string' ? params.end_date.trim() : '';
    const isoRe = /^\d{4}-\d{2}-\d{2}$/;

    let startDay: string;
    let endDay: string;

    if (rawStart || rawEnd) {
        if (rawStart && (!isoRe.test(rawStart) || Number.isNaN(Date.parse(`${rawStart}T00:00:00Z`)))) {
            throw new Error(`Invalid start_date "${rawStart}". Expected YYYY-MM-DD.`);
        }
        if (rawEnd && (!isoRe.test(rawEnd) || Number.isNaN(Date.parse(`${rawEnd}T00:00:00Z`)))) {
            throw new Error(`Invalid end_date "${rawEnd}". Expected YYYY-MM-DD.`);
        }
        startDay = rawStart || rawEnd;
        endDay = rawEnd || today;
        if (startDay > endDay) {
            throw new Error(`start_date (${startDay}) cannot be after end_date (${endDay}).`);
        }
    } else {
        const d = Math.max(1, Math.min(maxDays, Math.round(Number(params.days || defaultDays))));
        endDay = today;
        startDay = shiftIstDay(today, -(d - 1));
    }

    const start = new Date(`${startDay}T00:00:00+05:30`);
    const nextAfterEnd = shiftIstDay(endDay, 1);
    const endExclusive = new Date(`${nextAfterEnd}T00:00:00+05:30`);
    const dayCount = Math.max(1, Math.round((endExclusive.getTime() - start.getTime()) / 86_400_000));

    let prevStartDay: string | undefined;
    let prevEndDay: string | undefined;
    let prevStart: Date | undefined;
    let prevEndExclusive: Date | undefined;

    if (params.compare_previous) {
        // Detect full calendar month (e.g. 2026-11-01 .. 2026-11-30) so MoM aligns cleanly
        const isFullMonth = startDay.endsWith('-01') && nextAfterEnd.endsWith('-01') && startDay.slice(0, 7) === endDay.slice(0, 7);
        if (isFullMonth) {
            const [y, m] = startDay.split('-').map(Number);
            const prevY = m === 1 ? y - 1 : y;
            const prevM = m === 1 ? 12 : m - 1;
            const prevMonthStr = `${prevY}-${String(prevM).padStart(2, '0')}`;
            prevStartDay = `${prevMonthStr}-01`;
            prevEndDay = shiftIstDay(startDay, -1);
            prevStart = new Date(`${prevStartDay}T00:00:00+05:30`);
            prevEndExclusive = start;
        } else {
            prevEndDay = shiftIstDay(startDay, -1);
            prevStartDay = shiftIstDay(startDay, -dayCount);
            prevStart = new Date(`${prevStartDay}T00:00:00+05:30`);
            prevEndExclusive = start;
        }
    }

    const label = rawStart || rawEnd ? `${startDay} to ${endDay}` : `Last ${dayCount} days (${startDay} to ${endDay})`;
    return {
        label,
        startDay,
        endDay,
        start,
        endExclusive,
        dayCount,
        prevStartDay,
        prevEndDay,
        prevStart,
        prevEndExclusive,
    };
}

export function buildEffectiveSaleDateWhere(start: Date, endExclusive: Date) {
    return {
        OR: [
            { actualSaleDate: { gte: start, lt: endExclusive } },
            { AND: [{ actualSaleDate: null }, { createdAt: { gte: start, lt: endExclusive } }] },
        ],
    };
}
