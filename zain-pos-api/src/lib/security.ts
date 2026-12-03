import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import type { CorsOptions } from 'cors';

export const DASHBOARD_JWT_TYP = 'dashboard_session';
export const DASHBOARD_JWT_AUD = 'zain-pos-dashboard';
export const MCP_ACCESS_TYP = 'mcp_access';
export const MCP_REFRESH_TYP = 'mcp_refresh';
export const MCP_AUTH_CODE_TYP = 'mcp_auth_code';

let warnedShortJwt = false;

export function requireJwtSecret(): string {
    const secret = String(process.env.JWT_SECRET || '');
    if (!secret) {
        throw new Error('JWT_SECRET is not configured');
    }
    if (process.env.NODE_ENV === 'production') {
        if (secret.length < 8) {
            throw new Error('JWT_SECRET must be at least 8 characters in production');
        }
        if (secret.length < 16 && !warnedShortJwt) {
            warnedShortJwt = true;
            console.warn('SECURITY WARNING: JWT_SECRET is shorter than 16 characters; rotate to a longer secret.');
        }
    }
    return secret;
}

export function validateStartupSecurityConfig(): void {
    if (process.env.NODE_ENV === 'production') {
        requireJwtSecret();
        const rawCors = String(process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || '').trim();
        if (rawCors === '*') {
            console.warn(
                'SECURITY WARNING: CORS_ORIGIN is set to "*". Configure ALLOWED_ORIGINS or CORS_ORIGIN with exact dashboard origin(s).'
            );
        }
    }
}

export function timingSafeEqualString(a: unknown, b: unknown): boolean {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function ipv4ToInt(ip: string): number | null {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    let out = 0;
    for (const p of parts) {
        if (!/^\d+$/.test(p)) return null;
        const n = Number(p);
        if (n < 0 || n > 255) return null;
        out = (out << 8) + n;
    }
    return out >>> 0;
}

function isPrivateIpv4(ip: string): boolean {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const o1 = (n >>> 24) & 0xff;
    const o2 = (n >>> 16) & 0xff;
    if (o1 === 0) return true; // 0.0.0.0/8
    if (o1 === 10) return true; // 10.0.0.0/8
    if (o1 === 100 && o2 >= 64 && o2 <= 127) return true; // 100.64.0.0/10 CGNAT
    if (o1 === 127) return true; // 127.0.0.0/8 loopback
    if (o1 === 169 && o2 === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (o1 === 172 && o2 >= 16 && o2 <= 31) return true; // 172.16.0.0/12
    if (o1 === 192 && o2 === 0 && ((n >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
    if (o1 === 192 && o2 === 168) return true; // 192.168.0.0/16
    if (o1 === 198 && (o2 === 18 || o2 === 19)) return true; // 198.18.0.0/15
    if (o1 >= 224) return true; // multicast & reserved
    return false;
}

export function isPrivateIpAddress(ipRaw: string): boolean {
    const ip = String(ipRaw || '')
        .trim()
        .replace(/^\[|\]$/g, '')
        .split('%')[0]
        .toLowerCase();
    if (!ip) return true;
    const kind = net.isIP(ip);
    if (kind === 4) return isPrivateIpv4(ip);
    if (kind !== 6) return true;

    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
        const mapped = ip.slice(7);
        if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
        const hexParts = mapped.split(':');
        if (hexParts.length === 2) {
            const hi = parseInt(hexParts[0], 16);
            const lo = parseInt(hexParts[1], 16);
            if (Number.isFinite(hi) && Number.isFinite(lo)) {
                const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
                return isPrivateIpv4(v4);
            }
        }
        return true;
    }
    const firstSegment = parseInt(ip.split(':')[0] || '0', 16);
    if ((firstSegment & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((firstSegment & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstSegment & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (ip.startsWith('100::')) return true; // discard prefix
    return false;
}

export async function assertSafeExternalHttpsUrl(rawUrl: string): Promise<URL> {
    const parsed = new URL(rawUrl);
    if (parsed.protocol.toLowerCase() !== 'https:') {
        throw new Error('Only HTTPS external metadata URLs are allowed.');
    }
    if (parsed.username || parsed.password) {
        throw new Error('Embedded URL credentials are not allowed.');
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.arpa')
    ) {
        throw new Error('Private or internal metadata host is not allowed.');
    }
    if (net.isIP(host) && isPrivateIpAddress(host)) {
        throw new Error('Private IP metadata host is not allowed.');
    }
    try {
        const records = await dns.promises.lookup(host, { all: true });
        for (const rec of records) {
            if (isPrivateIpAddress(rec.address)) {
                throw new Error('Metadata host resolves to a disallowed private network address.');
            }
        }
    } catch (err: any) {
        if (err?.message?.includes('disallowed private')) {
            throw err;
        }
    }
    return parsed;
}

const consumedJtiCache = new Map<string, number>();

export async function consumeSingleUseJti(
    prisma: any,
    params: { jti: string; kind: 'auth_code' | 'refresh_token'; userId: string; expiresAt: Date }
): Promise<boolean> {
    const key = `${params.kind}:${params.jti}`;
    if (!params.jti) return false;

    const now = Date.now();
    if (consumedJtiCache.size > 5000) {
        for (const [k, expMs] of consumedJtiCache.entries()) {
            if (expMs < now) consumedJtiCache.delete(k);
        }
    }
    if (consumedJtiCache.has(key)) {
        return false;
    }
    consumedJtiCache.set(key, params.expiresAt.getTime());

    if (prisma?.oAuthTokenJti?.create) {
        try {
            await prisma.oAuthTokenJti.create({
                data: {
                    jti: key,
                    kind: params.kind,
                    userId: params.userId,
                    expiresAt: params.expiresAt,
                },
            });
            return true;
        } catch (err: any) {
            if (err?.code === 'P2002' || /unique/i.test(String(err?.message || ''))) {
                return false;
            }
            // Unexpected mock or DB error: remove in-memory lock only if not unique conflict? Wait: safer fail closed unless DB model missing.
            throw err;
        }
    }

    // Fallback when running minimal mock Prisma clients that only implement setting
    if (prisma?.setting?.findUnique && prisma?.setting?.upsert) {
        const settingKey = `MCP_JTI:${key}`;
        const existing = await prisma.setting.findUnique({ where: { key: settingKey } }).catch(() => null);
        if (existing) return false;
        await prisma.setting
            .upsert({
                where: { key: settingKey },
                update: { value: JSON.stringify({ userId: params.userId, exp: params.expiresAt.toISOString() }) },
                create: { key: settingKey, value: JSON.stringify({ userId: params.userId, exp: params.expiresAt.toISOString() }) },
            })
            .catch(() => undefined);
    }
    return true;
}

export async function isTokenJtiConsumed(
    prisma: any,
    kind: 'auth_code' | 'refresh_token' | 'access_revoked',
    jti?: string | null
): Promise<boolean> {
    if (!jti) return false;
    const key = `${kind}:${jti}`;
    const exp = consumedJtiCache.get(key);
    if (exp !== undefined && exp >= Date.now()) {
        return true;
    }
    if (prisma?.oAuthTokenJti?.findUnique) {
        try {
            const row = await prisma.oAuthTokenJti.findUnique({ where: { jti: key } });
            if (row) {
                consumedJtiCache.set(key, new Date(row.expiresAt).getTime());
                return true;
            }
        } catch {
            // Fall through safely if mock omits findUnique
        }
    }
    if (prisma?.setting?.findUnique) {
        const row = await prisma.setting.findUnique({ where: { key: `MCP_JTI:${key}` } }).catch(() => null);
        if (row) {
            consumedJtiCache.set(key, Date.now() + 30 * 24 * 60 * 60 * 1000);
            return true;
        }
    }
    return false;
}

export async function revokeTokenJti(
    prisma: any,
    params: { jti: string; userId: string; expiresAt: Date }
): Promise<void> {
    const key = `access_revoked:${params.jti}`;
    consumedJtiCache.set(key, params.expiresAt.getTime());
    if (prisma?.oAuthTokenJti?.upsert) {
        await prisma.oAuthTokenJti
            .upsert({
                where: { jti: key },
                update: { expiresAt: params.expiresAt },
                create: {
                    jti: key,
                    kind: 'access_revoked',
                    userId: params.userId,
                    expiresAt: params.expiresAt,
                },
            })
            .catch(() => undefined);
        return;
    }
    if (prisma?.oAuthTokenJti?.create) {
        await prisma.oAuthTokenJti
            .create({
                data: {
                    jti: key,
                    kind: 'access_revoked',
                    userId: params.userId,
                    expiresAt: params.expiresAt,
                },
            })
            .catch(() => undefined);
        return;
    }
    if (prisma?.setting?.upsert) {
        await prisma.setting
            .upsert({
                where: { key: `MCP_JTI:${key}` },
                update: { value: JSON.stringify({ userId: params.userId, exp: params.expiresAt.toISOString() }) },
                create: { key: `MCP_JTI:${key}`, value: JSON.stringify({ userId: params.userId, exp: params.expiresAt.toISOString() }) },
            })
            .catch(() => undefined);
    }
}

export function clearConsumedJtiCacheForTests(): void {
    consumedJtiCache.clear();
}

function maskSecretValue(raw: string): string {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (trimmed.length <= 4) return '****';
    return `${'*'.repeat(Math.min(12, Math.max(4, trimmed.length - 4)))}${trimmed.slice(-4)}`;
}

const SECRET_JSON_FIELDS = new Set([
    'metaAccessToken',
    'verifyToken',
    'appSecret',
    'pageAccessToken',
    'igAccessToken',
    'geminiApiKey',
    'tavilyApiKey',
    'cloudSyncSecret',
    'syncSecret',
    'maintenanceSecret',
    'privateKey',
    'vapidPrivateKey',
    'password',
]);

export function redactSettingRow<T extends { key: string; value: string }>(row: T): T {
    const key = String(row.key || '');
    const value = String(row.value || '');

    if (/^(MCP_OAUTH_CLIENT:|MCP_JTI:)/.test(key)) {
        return { ...row, value: '[INTERNAL_MCP_METADATA]' };
    }

    if (/(SECRET|PASSWORD|API_?KEY|ACCESS_?TOKEN|PRIVATE_?KEY|VERIFY_TOKEN|SYNC_SECRET)/i.test(key)) {
        return { ...row, value: value ? maskSecretValue(value) : '' };
    }

    if (value.trim().startsWith('{')) {
        try {
            const parsed = JSON.parse(value);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                let mutated = false;
                const clone: Record<string, any> = { ...parsed };
                for (const field of Object.keys(clone)) {
                    if (
                        (SECRET_JSON_FIELDS.has(field) || /(secret|password|token|apiKey|privateKey)/i.test(field)) &&
                        typeof clone[field] === 'string' &&
                        clone[field]
                    ) {
                        clone[field] = maskSecretValue(clone[field]);
                        mutated = true;
                    }
                }
                if (mutated) {
                    return { ...row, value: JSON.stringify(clone) };
                }
            }
        } catch {
            // Non-JSON payload
        }
    }

    return row;
}

export function buildCorsOptions(): CorsOptions {
    const raw = String(process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || '').trim();
    const isProd = process.env.NODE_ENV === 'production';

    if (raw === '*') {
        return {
            origin: '*',
            credentials: false,
            allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'x-sync-secret', 'x-mcp-token'],
            exposedHeaders: ['Mcp-Session-Id', 'WWW-Authenticate'],
        };
    }

    const allowList = raw
        ? raw
              .split(',')
              .map((s) => s.trim().replace(/\/+$/, ''))
              .filter((s) => {
                  try {
                      const u = new URL(s);
                      return u.protocol === 'https:' || u.protocol === 'http:';
                  } catch {
                      return false;
                  }
              })
        : [];

    if (allowList.length === 0) {
        const publicOrigin = String(process.env.PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
        if (publicOrigin) allowList.push(publicOrigin);
    }

    return {
        origin(origin, callback) {
            if (!origin) return callback(null, true);
            const normalized = origin.trim().replace(/\/+$/, '');
            if (allowList.includes(normalized)) return callback(null, true);
            if (!isProd) {
                try {
                    const host = new URL(normalized).hostname.toLowerCase();
                    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
                        return callback(null, true);
                    }
                } catch {}
            }
            return callback(new Error(`Origin ${origin} not allowed by CORS policy`), false);
        },
        credentials: true,
        allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'x-sync-secret', 'x-mcp-token'],
        exposedHeaders: ['Mcp-Session-Id', 'WWW-Authenticate'],
    };
}
