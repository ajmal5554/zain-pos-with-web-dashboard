import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export const MCP_OAUTH_CLIENT_PREFIX = 'MCP_OAUTH_CLIENT:';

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

function getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET is not configured');
    return secret;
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

    // 2. Client ID Metadata Document (CIMD: https://... URL as client_id)
    if (clientId.startsWith('https://')) {
        try {
            const u = new URL(clientId);
            const h = u.hostname.toLowerCase();
            if (
                h === 'localhost' ||
                h === '127.0.0.1' ||
                h.startsWith('10.') ||
                h.startsWith('192.168.') ||
                /^172\.(1[6-9]|2\d|3[01])\./.test(h)
            ) {
                return { valid: false, clientName: 'AI App', reason: 'Private client metadata host is not allowed.' };
            }
            const res = await fetch(clientId, { signal: AbortSignal.timeout(5000) });
            if (res.ok) {
                const doc: any = await res.json();
                const uris: string[] = Array.isArray(doc?.redirect_uris) ? doc.redirect_uris : [];
                if (uris.includes(redirectUri)) {
                    return { valid: true, clientName: String(doc?.client_name || u.hostname) };
                }
                return { valid: false, clientName: String(doc?.client_name || u.hostname), reason: 'Redirect URI not listed in client metadata.' };
            }
        } catch {
            // Fall through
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

export function mintMcpAccessToken(userId: string, scope: string, origin: string): string {
    return jwt.sign(
        {
            userId,
            typ: 'mcp_access',
            scope,
            aud: `${origin}/mcp`,
        },
        getJwtSecret(),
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

// RFC 7591 Dynamic Client Registration
oauthRouter.post('/register', async (req: Request, res: Response) => {
    try {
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
    if (!codeChallenge || codeChallengeMethod !== 'S256') {
        return res.status(400).send('PKCE with code_challenge_method=S256 is required.');
    }

    const client = await resolveOAuthClient(clientId, redirectUri);
    if (!client.valid) {
        return res.status(400).send(client.reason || 'Invalid OAuth client.');
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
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

oauthRouter.post('/authorize', async (req: Request, res: Response) => {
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
    if (!client.valid || !codeChallenge || codeChallengeMethod !== 'S256') {
        return res.status(400).send(client.reason || 'Invalid OAuth authorization request.');
    }

    const renderError = (msg: string) => {
        res.status(401);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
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
    }
    if (!validPw) {
        return renderError('Invalid username or password.');
    }

    if (user.role !== 'ADMIN' && !user.permViewInsights) {
        return renderError('This account does not have AI Store Manager / Insights permission.');
    }

    const grantedScope = allowActions ? 'mcp:read mcp:actions' : 'mcp:read';
    const code = jwt.sign(
        {
            typ: 'mcp_auth_code',
            jti: crypto.randomUUID(),
            userId: user.id,
            clientId,
            redirectUri,
            codeChallenge,
            scope: grantedScope,
            resource,
        },
        getJwtSecret(),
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
                clientId = decoded.split(':')[0] || '';
            } catch {}
        }

        if (grantType === 'authorization_code') {
            const code = String(body.code || '');
            const redirectUri = String(body.redirect_uri || '');
            const codeVerifier = String(body.code_verifier || '');

            if (!code || !codeVerifier) {
                return res.status(400).json({ error: 'invalid_request', error_description: 'Missing code or code_verifier.' });
            }

            let decoded: any;
            try {
                decoded = jwt.verify(code, getJwtSecret());
            } catch {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code expired or invalid.' });
            }

            if (decoded?.typ !== 'mcp_auth_code') {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid code type.' });
            }
            if (clientId && decoded.clientId !== clientId) {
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

            const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
            if (!user || !user.isActive) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'User account is unavailable.' });
            }

            const accessToken = mintMcpAccessToken(user.id, decoded.scope || 'mcp:read', origin);
            const refreshToken = jwt.sign(
                { userId: user.id, typ: 'mcp_refresh', scope: decoded.scope || 'mcp:read' },
                getJwtSecret(),
                { expiresIn: '180d' }
            );

            res.setHeader('Cache-Control', 'no-store');
            return res.json({
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: 30 * 24 * 60 * 60,
                refresh_token: refreshToken,
                scope: decoded.scope || 'mcp:read',
            });
        }

        if (grantType === 'refresh_token') {
            const refreshToken = String(body.refresh_token || '');
            let decoded: any;
            try {
                decoded = jwt.verify(refreshToken, getJwtSecret());
            } catch {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token invalid or expired.' });
            }
            if (decoded?.typ !== 'mcp_refresh' || !decoded.userId) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid refresh token.' });
            }
            const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
            if (!user || !user.isActive) {
                return res.status(400).json({ error: 'invalid_grant', error_description: 'User account is unavailable.' });
            }
            const accessToken = mintMcpAccessToken(user.id, decoded.scope || 'mcp:read', origin);
            const nextRefresh = jwt.sign(
                { userId: user.id, typ: 'mcp_refresh', scope: decoded.scope || 'mcp:read' },
                getJwtSecret(),
                { expiresIn: '180d' }
            );
            res.setHeader('Cache-Control', 'no-store');
            return res.json({
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: 30 * 24 * 60 * 60,
                refresh_token: nextRefresh,
                scope: decoded.scope || 'mcp:read',
            });
        }

        return res.status(400).json({ error: 'unsupported_grant_type' });
    } catch (err: any) {
        return res.status(500).json({ error: 'server_error', error_description: err?.message || 'Token error' });
    }
});
