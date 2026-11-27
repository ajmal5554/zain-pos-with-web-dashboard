import QRCode from 'qrcode';

/**
 * Generates a crisp, thermal-printer-safe inline SVG QR code synchronously.
 * Uses pure black modules on a pure white quiet zone so 203 DPI thermal
 * printers and dark-mode receipt modals render scannable codes offline.
 */
export function generateQrSvg(text: string, sizePx: number = 104): string {
    const trimmed = (text || '').trim();
    if (!trimmed) return '';

    const clampedSize = Math.max(64, Math.min(220, Number.isFinite(sizePx) ? Math.round(sizePx) : 104));
    try {
        const qr = QRCode.create(trimmed, { errorCorrectionLevel: 'M' });
        const count = qr.modules.size;
        const data = qr.modules.data;
        const quietZone = 2;
        const viewBoxSize = count + quietZone * 2;

        const rects: string[] = [];
        for (let row = 0; row < count; row++) {
            let runStart = -1;
            for (let col = 0; col < count; col++) {
                const isDark = Boolean(data[row * count + col]);
                if (isDark && runStart === -1) {
                    runStart = col;
                } else if (!isDark && runStart !== -1) {
                    rects.push(`<rect x="${runStart + quietZone}" y="${row + quietZone}" width="${col - runStart}" height="1"/>`);
                    runStart = -1;
                }
            }
            if (runStart !== -1) {
                rects.push(`<rect x="${runStart + quietZone}" y="${row + quietZone}" width="${count - runStart}" height="1"/>`);
            }
        }

        return `<svg xmlns="http://www.w3.org/2000/svg" width="${clampedSize}" height="${clampedSize}" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges" role="img" aria-label="QR Code" style="display:inline-block;background:#ffffff;"><rect width="${viewBoxSize}" height="${viewBoxSize}" fill="#ffffff"/><g fill="#000000">${rects.join('')}</g></svg>`;
    } catch (error) {
        console.warn('QR code generation failed:', error);
        return '';
    }
}
