export interface EncodedVoicePayload {
    base64: string;
    mimeType: string;
    filename: string;
    previewUrl: string;
}

export function pickSupportedRecorderMime(): string {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
        return '';
    }
    const preferred = [
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
    ];
    return preferred.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...sub);
    }
    return btoa(binary);
}

function mixToMonoInt16(audioBuffer: AudioBuffer): Int16Array {
    const length = audioBuffer.length;
    const channels = Math.max(1, audioBuffer.numberOfChannels);
    const mono = new Int16Array(length);

    if (channels === 1) {
        const ch0 = audioBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
            const clamped = Math.max(-1, Math.min(1, ch0[i]));
            mono[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        }
        return mono;
    }

    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    for (let i = 0; i < length; i++) {
        const avg = (ch0[i] + ch1[i]) * 0.5;
        const clamped = Math.max(-1, Math.min(1, avg));
        mono[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return mono;
}

async function encodeMonoMp3(samples: Int16Array, sampleRate: number, kbps = 64): Promise<Blob> {
    const lamejs = await import('@breezystack/lamejs');
    const encoder = new lamejs.Mp3Encoder(1, sampleRate, kbps);
    const blockSize = 1152;
    const chunks: Uint8Array[] = [];

    for (let i = 0; i < samples.length; i += blockSize) {
        const slice = samples.subarray(i, Math.min(i + blockSize, samples.length));
        const encoded = encoder.encodeBuffer(slice);
        if (encoded.length > 0) {
            chunks.push(new Uint8Array(encoded));
        }
    }

    const flushed = encoder.flush();
    if (flushed.length > 0) {
        chunks.push(new Uint8Array(flushed));
    }

    const parts = chunks.map((c) => new Uint8Array(c));
    return new Blob(parts, { type: 'audio/mpeg' });
}

/**
 * Converts a recorded browser Blob (e.g. WebM/Opus in Chrome, MP4 in Safari, Ogg in Firefox)
 * into a Meta WhatsApp Cloud API compatible audio payload (`audio/ogg`, `audio/mp4`, or `audio/mpeg`).
 */
export async function prepareVoiceBlobForWhatsApp(blob: Blob): Promise<EncodedVoicePayload> {
    const rawBaseMime = String(blob.type || '').split(';')[0].trim().toLowerCase();

    const directMap: Record<string, { mime: string; ext: string }> = {
        'audio/ogg': { mime: 'audio/ogg', ext: 'ogg' },
        'audio/opus': { mime: 'audio/ogg', ext: 'ogg' },
        'audio/mp4': { mime: 'audio/mp4', ext: 'm4a' },
        'audio/x-m4a': { mime: 'audio/mp4', ext: 'm4a' },
        'audio/m4a': { mime: 'audio/mp4', ext: 'm4a' },
        'audio/mpeg': { mime: 'audio/mpeg', ext: 'mp3' },
        'audio/mp3': { mime: 'audio/mpeg', ext: 'mp3' },
        'audio/aac': { mime: 'audio/aac', ext: 'aac' },
        'audio/amr': { mime: 'audio/amr', ext: 'amr' },
    };

    const direct = directMap[rawBaseMime];
    if (direct) {
        const buf = await blob.arrayBuffer();
        const base64 = arrayBufferToBase64(buf);
        return {
            base64,
            mimeType: direct.mime,
            filename: `voice-note.${direct.ext}`,
            previewUrl: URL.createObjectURL(blob),
        };
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
        throw new Error('This browser cannot encode recorded voice audio.');
    }

    const ctx = new AudioCtx();
    try {
        const rawBuf = await blob.arrayBuffer();
        const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
        const mono = mixToMonoInt16(decoded);
        const mp3Blob = await encodeMonoMp3(mono, decoded.sampleRate, 64);
        const mp3Buf = await mp3Blob.arrayBuffer();
        return {
            base64: arrayBufferToBase64(mp3Buf),
            mimeType: 'audio/mpeg',
            filename: 'voice-note.mp3',
            previewUrl: URL.createObjectURL(mp3Blob),
        };
    } finally {
        await ctx.close().catch(() => {});
    }
}
