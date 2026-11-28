import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

function resolveFfmpegPath(): string {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const bin = require('ffmpeg-static');
    if (typeof bin !== 'string' || !bin) {
        throw new Error('ffmpeg-static binary is unavailable for Reel generation.');
    }
    return bin;
}

/**
 * Generates an Instagram Reels-ready 9:16 (1080x1920) H.264 + AAC MP4 slideshow from JPEG buffers.
 */
export async function buildReelMp4FromJpegs(
    jpegBuffers: Buffer[],
    secondsPerSlide: number = 2.2
): Promise<Buffer> {
    if (!jpegBuffers.length) {
        throw new Error('At least 1 image is required to build a Reel video.');
    }

    const ffmpegPath = resolveFfmpegPath();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-reel-'));

    try {
        const listLines: string[] = [];
        const slides = jpegBuffers.slice(0, 10);

        slides.forEach((buf, idx) => {
            const imgPath = path.join(tmpDir, `slide_${idx}.jpg`);
            fs.writeFileSync(imgPath, buf);
            const escaped = imgPath.replace(/\\/g, '/').replace(/'/g, "'\\''");
            listLines.push(`file '${escaped}'`);
            listLines.push(`duration ${secondsPerSlide}`);
        });

        // FFmpeg concat demuxer requires repeating the final file without duration
        const lastPath = path.join(tmpDir, `slide_${slides.length - 1}.jpg`).replace(/\\/g, '/').replace(/'/g, "'\\''");
        listLines.push(`file '${lastPath}'`);

        const concatFile = path.join(tmpDir, 'slides.txt');
        fs.writeFileSync(concatFile, listLines.join('\n'), 'utf8');

        const outPath = path.join(tmpDir, 'reel.mp4');
        const totalDuration = Math.max(3, slides.length * secondsPerSlide);

        await execFileAsync(
            ffmpegPath,
            [
                '-y',
                '-f',
                'concat',
                '-safe',
                '0',
                '-i',
                concatFile,
                '-f',
                'lavfi',
                '-i',
                'anullsrc=channel_layout=stereo:sample_rate=44100',
                '-vf',
                'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=#0f172a,setsar=1,format=yuv420p',
                '-t',
                String(totalDuration),
                '-r',
                '30',
                '-c:v',
                'libx264',
                '-preset',
                'veryfast',
                '-c:a',
                'aac',
                '-b:a',
                '128k',
                '-shortest',
                '-movflags',
                '+faststart',
                outPath,
            ],
            { timeout: 45000 }
        );

        return fs.readFileSync(outPath);
    } finally {
        try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
            // ignore cleanup errors
        }
    }
}
