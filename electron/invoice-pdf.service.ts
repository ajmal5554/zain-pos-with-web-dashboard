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
    return round2(amount).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

function sanitizeHttpUrl(raw?: string | null): string {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : '';
}

function formatDisplayUrl(url: string): string {
    return url.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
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
    const shopAddress = escapeHtml(payload.shopAddress || '').replace(/\n+/g, '<br />');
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

        const variantAndHsn = [
            item.variantInfo ? escapeHtml(item.variantInfo) : '',
            item.hsn ? `HSN: ${escapeHtml(item.hsn)}` : '',
        ]
            .filter(Boolean)
            .join(' • ');

        return {
            name: escapeHtml(item.name),
            variant: variantAndHsn ? `<div class="variant">${variantAndHsn}</div>` : '',
            qty,
            unitRate,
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
                    <td class="col-center">${item.qty}</td>
                    <td class="col-num">₹${formatMoney(item.unitRate)}</td>
                    <td class="col-center">
                        <span>${item.gstRate}%</span> <span class="tax-sub">(₹${formatMoney(item.taxAmt)})</span>
                    </td>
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
                              <td>${s.rate}%</td>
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
                    <td>5%</td>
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

    const reviewUrl = sanitizeHttpUrl(payload.reviewUrl);
    const safeReviewHref = escapeHtml(reviewUrl);
    const reviewQrSvg = reviewUrl ? generateQrSvg(reviewUrl, 52) : '';
    const websiteUrl = sanitizeHttpUrl(payload.website);
    const safeWebsiteHref = escapeHtml(websiteUrl);
    const websiteLabel = escapeHtml(websiteUrl ? formatDisplayUrl(websiteUrl) : '');
    const amountWords = escapeHtml(formatAmountInWords(grandTotal));
    const netPaidAfterCredit = round2(Math.max(0, grandTotal - totalRedeemed));

    const singleSlab = totalSlabs.length === 1 ? totalSlabs[0].rate : 5;
    const halfSlabLabel = (singleSlab / 2).toFixed(2).replace(/(\.\d*[1-9])0+$|\.0+$/, '$1');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Tax Invoice #${billNo}</title>
<style>
    @page {
        size: A5 portrait;
        margin: 4.5mm 5mm;
    }
    * { box-sizing: border-box; }
    html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
    }
    body {
        padding: 0;
        font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
        color: #0f172a;
        font-size: 10.5px;
        line-height: 1.35;
    }
    a { color: #047857; text-decoration: underline; }
    .brand-header {
        text-align: center;
        padding-bottom: 6px;
        border-bottom: 1.5px solid #0f172a;
        margin-bottom: 6px;
    }
    .brand-logo {
        display: block;
        margin: 0 auto 3px auto;
        max-height: 42px;
        max-width: 175px;
        width: auto;
        height: auto;
        border: none;
        padding: 0;
        background: transparent;
        object-fit: contain;
    }
    .shop-name {
        font-size: 17px;
        font-weight: 800;
        letter-spacing: 0.6px;
        color: #0f172a;
        margin-bottom: 2px;
    }
    .shop-meta {
        font-size: 9.5px;
        color: #475569;
        margin-top: 1px;
    }
    .shop-address {
        font-size: 9.5px;
        color: #334155;
        font-weight: 500;
        line-height: 1.3;
    }
    .gst-line {
        display: inline-block;
        margin-top: 3px;
        padding: 1px 7px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        font-size: 9.5px;
        font-weight: 700;
        color: #0f172a;
        letter-spacing: 0.3px;
    }
    .invoice-strip {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 4px 8px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 5px;
        margin-bottom: 6px;
    }
    .invoice-strip-left {
        display: flex;
        align-items: baseline;
        gap: 7px;
    }
    .doc-title {
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.7px;
        color: #047857;
    }
    .doc-bill {
        font-size: 13px;
        font-weight: 800;
        color: #0f172a;
    }
    .doc-meta-right {
        text-align: right;
        font-size: 9.5px;
        color: #475569;
    }
    .info-grid {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        padding: 2px 2px 5px 2px;
        border-bottom: 1px solid #e2e8f0;
        margin-bottom: 6px;
    }
    .info-col {
        flex: 1;
    }
    .info-label {
        font-size: 8.5px;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        color: #64748b;
        font-weight: 700;
    }
    .info-value {
        font-size: 12px;
        font-weight: 700;
        color: #0f172a;
        margin-top: 2px;
    }
    .mode-pill {
        display: inline-block;
        padding: 1px 6px;
        border-radius: 4px;
        background: #ecfdf5;
        border: 1px solid #a7f3d0;
        color: #047857;
        font-size: 9.5px;
        font-weight: 700;
    }
    table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 6px;
    }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th {
        background: #0f172a;
        color: #ffffff;
        font-size: 9px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        padding: 4px 6px;
        text-align: left;
    }
    th:first-child { border-top-left-radius: 4px; }
    th:last-child { border-top-right-radius: 4px; }
    th.col-num, td.col-num { text-align: right; white-space: nowrap; }
    th.col-center, td.col-center { text-align: center; white-space: nowrap; }
    th.col-idx, td.col-idx { width: 22px; text-align: center; color: #64748b; }
    td {
        padding: 4px 6px;
        border-bottom: 1px solid #e2e8f0;
        vertical-align: top;
        font-size: 10px;
    }
    tbody.items-body tr:nth-child(even) {
        background: #fafafa;
    }
    .item-name { font-weight: 600; color: #0f172a; }
    .variant { font-size: 9px; color: #64748b; margin-top: 1px; }
    .tax-sub { font-size: 8.5px; color: #64748b; }
    .bold { font-weight: 700; }
    .summary-grid {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 10px;
        margin-top: 2px;
        break-inside: avoid;
    }
    .tax-box {
        flex: 1;
        min-width: 0;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        padding: 7px 9px;
        background: #ffffff;
    }
    .tax-box-title {
        font-size: 9px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.4px;
        color: #334155;
        margin-bottom: 4px;
    }
    .tax-table { margin-bottom: 6px; }
    .tax-table th {
        background: #f1f5f9;
        color: #334155;
        font-size: 8.5px;
        padding: 3px 4px;
        border-radius: 0;
    }
    .tax-table td {
        font-size: 9px;
        padding: 3px 4px;
    }
    .amount-words {
        font-size: 9.5px;
        color: #334155;
        line-height: 1.35;
        padding-top: 5px;
        border-top: 1px dashed #cbd5e1;
    }
    .amount-words strong { display: block; margin-bottom: 1px; font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.4px; color: #64748b; }
    .totals-wrap {
        width: 215px;
        flex-shrink: 0;
    }
    .totals-box {
        border: 1px solid #cbd5e1;
        border-radius: 6px;
        overflow: hidden;
        background: #ffffff;
    }
    .totals-rows {
        padding: 6px 10px 5px 10px;
    }
    .total-row {
        display: flex;
        justify-content: space-between;
        padding: 2px 0;
        font-size: 10px;
        color: #334155;
    }
    .total-row.discount { color: #b91c1c; font-weight: 600; }
    .total-row.credit { color: #047857; font-weight: 600; }
    .total-bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 6px 10px;
        background: #0f172a;
        color: #ffffff;
        font-size: 12.5px;
        font-weight: 800;
    }
    .total-bar.net-paid {
        background: #047857;
    }
    .tax-incl-note {
        margin-top: 3px;
        font-size: 8.5px;
        color: #64748b;
        text-align: right;
    }
    .credit-banner {
        margin-top: 8px;
        padding: 6px 10px;
        border-radius: 6px;
        background: #ecfdf5;
        border: 1px solid #a7f3d0;
        color: #065f46;
        font-size: 9.5px;
        break-inside: avoid;
    }
    .footer {
        margin-top: 7px;
        padding-top: 6px;
        border-top: 1px dashed #cbd5e1;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        break-inside: avoid;
    }
    .footer-note {
        font-size: 9.5px;
        color: #475569;
        line-height: 1.35;
    }
    .footer-note strong { color: #0f172a; display: block; margin-bottom: 2px; }
    .qr-link {
        display: flex;
        align-items: center;
        gap: 8px;
        text-align: right;
        text-decoration: none;
        padding: 5px 8px;
        border: 1px solid #a7f3d0;
        border-radius: 6px;
        background: #f0fdf4;
        flex-shrink: 0;
    }
    .qr-caption {
        font-size: 9.5px;
        color: #334155;
        max-width: 125px;
    }
    .qr-caption strong { color: #047857; display: block; }
</style>
</head>
<body>
    <div class="brand-header">
        ${safeLogo ? `<img class="brand-logo" src="${safeLogo}" alt="${shopName}" />` : `<div class="shop-name">${shopName}</div>`}
        ${shopAddress ? `<div class="shop-address">${shopAddress}</div>` : ''}
        ${shopPhone || websiteUrl ? `<div class="shop-meta">${shopPhone ? `Ph: ${shopPhone}` : ''}${shopPhone && websiteUrl ? ' &nbsp;&bull;&nbsp; ' : ''}${websiteUrl ? `<a href="${safeWebsiteHref}">${websiteLabel}</a>` : ''}</div>` : ''}
        ${gstin ? `<div class="gst-line">GSTIN: ${gstin}</div>` : ''}
    </div>

    <div class="invoice-strip">
        <div class="invoice-strip-left">
            <span class="doc-title">TAX INVOICE</span>
            <span class="doc-bill">#${billNo}</span>
        </div>
        <div class="doc-meta-right">
            <span><strong>Date:</strong> ${formattedDate}</span>
            ${cashierName ? ` &nbsp;&bull;&nbsp; <span><strong>Cashier:</strong> ${cashierName}</span>` : ''}
        </div>
    </div>

    <div class="info-grid">
        <div class="info-col">
            <div class="info-label">Billed To</div>
            <div class="info-value">${customerName}</div>
            ${customerPhone ? `<div class="shop-meta">Ph: ${customerPhone}</div>` : ''}
            ${customerGstin ? `<div class="shop-meta">Customer GSTIN: <strong>${customerGstin}</strong></div>` : ''}
        </div>
        <div class="info-col" style="text-align:right;">
            <div class="info-label">Payment &amp; Supply</div>
            <div class="info-value"><span class="mode-pill">${paymentMethod}</span></div>
            <div class="shop-meta">Place of Supply: ${placeOfSupply}</div>
            ${paidAmount !== null && paidAmount > 0 ? `<div class="shop-meta">Paid: ₹${formatMoney(paidAmount)}${changeAmount && changeAmount > 0 ? ` &bull; Change: ₹${formatMoney(changeAmount)}` : ''}</div>` : ''}
        </div>
    </div>

    <table>
        <thead>
            <tr>
                <th class="col-idx">#</th>
                <th>Item &amp; Description</th>
                <th class="col-center">Qty</th>
                <th class="col-num">Rate</th>
                <th class="col-center">GST</th>
                <th class="col-num">Amount</th>
            </tr>
        </thead>
        <tbody class="items-body">
            ${itemsRowsHtml || '<tr><td colspan="6" style="text-align:center;color:#64748b;">No line items</td></tr>'}
        </tbody>
    </table>

    <div class="summary-grid">
        <div class="tax-box">
            <div class="tax-box-title">GST Tax Breakdown</div>
            <table class="tax-table">
                <thead>
                    <tr>
                        <th>Slab</th>
                        <th class="col-num">Taxable</th>
                        <th class="col-num">CGST</th>
                        <th class="col-num">SGST</th>
                        <th class="col-num">Tax</th>
                    </tr>
                </thead>
                <tbody>
                    ${taxSlabRowsHtml}
                </tbody>
            </table>
            <div class="amount-words">
                <strong>Amount in Words</strong>
                ${amountWords}
            </div>
        </div>

        <div class="totals-wrap">
            <div class="totals-box">
                <div class="totals-rows">
                    <div class="total-row"><span>Gross Subtotal</span><span>₹${formatMoney(payload.subtotal)}</span></div>
                    ${discount > 0 ? `<div class="total-row discount"><span>Discount</span><span>-₹${formatMoney(discount)}</span></div>` : ''}
                    <div class="total-row"><span>Taxable Value</span><span>₹${formatMoney(totalTaxable)}</span></div>
                    <div class="total-row"><span>CGST @ ${halfSlabLabel}%</span><span>₹${formatMoney(cgstTotal)}</span></div>
                    <div class="total-row"><span>SGST @ ${halfSlabLabel}%</span><span>₹${formatMoney(sgstTotal)}</span></div>
                    ${totalRedeemed > 0 ? `
                        <div class="total-row" style="border-top:1px solid #e2e8f0;padding-top:4px;margin-top:3px;font-weight:700;"><span>Invoice Total</span><span>₹${formatMoney(grandTotal)}</span></div>
                        <div class="total-row credit"><span>Less Store Credit (${redeemedCodes || 'Applied'})</span><span>-₹${formatMoney(totalRedeemed)}</span></div>
                    ` : ''}
                </div>
                ${totalRedeemed > 0 ? `
                    <div class="total-bar net-paid"><span>Net Paid</span><span>₹${formatMoney(netPaidAfterCredit)}</span></div>
                ` : `
                    <div class="total-bar"><span>GRAND TOTAL</span><span>₹${formatMoney(grandTotal)}</span></div>
                `}
            </div>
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
            ${websiteUrl ? `<div>Visit us online: <a href="${safeWebsiteHref}">${websiteLabel}</a></div>` : ''}
            <div>This is a computer-generated GST Tax Invoice. Goods once sold will be exchanged only as per store policy with original tag.</div>
        </div>
        ${reviewQrSvg ? `
            <a href="${safeReviewHref}" class="qr-link">
                <div class="qr-caption">
                    <strong>Love your outfit?</strong>
                    Tap or scan to leave a Google Review &rarr;
                </div>
                ${reviewQrSvg}
            </a>
        ` : ''}
    </div>
</body>
</html>`;
}

/**
 * Renders an invoice HTML string to an A5 Portrait PDF Buffer using a hidden Electron BrowserWindow.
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
        width: 559,
        height: 794,
        webPreferences: {
            sandbox: true,
            javascript: false,
        },
    });

    try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const renderPromise = (async () => {
            await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
            await new Promise((r) => setTimeout(r, 150));
            const pdfData = await pdfWindow.webContents.printToPDF({
                pageSize: 'A5',
                printBackground: true,
                preferCSSPageSize: true,
                margins: {
                    marginType: 'none',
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
