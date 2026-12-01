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

function round2(value: unknown): number {
    const num = Number(value || 0);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
}

function formatMoney(amount: unknown): string {
    return round2(amount).toFixed(2);
}

const GST_STATE_CODES: Record<string, string> = {
    '27': 'Maharashtra',
    '29': 'Karnataka',
    '32': 'Kerala',
    '33': 'Tamil Nadu',
    '36': 'Telangana',
    '37': 'Andhra Pradesh',
};

function inferPlaceOfSupply(gstin?: string, explicitPlace?: string): string {
    if (explicitPlace && explicitPlace.trim()) return explicitPlace.trim();
    const clean = String(gstin || '').trim();
    if (clean.length >= 2) {
        const code = clean.slice(0, 2);
        const stateName = GST_STATE_CODES[code];
        if (stateName) return `${stateName} (Code: ${code})`;
        if (/^\d{2}$/.test(code)) return `State Code: ${code}`;
    }
    return 'Kerala (Code: 32)';
}

function numberToIndianWords(numInput: number): string {
    const n = Math.floor(Math.max(0, round2(numInput)));
    if (n === 0) return 'Zero';

    const ones = [
        '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
        'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
        'Seventeen', 'Eighteen', 'Nineteen',
    ];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    const twoDigits = (x: number): string => {
        if (x < 20) return ones[x];
        return `${tens[Math.floor(x / 10)]}${x % 10 ? ` ${ones[x % 10]}` : ''}`.trim();
    };

    const threeDigits = (x: number): string => {
        if (x === 0) return '';
        if (x < 100) return twoDigits(x);
        const rem = x % 100;
        return `${ones[Math.floor(x / 100)]} Hundred${rem ? ` ${twoDigits(rem)}` : ''}`.trim();
    };

    const parts: string[] = [];
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const rest = n % 1000;

    if (crore) parts.push(`${twoDigits(crore)} Crore`);
    if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
    if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
    if (rest) parts.push(threeDigits(rest));

    return parts.join(' ').trim();
}

function formatAmountInWords(amount: number): string {
    const whole = Math.floor(Math.max(0, round2(amount)));
    const paise = Math.round((round2(amount) - whole) * 100);
    const paiseText = paise > 0 ? ` and ${numberToIndianWords(paise)} Paise` : '';
    return `Rupees ${numberToIndianWords(whole)}${paiseText} Only`;
}

/**
 * Builds a print-ready A4 HTML GST Tax Invoice document for WhatsApp PDF dispatch.
 */
export function buildInvoicePdfHtml(
    payload: InvoiceMessagePayload,
    options?: { shopLogo?: string | null }
): string {
    const shopName = escapeHtml(payload.shopName || 'ZAIN GENTS PALACE');
    const shopAddress = escapeHtml((payload.shopAddress || '').replace(/\n+/g, ', '));
    const shopPhone = escapeHtml(payload.shopPhone || '');
    const rawGstin = (payload.gstin || '').trim();
    const gstin = escapeHtml(rawGstin);
    const placeOfSupply = escapeHtml(inferPlaceOfSupply(rawGstin, payload.placeOfSupply));
    const billNo = escapeHtml(payload.billNo);
    const formattedDate = escapeHtml(formatReadableDate(payload.date || new Date()));
    const customerName = escapeHtml(payload.customerName?.trim() || 'Walk-in Customer');
    const customerPhone = escapeHtml(payload.customerPhone || '');
    const customerGstin = escapeHtml(payload.customerGstin?.trim() || '');
    const cashierName = escapeHtml(payload.cashierName?.trim() || '');
    const paymentMethod = escapeHtml((payload.paymentMethod || 'CASH').toUpperCase());

    const safeLogo =
        typeof options?.shopLogo === 'string' && options.shopLogo.startsWith('data:image/')
            ? options.shopLogo
            : '';

    const rawItems = payload.items || [];
    const slabMap = new Map<number, { rate: number; taxable: number; tax: number; gross: number }>();

    const computedItems = rawItems.map((item) => {
        const qty = Number(item.quantity || 1);
        const gross = round2(item.total);
        const unitRate = round2(item.sellingPrice ?? (qty > 0 ? gross / qty : gross));
        const gstRate = Number.isFinite(Number(item.taxRate)) ? Number(item.taxRate) : 5;
        const taxAmt =
            item.taxAmount !== undefined && Number.isFinite(Number(item.taxAmount))
                ? round2(item.taxAmount)
                : round2(gross - gross / (1 + gstRate / 100));
        const taxableAmt = round2(gross - taxAmt);

        const slab = slabMap.get(gstRate) || { rate: gstRate, taxable: 0, tax: 0, gross: 0 };
        slab.taxable = round2(slab.taxable + taxableAmt);
        slab.tax = round2(slab.tax + taxAmt);
        slab.gross = round2(slab.gross + gross);
        slabMap.set(gstRate, slab);

        return {
            name: escapeHtml(item.name),
            variant: item.variantInfo ? `<div class="variant">${escapeHtml(item.variantInfo)}</div>` : '',
            hsn: escapeHtml(item.hsn || '—'),
            qty,
            unitRate,
            taxableAmt,
            gstRate,
            taxAmt,
            gross,
        };
    });

    const itemsRowsHtml = computedItems
        .map(
            (item, idx) => `
                <tr>
                    <td class="col-idx">${idx + 1}</td>
                    <td class="col-item">
                        <div class="item-name">${item.name}</div>
                        ${item.variant}
                    </td>
                    <td class="col-center">${item.hsn}</td>
                    <td class="col-num">${item.qty}</td>
                    <td class="col-num">₹${formatMoney(item.unitRate)}</td>
                    <td class="col-num">₹${formatMoney(item.taxableAmt)}</td>
                    <td class="col-center">${item.gstRate}%</td>
                    <td class="col-num">₹${formatMoney(item.taxAmt)}</td>
                    <td class="col-num bold">₹${formatMoney(item.gross)}</td>
                </tr>
            `
        )
        .join('');

    const discount = round2(payload.discount || 0);
    const grandTotal = round2(payload.grandTotal);
    const fallbackTaxable = round2(grandTotal / 1.05);
    const fallbackTax = round2(grandTotal - fallbackTaxable);

    const totalTaxAmount =
        payload.taxAmount !== undefined && Number.isFinite(Number(payload.taxAmount))
            ? round2(payload.taxAmount)
            : fallbackTax;
    const totalTaxable =
        payload.taxableAmount !== undefined && Number.isFinite(Number(payload.taxableAmount))
            ? round2(payload.taxableAmount)
            : round2(grandTotal - totalTaxAmount);
    const cgstTotal =
        payload.cgst !== undefined && Number.isFinite(Number(payload.cgst))
            ? round2(payload.cgst)
            : round2(totalTaxAmount / 2);
    const sgstTotal =
        payload.sgst !== undefined && Number.isFinite(Number(payload.sgst))
            ? round2(payload.sgst)
            : round2(totalTaxAmount - cgstTotal);

    const totalSlabs = Array.from(slabMap.values());
    const grossSum = totalSlabs.reduce((s, x) => s + x.gross, 0);
    const scaleFactor = discount > 0 && grossSum > 0 ? grandTotal / grossSum : 1;

    const taxSlabRowsHtml =
        totalSlabs.length > 0
            ? totalSlabs
                  .map((s) => {
                      const scaledGross = round2(s.gross * scaleFactor);
                      const scaledTax =
                          totalSlabs.length === 1
                              ? totalTaxAmount
                              : round2(scaledGross - scaledGross / (1 + s.rate / 100));
                      const scaledTaxable = round2(scaledGross - scaledTax);
                      const halfCgst = round2(scaledTax / 2);
                      const halfSgst = round2(scaledTax - halfCgst);
                      const halfPct = (s.rate / 2).toFixed(2).replace(/(\.\d*[1-9])0+$|\.0+$/, '$1');
                      return `
                          <tr>
                              <td>GST @ ${s.rate}% (${halfPct}% + ${halfPct}%)</td>
                              <td class="col-num">₹${formatMoney(scaledTaxable)}</td>
                              <td class="col-num">₹${formatMoney(halfCgst)}</td>
                              <td class="col-num">₹${formatMoney(halfSgst)}</td>
                              <td class="col-num bold">₹${formatMoney(scaledTax)}</td>
                          </tr>
                      `;
                  })
                  .join('')
            : `
                <tr>
                    <td>GST @ 5% (2.5% + 2.5%)</td>
                    <td class="col-num">₹${formatMoney(totalTaxable)}</td>
                    <td class="col-num">₹${formatMoney(cgstTotal)}</td>
                    <td class="col-num">₹${formatMoney(sgstTotal)}</td>
                    <td class="col-num bold">₹${formatMoney(totalTaxAmount)}</td>
                </tr>
            `;

    const paidAmount = payload.paidAmount !== undefined ? Number(payload.paidAmount) : null;
    const changeAmount = payload.changeAmount !== undefined ? Number(payload.changeAmount) : null;

    const appliedCredits = Array.isArray(payload.appliedStoreCredit) ? payload.appliedStoreCredit : [];
    const totalRedeemed = appliedCredits.reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const redeemedCodes = appliedCredits.map((c) => c.code).filter(Boolean).map(escapeHtml).join(', ');

    const activeBalance = Number(payload.activeStoreCreditBalance || 0);
    const activeCodes = (payload.activeStoreCreditCodes || []).map(escapeHtml).join(', ');

    const reviewUrl = payload.reviewUrl?.trim() || '';
    const reviewQrSvg = reviewUrl ? generateQrSvg(reviewUrl, 88) : '';
    const amountWords = escapeHtml(formatAmountInWords(grandTotal));

    const singleSlab = totalSlabs.length === 1 ? totalSlabs[0].rate : 5;
    const halfSlabLabel = (singleSlab / 2).toFixed(2).replace(/(\.\d*[1-9])0+$|\.0+$/, '$1');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Tax Invoice #${billNo}</title>
<style>
    * { box-sizing: border-box; }
    body {
        margin: 0;
        padding: 24px 30px;
        font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
        color: #111827;
        font-size: 12px;
        line-height: 1.4;
        background: #ffffff;
    }
    .header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        border-bottom: 2px solid #111827;
        padding-bottom: 12px;
        margin-bottom: 14px;
    }
    .brand {
        display: flex;
        gap: 12px;
        align-items: center;
    }
    .brand img {
        width: 54px;
        height: 54px;
        object-fit: contain;
        border-radius: 6px;
    }
    .shop-name {
        font-size: 20px;
        font-weight: 800;
        letter-spacing: 0.4px;
        color: #111827;
    }
    .shop-meta {
        font-size: 11px;
        color: #4b5563;
        margin-top: 2px;
    }
    .gst-pill {
        display: inline-block;
        margin-top: 4px;
        padding: 2px 8px;
        background: #f3f4f6;
        border: 1px solid #d1d5db;
        border-radius: 4px;
        font-size: 11px;
        font-weight: 700;
        color: #111827;
    }
    .doc-badge { text-align: right; }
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
        font-size: 11px;
        color: #4b5563;
    }
    .info-grid {
        display: flex;
        justify-content: space-between;
        gap: 20px;
        background: #f9fafb;
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 10px 14px;
        margin-bottom: 14px;
    }
    .info-label {
        font-size: 10px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: #6b7280;
        font-weight: 700;
    }
    .info-value {
        font-size: 12.5px;
        font-weight: 700;
        color: #111827;
        margin-top: 2px;
    }
    table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 14px;
    }
    th {
        background: #111827;
        color: #ffffff;
        font-size: 10.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        padding: 7px 7px;
        text-align: left;
    }
    th.col-num, td.col-num { text-align: right; white-space: nowrap; }
    th.col-center, td.col-center { text-align: center; white-space: nowrap; }
    th.col-idx, td.col-idx { width: 28px; text-align: center; color: #6b7280; }
    td {
        padding: 7px 7px;
        border-bottom: 1px solid #e5e7eb;
        vertical-align: top;
        font-size: 11.5px;
    }
    .item-name { font-weight: 600; color: #111827; }
    .variant { font-size: 10.5px; color: #6b7280; margin-top: 1px; }
    .bold { font-weight: 700; }
    .summary-grid {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 16px;
        margin-top: 6px;
    }
    .tax-box {
        flex: 1;
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 10px 12px;
        background: #ffffff;
    }
    .tax-box-title {
        font-size: 10.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        color: #374151;
        margin-bottom: 6px;
    }
    .tax-table {
        margin-bottom: 8px;
    }
    .tax-table th {
        background: #f3f4f6;
        color: #374151;
        font-size: 10px;
        padding: 5px 6px;
    }
    .tax-table td {
        font-size: 11px;
        padding: 5px 6px;
    }
    .amount-words {
        font-size: 11px;
        color: #374151;
        padding-top: 6px;
        border-top: 1px dashed #e5e7eb;
    }
    .amount-words strong { color: #111827; }
    .totals-box {
        width: 265px;
        border: 1px solid #e5e7eb;
        border-radius: 8px;
        padding: 10px 14px;
        background: #f9fafb;
        flex-shrink: 0;
    }
    .total-row {
        display: flex;
        justify-content: space-between;
        padding: 2.5px 0;
        font-size: 11.5px;
        color: #374151;
    }
    .total-row.discount { color: #b91c1c; }
    .total-row.grand {
        margin-top: 6px;
        padding-top: 7px;
        border-top: 1.5px solid #111827;
        font-size: 14.5px;
        font-weight: 800;
        color: #111827;
    }
    .tax-incl-note {
        margin-top: 5px;
        font-size: 10px;
        color: #6b7280;
        text-align: right;
    }
    .credit-banner {
        margin-top: 14px;
        padding: 9px 13px;
        border-radius: 8px;
        background: #ecfdf5;
        border: 1px solid #a7f3d0;
        color: #065f46;
        font-size: 11.5px;
    }
    .footer {
        margin-top: 22px;
        padding-top: 12px;
        border-top: 1px dashed #d1d5db;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 16px;
    }
    .footer-note {
        font-size: 11.5px;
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
        font-size: 10.5px;
        color: #374151;
        max-width: 145px;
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
                ${shopPhone ? `<div class="shop-meta">Ph: ${shopPhone}</div>` : ''}
                ${gstin ? `<div class="gst-pill">GSTIN: ${gstin} &nbsp;|&nbsp; State: ${placeOfSupply}</div>` : `<div class="shop-meta">Place of Supply: ${placeOfSupply}</div>`}
            </div>
        </div>
        <div class="doc-badge">
            <div class="doc-title">TAX INVOICE</div>
            <div class="doc-bill">#${billNo}</div>
            <div class="doc-date">${formattedDate}</div>
            ${cashierName ? `<div class="doc-date">Cashier: ${cashierName}</div>` : ''}
        </div>
    </div>

    <div class="info-grid">
        <div>
            <div class="info-label">Billed To</div>
            <div class="info-value">${customerName}</div>
            ${customerPhone ? `<div class="shop-meta">Ph: ${customerPhone}</div>` : ''}
            ${customerGstin ? `<div class="shop-meta">Customer GSTIN: <strong>${customerGstin}</strong></div>` : ''}
        </div>
        <div style="text-align:right;">
            <div class="info-label">Supply &amp; Payment</div>
            <div class="info-value">${paymentMethod}</div>
            <div class="shop-meta">Place of Supply: ${placeOfSupply}</div>
            ${paidAmount !== null && paidAmount > 0 ? `<div class="shop-meta">Paid: ₹${formatMoney(paidAmount)}${changeAmount && changeAmount > 0 ? ` | Change: ₹${formatMoney(changeAmount)}` : ''}</div>` : ''}
        </div>
    </div>

    <table>
        <thead>
            <tr>
                <th class="col-idx">#</th>
                <th>Item &amp; Description</th>
                <th class="col-center">HSN</th>
                <th class="col-num">Qty</th>
                <th class="col-num">Rate</th>
                <th class="col-num">Taxable</th>
                <th class="col-center">GST</th>
                <th class="col-num">Tax</th>
                <th class="col-num">Amount</th>
            </tr>
        </thead>
        <tbody>
            ${itemsRowsHtml || '<tr><td colspan="9" style="text-align:center;color:#6b7280;">No line items</td></tr>'}
        </tbody>
    </table>

    <div class="summary-grid">
        <div class="tax-box">
            <div class="tax-box-title">GST Tax Breakdown</div>
            <table class="tax-table">
                <thead>
                    <tr>
                        <th>Tax Slab</th>
                        <th class="col-num">Taxable Val</th>
                        <th class="col-num">CGST</th>
                        <th class="col-num">SGST</th>
                        <th class="col-num">Total Tax</th>
                    </tr>
                </thead>
                <tbody>
                    ${taxSlabRowsHtml}
                </tbody>
            </table>
            <div class="amount-words">
                <strong>Amount in Words:</strong> ${amountWords}
            </div>
        </div>

        <div class="totals-box">
            <div class="total-row"><span>Gross Subtotal</span><span>₹${formatMoney(payload.subtotal)}</span></div>
            ${discount > 0 ? `<div class="total-row discount"><span>Discount</span><span>-₹${formatMoney(discount)}</span></div>` : ''}
            <div class="total-row"><span>Taxable Value</span><span>₹${formatMoney(totalTaxable)}</span></div>
            <div class="total-row"><span>CGST @ ${halfSlabLabel}%</span><span>₹${formatMoney(cgstTotal)}</span></div>
            <div class="total-row"><span>SGST @ ${halfSlabLabel}%</span><span>₹${formatMoney(sgstTotal)}</span></div>
            ${totalRedeemed > 0 ? `<div class="total-row"><span>Store Credit (${redeemedCodes || 'Applied'})</span><span>₹${formatMoney(totalRedeemed)}</span></div>` : ''}
            <div class="total-row grand"><span>Grand Total</span><span>₹${formatMoney(grandTotal)}</span></div>
            <div class="tax-incl-note">All prices are inclusive of GST</div>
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
            This is a computer-generated GST Tax Invoice. Declaration: Goods once sold will be exchanged only as per store policy with original tag.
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
