import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { createRateLimiter } from '../middleware/rateLimit';
import {
    assertSafeExternalHttpsUrl,
    consumeSingleUseJti,
    MCP_ACCESS_TYP,
    MCP_AUTH_CODE_TYP,
    MCP_REFRESH_TYP,
    requireJwtSecret,
    revokeTokenJti,
} from '../lib/security';

export const MCP_OAUTH_CLIENT_PREFIX = 'MCP_OAUTH_CLIENT:';
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43,128}$/;
const PKCE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const MAX_DCR_CLIENTS = 150;

const oauthRateLimiter = createRateLimiter({
    name: 'oauth_general',
    windowMs: 15 * 60 * 1000,
    max: 80,
    message: 'Too many OAuth requests. Try again shortly.',
});

const dcrRateLimiter = createRateLimiter({
    name: 'oauth_dcr',
    windowMs: 60 * 60 * 1000,
    max: 15,
    message: 'Too many OAuth client registrations from this IP.',
});

const authorizeLoginLimiter = createRateLimiter({
    name: 'oauth_authorize_login',
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => `${req.ip || 'unknown'}:${String(req.body?.username || '').trim().toLowerCase()}`,
    message: 'Too many OAuth login attempts. Please wait 15 minutes.',
});

export function getPublicOrigin(req: Request): string {
    const configured = String(process.env.PUBLIC_API_BASE_URL || '').trim().replace(/\/+$/, '');
    const hostHeader = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
    const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim()
        .toLowerCase();

    if (hostHeader) {
        const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(hostHeader);
        const proto = isLocal ? (protoHeader === 'https' ? 'https' : 'http') : protoHeader || 'https';
        return `${proto}://${hostHeader}`;
    }
    return configured || 'https://zain-pos-with-web-dashboard.onrender.com';
}

function setConsentSecurityHeaders(res: Response) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
}

function escapeHtml(raw: string): string {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isAllowedRedirectUri(uri: string): boolean {
    try {
        const parsed = new URL(uri);
        const scheme = parsed.protocol.toLowerCase();
        if (['javascript:', 'data:', 'vbscript:', 'file:'].includes(scheme)) return false;
        if (scheme === 'https:') return Boolean(parsed.hostname);
        if (scheme === 'http:') {
            const h = parsed.hostname.toLowerCase();
            return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
        }
        // Native mobile app callback schemes (e.g. claude://, chatgpt://, cursor://)
        return /^[a-z][a-z0-9+.-]*:$/.test(scheme);
    } catch {
        return false;
    }
}

async function resolveOAuthClient(
    clientId: string,
    redirectUri: string
): Promise<{ valid: boolean; clientName: string; reason?: string }> {
    if (!clientId || !isAllowedRedirectUri(redirectUri)) {
        return { valid: false, clientName: 'AI App', reason: 'Invalid client_id or redirect_uri.' };
    }

    // 1. Dynamically Registered Client stored in DB Setting
    const saved = await prisma.setting.findUnique({ where: { key: `${MCP_OAUTH_CLIENT_PREFIX}${clientId}` } });
    if (saved?.value) {
        try {
            const parsed = JSON.parse(saved.value);
            const allowedUris: string[] = Array.isArray(parsed.redirect_uris) ? parsed.redirect_uris : [];
            if (!allowedUris.includes(redirectUri)) {
                return { valid: false, clientName: parsed.client_name || 'AI App', reason: 'Redirect URI mismatch.' };
            }
            return { valid: true, clientName: String(parsed.client_name || 'AI App') };
        } catch {
            return { valid: false, clientName: 'AI App', reason: 'Corrupted client registration.' };
        }
    }

    // 2. Client ID Metadata Document (CIMD: https://... URL as client_id) with SSRF/DNS checks on every hop
    if (clientId.startsWith('https://')) {
        try {
            let currentUrl = clientId;
            let res: globalThis.Response | null = null;
            for (let hop = 0; hop < 3; hop++) {
                await assertSafeExternalHttpsUrl(currentUrl);
                res = await fetch(currentUrl, {
                    redirect: 'manual',
                    signal: AbortSignal.timeout(5000),
                });
                if (res.status >= 300 && res.status < 400) {
                    const loc = res.headers.get('location');
                    if (!loc) break;
                    currentUrl = new URL(loc, currentUrl).toString();
                    continue;
                }
                break;
            }
            if (res && res.status >= 300 && res.status < 400) {
                return { valid: false, clientName: 'AI App', reason: 'Too many redirects on client metadata document.' };
            }
            if (res && res.ok) {
                const u = new URL(currentUrl);
                const doc: any = await res.json();
                const uris: string[] = Array.isArray(doc?.redirect_uris) ? doc.redirect_uris : [];
                if (uris.includes(redirectUri)) {
                    return { valid: true, clientName: String(doc?.client_name || u.hostname) };
                }
                return { valid: false, clientName: String(doc?.client_name || u.hostname), reason: 'Redirect URI not listed in client metadata.' };
            }
        } catch (err: any) {
            if (err?.message && /disallowed|private|metadata|HTTPS/i.test(err.message)) {
                return { valid: false, clientName: 'AI App', reason: err.message };
            }
        }
    }

    return { valid: false, clientName: 'AI App', reason: 'Unknown OAuth client. Re-add the connector so it registers automatically.' };
}

function renderConsentHtml(params: {
    origin: string;
    clientName: string;
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope: string;
    resource: string;
    errorMessage?: string;
    username?: string;
}): string {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Connect AI App · Zain Gents Palace POS</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 20px; display: flex; min-height: 100vh; align-items: center; justify-content: center; }
  .card { width: 100%; max-width: 420px; background: #fff; border: 1px solid #e2e8f0; border-radius: 18px; padding: 24px; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08); }
  .badge { display: inline-block; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; border-radius: 999px; font-size: 11px; font-weight: 700; padding: 4px 10px; margin-bottom: 10px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .sub { font-size: 13px; color: #475569; margin: 0 0 18px; line-height: 1.5; }
  .error { background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; padding: 10px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 14px; }
  label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
  input[type="text"], input[type="password"] { width: 100%; box-sizing: border-box; padding: 11px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 15px; margin-bottom: 14px; }
  .scope-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; font-size: 12px; color: #334155; margin-bottom: 16px; }
  .scope-check { display: flex; gap: 8px; align-items: flex-start; margin-top: 8px; font-size: 12px; }
  button { width: 100%; background: #1d4ed8; color: #fff; border: 0; border-radius: 10px; padding: 12px 16px; font-size: 15px; font-weight: 600; cursor: pointer; }
  button:hover { background: #1e40af; }
  .foot { font-size: 11px; color: #64748b; text-align: center; margin-top: 14px; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">ZAIN GENTS PALACE · MCP STORE CONNECTOR</div>
    <h1>Connect ${escapeHtml(params.clientName)}</h1>
    <p class="sub">Sign in with your Zain POS account so your AI app can read stock, sales, discounts, leaks, and new product opportunities.</p>
    ${params.errorMessage ? `<div class="error">${escapeHtml(params.errorMessage)}</div>` : ''}
    <form method="POST" action="${escapeHtml(params.origin)}/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />

      <label for="username">POS Username</label>
      <input id="username" name="username" type="text" autocomplete="username" required value="${escapeHtml(params.username || '')}" placeholder="e.g. admin" />

      <label for="password">POS Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required placeholder="Enter your password" />

      <div class="scope-box">
        <strong>Permissions granted to ${escapeHtml(params.clientName)}:</strong>
        <div>• Read restock plans, slow items, safe discounts &amp; store ideas (matched to your POS user permissions)</div>
        <label class="scope-check">
          <input type="checkbox" name="allow_actions" value="1" checked />
          <span>Allow queuing safe price updates / stop-item approvals to Shop PC (only when you confirm in chat)</span>
        </label>
      </div>

      <button type="submit">Sign In &amp; Connect AI App</button>
    </form>
    <p class="foot">Every shop approval is logged in Activity Log and requires Shop PC sync.</p>
  </div>
</body>
</html>`;
}

export function mintMcpAccessToken(
    userId: string,
    scope: string,
    origin: string,
    tokenVersion = 1
): string {
    return jwt.sign(
        {
            jti: crypto.randomUUID(),
            userId,
            typ: MCP_ACCESS_TYP,
            scope,
            aud: `${origin}/mcp`,
            tokenVersion,
        },
        requireJwtSecret(),
        { expiresIn: '30d' }
    );
}

export const wellKnownRouter = Router();

const sendProtectedResourceMetadata = (req: Request, res: Response) => {
    const origin = getPublicOrigin(req);
    res.json({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: ['mcp:read', 'mcp:actions'],
        bearer_methods_supported: ['header'],
        resource_name: 'Zain POS AI Store Manager',
    });
};

wellKnownRouter.get('/oauth-protected-resource', sendProtectedResourceMetadata);
wellKnownRouter.get('/oauth-protected-resource/*splat', sendProtectedResourceMetadata);

const sendAuthServerMetadata = (req: Request, res: Response) => {
    const origin = getPublicOrigin(req);
    res.json({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        scopes_supported: ['mcp:read', 'mcp:actions'],
        client_id_metadata_document_supported: true,
    });
};

wellKnownRouter.get('/oauth-authorization-server', sendAuthServerMetadata);
wellKnownRouter.get('/oauth-authorization-server/*splat', sendAuthServerMetadata);
wellKnownRouter.get('/openid-configuration', sendAuthServerMetadata);

export const oauthRouter = Router();
oauthRouter.use(oauthRateLimiter);

// RFC 7591 Dynamic Client Registration
oauthRouter.post('/register', dcrRateLimiter, async (req: Request, res: Response) => {
    try {
        if (typeof (prisma as any).setting?.findMany === 'function') {
            const existingClients = await prisma.setting
                .findMany({ where: { key: { startsWith: MCP_OAUTH_CLIENT_PREFIX } }, select: { key: true } })
                .catch(() => [] as Array<{ key: string }>);
            if (existingClients.length >= MAX_DCR_CLIENTS) {
                return res.status(429).json({
                    error: 'too_many_clients',
                    error_description: 'Maximum registered OAuth clients reached.',
                });
            }
        }
        const body = req.body || {};
        const redirectUris: string[] = Array.isArray(body.redirect_uris)
            ? body.redirect_uris.map(String).filter(isAllowedRedirectUri)
            : [];

        if (redirectUris.length === 0) {
            return res.status(400).json({
                error: 'invalid_redirect_uri',
                error_description: 'At least one valid redirect_uri is required.',
            });
        }

        const clientId = `mcp_${crypto.randomUUID().replace(/-/g, '')}`;
        const clientName = typeof body.client_name === 'string' && body.client_name.trim()
            ? body.client_name.trim().slice(0, 100)
            : 'Phone AI App';
        const grantTypes = Array.isArray(body.grant_types) && body.grant_types.length
            ? body.grant_types.map(String)
            : ['authorization_code', 'refresh_token'];
        const responseTypes = Array.isArray(body.response_types) && body.response_types.length
            ? body.response_types.map(String)
            : ['code'];
        const authMethod = typeof body.token_endpoint_auth_method === 'string'
            ? body.token_endpoint_auth_method
            : 'none';

        const registration = {
            client_id: clientId,
            client_name: clientName,
            redirect_uris: redirectUris,
            grant_types: grantTypes,
            response_types: responseTypes,
            token_endpoint_auth_method: authMethod,
            created_at: Math.floor(Date.now() / 1000),
        };

        await prisma.setting.upsert({
            where: { key: `${MCP_OAUTH_CLIENT_PREFIX}${clientId}` },
            update: { value: JSON.stringify(registration) },
            create: { key: `${MCP_OAUTH_CLIENT_PREFIX}${clientId}`, value: JSON.stringify(registration) },
        });

        return res.status(201).json(registration);
    } catch (err: any) {
        return res.status(500).json({ error: 'server_error', error_description: err?.message || 'Registration failed' });
    }
});

oauthRouter.get('/authorize', async (req: Request, res: Response) => {
    const origin = getPublicOrigin(req);
    const responseType = String(req.query.response_type || '');
    const clientId = String(req.query.client_id || '');
    const redirectUri = String(req.query.redirect_uri || '');
    const state = String(req.query.state || '');
    const codeChallenge = String(req.query.code_challenge || '');
    const codeChallengeMethod = String(req.query.code_challenge_method || 'S256');
    const scope = String(req.query.scope || 'mcp:read mcp:actions');
    const resource = String(req.query.resource || `${origin}/mcp`);

    if (responseType !== 'code') {
        return res.status(400).send('Unsupported response_type; expected "code".');
    }
    if (!PKCE_CHALLENGE_RE.test(codeChallenge) || codeChallengeMethod !== 'S256') {
        return res.status(400).send('Valid PKCE code_challenge with code_challenge_method=S256 is required.');
    }

    const client = await resolveOAuthClient(clientId, redirectUri);
    if (!client.valid) {
        return res.status(400).send(client.reason || 'Invalid OAuth client.');
    }

    setConsentSecurityHeaders(res);
    res.send(
        renderConsentHtml({
            origin,
            clientName: client.clientName,
            clientId,
            redirectUri,
            state,
            codeChallenge,
            codeChallengeMethod,
            scope,
            resource,
        })
    );
});

oauthRouter.post('/authorize', authorizeLoginLimiter, async (req: Request, res: Response) => {
    const origin = getPublicOrigin(req);
    const body = req.body || {};
    const clientId = String(body.client_id || '');
    const redirectUri = String(body.redirect_uri || '');
    const state = String(body.state || '');
    const codeChallenge = String(body.code_challenge || '');
    const codeChallengeMethod = String(body.code_challenge_method || 'S256');
    const requestedScope = String(body.scope || 'mcp:read');
    const resource = String(body.resource || `${origin}/mcp`);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const allowActions = body.allow_actions === '1' || body.allow_actions === 'on';

    const client = await resolveOAuthClient(clientId, redirectUri);
    if (!client.valid || !PKCE_CHALLENGE_RE.test(codeChallenge) || codeChallengeMethod !== 'S256') {
        return res.status(400).send(client.reason || 'Invalid OAuth authorization request.');
    }

    const renderError = (msg: string) => {
        res.status(401);
        setConsentSecurityHeaders(res);
        return res.send(
            renderConsentHtml({
                origin,
                clientName: client.clientName,
                clientId,
                redirectUri,
                state,
                codeChallenge,
                codeChallengeMethod,
                scope: requestedScope,
                resource,
                errorMessage: msg,
                username,
            })
        );
    };

    if (!username || !password) {
        return renderError('Enter your POS username and password.');
    }

    const user = await prisma.user.findFirst({ where: { username, isActive: true } });
    if (!user) {
        return renderError('Invalid username or password.');
    }

    let validPw = false;
    try {
        validPw = await bcrypt.compare(password, user.password);
    } catch {
        validPw = false;
    }
    if (!validPw && user.password === password) {
        validPw = true;
        try {
            const upgradedHash = await bcrypt.hash(password, 10);
            await prisma.user.update({ where: { id: user.id }, data: { password: upgradedHash } });
        } catch {}
    }
    if (!validPw) {
        return renderError('Invalid username or password.');
    }

    if (user.role !== 'ADMIN' && !user.permViewInsights) {
        return renderError('This account does not have AI Store Manager / Insights permission.');
    }

    const canRequestActions = allowActions && (user.role === 'ADMIN' || Boolean(user.permManageProducts));
    const grantedScope = canRequestActions ? 'mcp:read mcp:actions' : 'mcp:read';
    const userTokenVersion = Number((user as any).tokenVersion ?? 1);
    const code = jwt.sign(
        {
            typ: MCP_AUTH_CODE_TYP,
            aud: `${origin}/oauth/token`,
            jti: crypto.randomUUID(),
            userId: user.id,
            tokenVersion: userTokenVersion,
            clientId,
            redirectUri,
            codeChallenge,
            scope: grantedScope,
            resource,
        },
        requireJwtSecret(),
        { expiresIn: '5m' }
    );

    await prisma.auditLog.create({
        data: {
            action: 'MCP_OAUTH_AUTHORIZED',
            details: `Authorized AI app "${client.clientName}" (${grantedScope}) via OAuth`,
            userId: user.id,
        },
    });

    const target = new URL(redirectUri);
    target.searchParams.set('code', code);
    if (state) target.searchParams.set('state', state);
    return res.redirect(302, target.toString());
});

oauthRouter.post('/token', async (req: Request, res: Response) => {
    try {
        const origin = getPublicOrigin(req);
        const body = req.body || {};
        const grantType = String(body.grant_type || '');

        let clientId = String(body.client_id || '');
        const authHeader = String(req.headers.authorization || '');
        if (!clientId && authHeader.startsWith('Basic ')) {
            try {
                const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
                const rawClientId = decoded.split(':')[0] || '';
                try {
                    clientId = decodeURIComponent(rawClientId);
                } catch {
                    clientId = rawClientId;
                }
            } catch {}
        }

        if (grantType === 'authorization_code') {
            const code = String(body.code || '');
            const redirectUri = String(body.redirect_uri || '');
            const codeVerifier = String(body.code_verifier || '');

            if (!code || !codeVerifier || !clientId) {
                return res.status(400).json({
                    error: 'invalid_request',
                    error_description: 'code, code_verifier, and client_id are required.',
                });
            }
            if (!PKCE_VERIFIER_RE.test(codeVerifier)) {
                return res.status(400).json({
                    error: 'invalid_grant',
                    error_description: 'Invalid PKCE code_verifier format.',
                });
            }

            let decoded: any;
            try {
                decoded = jwt.verify(code, requireJwtSecret());
            } catch {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code expired or invalid.' });
            }

            if (decoded?.typ !== MCP_AUTH_CODE_TYP || !decoded?.jti) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid code type.' });
            }
            if (decoded.clientId !== clientId) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Client mismatch.' });
            }
            if (redirectUri && decoded.redirectUri !== redirectUri) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Redirect URI mismatch.' });
            }

            const computedChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
            const expectedBuf = Buffer.from(String(decoded.codeChallenge || ''), 'utf8');
            const actualBuf = Buffer.from(computedChallenge, 'utf8');
            if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed.' });
            }

            const codeExpMs = Number(decoded.exp || 0) * 1000 || Date.now() + 5 * 60_000;
            const consumed = await consumeSingleUseJti(prisma, {
                jti: String(decoded.jti),
                kind: 'auth_code',
                userId: String(decoded.userId || ''),
                expiresAt: new Date(codeExpMs),
            });
            if (!consumed) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code has already been used.' });
            }

            const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
            if (!user || !user.isActive || (user.role !== 'ADMIN' && !user.permViewInsights)) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'User account is unavailable.' });
            }
            const userTokenVersion = Number((user as any).tokenVersion ?? 1);
            if (Number(decoded.tokenVersion ?? 1) !== userTokenVersion) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'User session was reset.' });
            }

            const grantedScope = String(decoded.scope || 'mcp:read');
            const accessToken = mintMcpAccessToken(user.id, grantedScope, origin, userTokenVersion);
            const refreshToken = jwt.sign(
                {
                    jti: crypto.randomUUID(),
                    userId: user.id,
                    typ: MCP_REFRESH_TYP,
                    aud: `${origin}/oauth/token`,
                    clientId: decoded.clientId,
                    tokenVersion: userTokenVersion,
                    scope: grantedScope,
                },
                requireJwtSecret(),
                { expiresIn: '180d' }
            );

            res.setHeader('Cache-Control', 'no-store');
            return res.json({
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: 30 * 24 * 60 * 60,
                refresh_token: refreshToken,
                scope: grantedScope,
            });
        }

        if (grantType === 'refresh_token') {
            const refreshToken = String(body.refresh_token || '');
            let decoded: any;
            try {
                decoded = jwt.verify(refreshToken, requireJwtSecret());
            } catch {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token invalid or expired.' });
            }
            if (decoded?.typ !== MCP_REFRESH_TYP || !decoded.userId || !decoded.jti) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid refresh token.' });
            }
            if (clientId && decoded.clientId && decoded.clientId !== clientId) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Client mismatch.' });
            }

            const refreshExpMs = Number(decoded.exp || 0) * 1000 || Date.now() + 180 * 86_400_000;
            const consumed = await consumeSingleUseJti(prisma, {
                jti: String(decoded.jti),
                kind: 'refresh_token',
                userId: String(decoded.userId),
                expiresAt: new Date(refreshExpMs),
            });
            if (!consumed) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token already rotated or revoked.' });
            }

            const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
            if (!user || !user.isActive || (user.role !== 'ADMIN' && !user.permViewInsights)) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'User account is unavailable.' });
            }
            const userTokenVersion = Number((user as any).tokenVersion ?? 1);
            if (Number(decoded.tokenVersion ?? 1) !== userTokenVersion) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Session has been revoked.' });
            }

            const grantedScope = String(decoded.scope || 'mcp:read');
            const accessToken = mintMcpAccessToken(user.id, grantedScope, origin, userTokenVersion);
            const nextRefresh = jwt.sign(
                {
                    jti: crypto.randomUUID(),
                    userId: user.id,
                    typ: MCP_REFRESH_TYP,
                    aud: `${origin}/oauth/token`,
                    clientId: decoded.clientId,
                    tokenVersion: userTokenVersion,
                    scope: grantedScope,
                },
                requireJwtSecret(),
                { expiresIn: '180d' }
            );
            res.setHeader('Cache-Control', 'no-store');
            return res.json({
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: 30 * 24 * 60 * 60,
                refresh_token: nextRefresh,
                scope: grantedScope,
            });
        }

        return res.status(400).json({ error: 'unsupported_grant_type' });
    } catch (err: any) {
        return res.status(500).json({ error: 'server_error', error_description: err?.message || 'Token error' });
    }
});

// RFC 7009 OAuth 2.0 Token Revocation
oauthRouter.post('/revoke', async (req: Request, res: Response) => {
    const token = String(req.body?.token || '').trim();
    if (!token) {
        return res.status(400).json({ error: 'invalid_request', error_description: 'token is required' });
    }
    try {
        const decoded: any = jwt.verify(token, requireJwtSecret(), { ignoreExpiration: true });
        if (decoded?.jti && decoded?.userId) {
            const expMs = Number(decoded.exp || 0) * 1000 || Date.now() + 30 * 86_400_000;
            if (decoded.typ === MCP_REFRESH_TYP) {
                await consumeSingleUseJti(prisma, {
                    jti: String(decoded.jti),
                    kind: 'refresh_token',
                    userId: String(decoded.userId),
                    expiresAt: new Date(expMs),
                });
            } else if (decoded.typ === MCP_ACCESS_TYP) {
                await revokeTokenJti(prisma, {
                    jti: String(decoded.jti),
                    userId: String(decoded.userId),
                    expiresAt: new Date(expMs),
                });
            }
            await prisma.auditLog
                .create({
                    data: {
                        action: 'MCP_OAUTH_TOKEN_REVOKED',
                        details: `Revoked ${String(decoded.typ || 'token')} (${String(decoded.jti).slice(0, 8)}...)`,
                        userId: String(decoded.userId),
                    },
                })
                .catch(() => undefined);
        }
    } catch {
        // RFC 7009 §2.2: invalid or unknown tokens still respond 200 OK without leaking validity
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ revoked: true });
});
