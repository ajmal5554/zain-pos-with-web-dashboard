import { formatReadableDate } from '../src/lib/messagingFormat';
import { generateQrSvg } from '../src/lib/qrCode';
import type { InvoiceMessagePayload } from '../src/types/messaging';

function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatMoney(amount: unknown): string {
    const num = Number(amount || 0);
    return Number.isFinite(num) ? num.toFixed(2) : '0.00';
}

/**
 * Builds a clean, print-ready A4 HTML Tax Invoice document for WhatsApp PDF dispatch.
 */
export function buildInvoicePdfHtml(
    payload: InvoiceMessagePayload,
    options?: { shopLogo?: string | null }
): string {
    const shopName = escapeHtml(payload.shopName || 'ZAIN GENTS PALACE');
    const shopAddress = escapeHtml((payload.shopAddress || '').replace(/\n+/g, ', '));
    const shopPhone = escapeHtml(payload.shopPhone || '');
    const gstin = escapeHtml(payload.gstin || '');
    const billNo = escapeHtml(payload.billNo);
    const formattedDate = escapeHtml(formatReadableDate(payload.date || new Date()));
    const customerName = escapeHtml(payload.customerName?.trim() || 'Walk-in Customer');
    const customerPhone = escapeHtml(payload.customerPhone || '');
    const paymentMethod = escapeHtml((payload.paymentMethod || 'CASH').toUpperCase());

    const safeLogo =
        typeof options?.shopLogo === 'string' && options.shopLogo.startsWith('data:image/')
            ? options.shopLogo
            : '';

    const itemsRowsHtml = (payload.items || [])
        .map((item, idx) => {
            const name = escapeHtml(item.name);
            const variant = item.variantInfo ? `<div class="variant">${escapeHtml(item.variantInfo)}</div>` : '';
            const qty = Number(item.quantity || 1);
            const rate = formatMoney(item.sellingPrice ?? (qty > 0 ? Number(item.total) / qty : item.total));
            const total = formatMoney(item.total);
            return `
                <tr>
                    <td class="col-idx">${idx + 1}</td>
                    <td class="col-item">
                        <div class="item-name">${name}</div>
                        ${variant}
                    </td>
                    <td class="col-num">${qty}</td>
                    <td class="col-num">₹${rate}</td>
                    <td class="col-num bold">₹${total}</td>
                </tr>
            `;
        })
        .join('');

    const discount = Number(payload.discount || 0);
    const paidAmount = payload.paidAmount !== undefined ? Number(payload.paidAmount) : null;
    const changeAmount = payload.changeAmount !== undefined ? Number(payload.changeAmount) : null;

    const appliedCredits = Array.isArray(payload.appliedStoreCredit) ? payload.appliedStoreCredit : [];
    const totalRedeemed = appliedCredits.reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const redeemedCodes = appliedCredits.map((c) => c.code).filter(Boolean).map(escapeHtml).join(', ');

    const activeBalance = Number(payload.activeStoreCreditBalance || 0);
    const activeCodes = (payload.activeStoreCreditCodes || []).map(escapeHtml).join(', ');

    const reviewUrl = payload.reviewUrl?.trim() || '';
    const reviewQrSvg = reviewUrl ? generateQrSvg(reviewUrl, 92) : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Tax Invoice #${billNo}</title>
<style>
    * { box-sizing: border-box; }
    body {
        margin: 0;
        padding: 28px 34px;
        font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
        color: #111827;
        font-size: 13px;
        line-height: 1.45;
        background: #ffffff;
    }
    .header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        border-bottom: 2px solid #111827;
        padding-bottom: 14px;
        margin-bottom: 18px;
    }
    .brand {
        display: flex;
        gap: 14px;
        align-items: center;
    }
    .brand img {
        width: 58px;
        height: 58px;
        object-fit: contain;
        border-radius: 6px;
    }
    .shop-name {
        font-size: 21px;
        font-weight: 800;
        letter-spacing: 0.4px;
        color: #111827;
    }
    .shop-meta {
        font-size: 11.5px;
        color: #4b5563;
        margin-top: 2px;
    }
    .doc-badge {
        text-align: right;
    }
    .doc-title {
        font-size: 16px;
        font-weight: 800;
        letter-spacing: 0.8px;
        color: #047857;
    }
    .doc-bill {
        font-size: 14px;
        font-weight: 700;
        margin-top: 2px;
    }
    .doc-date {
        font-size: 11.5px;
        color: #4b5563;
    }
    .info-grid {
        display: flex;
        justify-content: space-between;
        gap: 20px;
        background: #f9fafb;
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 12px 16px;
        margin-bottom: 18px;
    }
    .info-label {
        font-size: 10.5px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: #6b7280;
        font-weight: 700;
    }
    .info-value {
        font-size: 13px;
        font-weight: 600;
        color: #111827;
        margin-top: 2px;
    }
    table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 16px;
    }
    th {
        background: #111827;
        color: #ffffff;
        font-size: 11.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        padding: 9px 10px;
        text-align: left;
    }
    th.col-num, td.col-num { text-align: right; white-space: nowrap; }
    th.col-idx, td.col-idx { width: 34px; text-align: center; color: #6b7280; }
    td {
        padding: 9px 10px;
        border-bottom: 1px solid #e5e7eb;
        vertical-align: top;
    }
    .item-name { font-weight: 600; color: #111827; }
    .variant { font-size: 11.5px; color: #6b7280; margin-top: 1px; }
    .bold { font-weight: 700; }
    .totals-wrap {
        display: flex;
        justify-content: flex-end;
        margin-top: 6px;
    }
    .totals-box {
        width: 280px;
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 10px 14px;
        background: #f9fafb;
    }
    .total-row {
        display: flex;
        justify-content: space-between;
        padding: 3px 0;
        font-size: 12.5px;
        color: #374151;
    }
    .total-row.discount { color: #b91c1c; }
    .total-row.grand {
        margin-top: 6px;
        padding-top: 7px;
        border-top: 1.5px solid #111827;
        font-size: 15px;
        font-weight: 800;
        color: #111827;
    }
    .credit-banner {
        margin-top: 16px;
        padding: 10px 14px;
        border-radius: 8px;
        background: #ecfdf5;
        border: 1px solid #a7f3d0;
        color: #065f46;
        font-size: 12px;
    }
    .footer {
        margin-top: 26px;
        padding-top: 14px;
        border-top: 1px dashed #d1d5db;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 16px;
    }
    .footer-note {
        font-size: 12px;
        color: #4b5563;
    }
    .footer-note strong { color: #111827; display: block; margin-bottom: 3px; }
    .qr-box {
        display: flex;
        align-items: center;
        gap: 10px;
        text-align: right;
    }
    .qr-caption {
        font-size: 11px;
        color: #374151;
        max-width: 150px;
    }
    .qr-caption strong { color: #047857; display: block; }
</style>
</head>
<body>
    <div class="header">
        <div class="brand">
            ${safeLogo ? `<img src="${safeLogo}" alt="${shopName}" />` : ''}
            <div>
                <div class="shop-name">${shopName}</div>
                ${shopAddress ? `<div class="shop-meta">${shopAddress}</div>` : ''}
                <div class="shop-meta">
                    ${shopPhone ? `Ph: ${shopPhone}` : ''}${shopPhone && gstin ? ' &nbsp;|&nbsp; ' : ''}${gstin ? `GSTIN: ${gstin}` : ''}
                </div>
            </div>
        </div>
        <div class="doc-badge">
            <div class="doc-title">TAX INVOICE</div>
            <div class="doc-bill">#${billNo}</div>
            <div class="doc-date">${formattedDate}</div>
        </div>
    </div>

    <div class="info-grid">
        <div>
            <div class="info-label">Billed To</div>
            <div class="info-value">${customerName}</div>
            ${customerPhone ? `<div class="shop-meta">${customerPhone}</div>` : ''}
        </div>
        <div style="text-align:right;">
            <div class="info-label">Payment Mode</div>
            <div class="info-value">${paymentMethod}</div>
            ${paidAmount !== null && paidAmount > 0 ? `<div class="shop-meta">Paid: ₹${formatMoney(paidAmount)}${changeAmount && changeAmount > 0 ? ` | Change: ₹${formatMoney(changeAmount)}` : ''}</div>` : ''}
        </div>
    </div>

    <table>
        <thead>
            <tr>
                <th class="col-idx">#</th>
                <th>Item &amp; Description</th>
                <th class="col-num">Qty</th>
                <th class="col-num">Rate</th>
                <th class="col-num">Amount</th>
            </tr>
        </thead>
        <tbody>
            ${itemsRowsHtml || '<tr><td colspan="5" style="text-align:center;color:#6b7280;">No line items</td></tr>'}
        </tbody>
    </table>

    <div class="totals-wrap">
        <div class="totals-box">
            <div class="total-row"><span>Subtotal</span><span>₹${formatMoney(payload.subtotal)}</span></div>
            ${discount > 0 ? `<div class="total-row discount"><span>Discount</span><span>-₹${formatMoney(discount)}</span></div>` : ''}
            ${totalRedeemed > 0 ? `<div class="total-row"><span>Store Credit Redeemed${redeemedCodes ? ` (${redeemedCodes})` : ''}</span><span>₹${formatMoney(totalRedeemed)}</span></div>` : ''}
            <div class="total-row grand"><span>Grand Total</span><span>₹${formatMoney(payload.grandTotal)}</span></div>
        </div>
    </div>

    ${activeBalance > 0 ? `
        <div class="credit-banner">
            <strong>Available Store Credit Balance: ₹${formatMoney(activeBalance)}</strong>
            ${activeCodes ? ` &nbsp;|&nbsp; Voucher Code(s): <strong>${activeCodes}</strong>` : ''}
            <div>Present your phone number or voucher code on your next visit to redeem.</div>
        </div>
    ` : ''}

    <div class="footer">
        <div class="footer-note">
            <strong>Thank you for shopping at ${shopName}!</strong>
            This is a computer-generated tax invoice. Visit again.
        </div>
        ${reviewQrSvg ? `
            <div class="qr-box">
                <div class="qr-caption">
                    <strong>Love your outfit?</strong>
                    Scan to leave us a quick Google Review
                </div>
                ${reviewQrSvg}
            </div>
        ` : ''}
    </div>
</body>
</html>`;
}

/**
 * Renders an invoice HTML string to an A4 PDF Buffer using a hidden Electron BrowserWindow.
 */
export async function renderInvoicePdfBuffer(
    BrowserWindowCtor: any,
    html: string,
    timeoutMs: number = 10000
): Promise<Buffer> {
    if (!BrowserWindowCtor) {
        throw new Error('BrowserWindow is unavailable for PDF rendering.');
    }

    const pdfWindow = new BrowserWindowCtor({
        show: false,
        width: 794,
        height: 1123,
        webPreferences: {
            sandbox: true,
            javascript: false,
        },
    });

    try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const renderPromise = (async () => {
            await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
            const pdfData = await pdfWindow.webContents.printToPDF({
                pageSize: 'A4',
                printBackground: true,
                margins: {
                    marginType: 'custom',
                    top: 0.35,
                    bottom: 0.35,
                    left: 0.35,
                    right: 0.35,
                },
            });
            return Buffer.from(pdfData);
        })();

        const timeoutPromise = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Timed out while rendering invoice PDF.')), timeoutMs);
        });

        try {
            return await Promise.race([renderPromise, timeoutPromise]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    } finally {
        try {
            if (!pdfWindow.isDestroyed()) pdfWindow.destroy();
        } catch {
            // ignore cleanup errors
        }
    }
}
