import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { User } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getPublicOrigin } from './oauth';
import { callMcpTool, MCP_TOOLS } from '../services/mcpTools';
import { getCloudManagerOverview } from '../services/managerCloud';
import { isTokenJtiConsumed, MCP_ACCESS_TYP, requireJwtSecret } from '../lib/security';

const router = Router();

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

interface AuthenticatedMcpContext {
    actor: User;
    scope: string;
}

// Active Streamable HTTP sessions + Legacy SSE active client streams (for 2024-11-05 MCP SSE clients)
const activeMcpSessions = new Map<string, { userId: string; createdAt: number; lastSeenAt: number }>();
const sseSessions = new Map<string, { res: Response; auth: AuthenticatedMcpContext; timer: NodeJS.Timeout }>();

function sendUnauthorizedChallenge(req: Request, res: Response, message = 'Authentication required') {
    const origin = getPublicOrigin(req);
    res.setHeader(
        'WWW-Authenticate',
        `Bearer realm="Zain POS MCP", resource_metadata="${origin}/.well-known/oauth-protected-resource"`
    );
    return res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message },
    });
}

async function authenticateMcpRequest(req: Request): Promise<AuthenticatedMcpContext | null> {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : String(req.headers['x-mcp-token'] || '').trim();

    if (!token) return null;

    try {
        const decoded: any = jwt.verify(token, requireJwtSecret());
        const userId = String(decoded?.userId || '');
        if (!userId) return null;

        // Strictly reject non-MCP tokens (e.g. dashboard_session, mcp_refresh, mcp_auth_code)
        if (decoded?.typ !== MCP_ACCESS_TYP) return null;

        const expectedHost = new URL(getPublicOrigin(req)).host.toLowerCase();
        const audList = Array.isArray(decoded?.aud) ? decoded.aud : [decoded?.aud];
        const audMatches = audList.some((a: unknown) => {
            const val = String(a || '').replace(/\/+$/, '');
            if (!val) return false;
            try {
                const parsed = new URL(val);
                return (
                    parsed.pathname.replace(/\/+$/, '') === '/mcp' &&
                    (parsed.host.toLowerCase() === expectedHost ||
                        (process.env.PUBLIC_API_BASE_URL &&
                            parsed.host.toLowerCase() === new URL(process.env.PUBLIC_API_BASE_URL).host.toLowerCase()))
                );
            } catch {
                return false;
            }
        });
        if (!audMatches) return null;

        if (decoded?.jti && (await isTokenJtiConsumed(prisma, 'access_revoked', String(decoded.jti)))) {
            return null;
        }

        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user || !user.isActive) return null;
        if (user.role !== 'ADMIN' && !user.permViewInsights) return null;

        const currentTokenVersion = Number((user as any).tokenVersion ?? 1);
        const tokenVer = Number(decoded?.tokenVersion);
        if (!Number.isInteger(tokenVer) || tokenVer !== currentTokenVersion) {
            return null;
        }

        const scope =
            typeof decoded?.scope === 'string' && decoded.scope.trim()
                ? decoded.scope.trim()
                : 'mcp:read';
        return { actor: user, scope };
    } catch {
        return null;
    }
}

async function handleJsonRpcMessage(
    msg: any,
    req: Request,
    auth: AuthenticatedMcpContext
): Promise<any | null> {
    if (!msg || typeof msg !== 'object') {
        return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } };
    }

    const id = msg.id !== undefined ? msg.id : null;
    const isNotification = msg.id === undefined;
    const method = String(msg.method || '');
    const params = msg.params || {};

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
        return null; // Notifications receive 202 Accepted with no JSON-RPC body
    }

    if (method === 'ping') {
        return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'initialize') {
        const requested = String(params.protocolVersion || '2025-03-26');
        const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : '2025-03-26';
        return {
            jsonrpc: '2.0',
            id,
            result: {
                protocolVersion,
                capabilities: {
                    tools: { listChanged: false },
                    resources: { subscribe: false, listChanged: false },
                    prompts: { listChanged: false },
                },
                serverInfo: {
                    name: 'zain-pos-store-manager',
                    version: '2.0.0',
                },
                instructions:
                    'You are the Zain AI Retail Manager advisor for Zain Gents Palace (men\'s & boys clothing store in Nileshwar, Kasaragod, Kerala, India). Help the store owner make practical, profit-preserving decisions with plain-language explanations, clear risks, and rupee figures. Always call relevant tools before advising — never invent purchase costs, product-level history for new SKUs, competitor prices, or exact lunar/religious festival dates (mark unverified estimates clearly). Preserve the store\'s intentional "Color" multi-shade audit convention (it is valid data, not an error). Prefer specialized advisory tools (evaluate_purchase_decision, analyze_supplier_quotation, allocate_buying_budget, get_inventory_ageing_and_health, get_management_review, audit_data_confidence_and_mapping) alongside POS lookup tools. Always confirm with the owner before calling queue_price_change_for_shop_pc or queue_stop_item_for_shop_pc, and use get_sync_and_pending_changes / cancel_pending_change to track or undo queued Shop PC directives.',
            },
        };
    }

    if (method === 'tools/list') {
        return {
            jsonrpc: '2.0',
            id,
            result: { tools: MCP_TOOLS },
        };
    }

    if (method === 'tools/call') {
        const toolName = String(params.name || '');
        const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        try {
            const out = await callMcpTool(prisma, auth.actor, auth.scope, toolName, toolArgs);
            const isError = Boolean(out.isError);
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: out.text }],
                    ...(!isError && out.structured !== undefined ? { structuredContent: out.structured } : {}),
                    isError,
                },
            };
        } catch (err: any) {
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: err?.message || 'Tool execution failed' }],
                    isError: true,
                },
            };
        }
    }

    if (method === 'resources/list') {
        return {
            jsonrpc: '2.0',
            id,
            result: {
                resources: [
                    {
                        uri: 'zainpos://store/brief',
                        name: 'Daily Store Manager Snapshot',
                        description: 'Live restock, slow stock, safe discounts, leaks, and new product ideas.',
                        mimeType: 'application/json',
                    },
                ],
            },
        };
    }

    if (method === 'resources/read') {
        const uri = String(params.uri || '');
        if (uri === 'zainpos://store/brief') {
            const overview = await getCloudManagerOverview(prisma, auth.actor);
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    contents: [
                        {
                            uri,
                            mimeType: 'application/json',
                            text: JSON.stringify(overview, null, 2),
                        },
                    ],
                },
            };
        }
        return { jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } };
    }

    if (method === 'prompts/list') {
        return {
            jsonrpc: '2.0',
            id,
            result: {
                prompts: [
                    {
                        name: 'daily_store_manager',
                        description: 'Get today’s complete store plan: what to stock, stop, discount, fix, and new ideas.',
                    },
                    {
                        name: 'invent_new_store_ideas',
                        description: 'Analyze catalogue gaps & WhatsApp requests to suggest brand-new products never stocked before (like balaclavas or seasonal add-ons).',
                    },
                    {
                        name: 'clearance_discount_plan',
                        description: 'Find slow/dead stock and recommend exact safe discount percentages without losing profit.',
                    },
                    {
                        name: 'evaluate_purchase_quote',
                        description: 'Evaluate a supplier quotation or product buy idea using store history, Kerala seasonality, cost confidence, 3 financial scenarios, and an actionable BUY/NEGOTIATE/REJECT verdict.',
                        arguments: [
                            {
                                name: 'productOrQuote',
                                description: 'Optional supplier quote text or product/category name to evaluate',
                                required: false,
                            },
                        ],
                    },
                    {
                        name: 'monthly_business_review',
                        description: 'Generate an owner-friendly weekly or monthly retail review covering sales trajectory, inventory ageing/health, data confidence gaps, and safe buying budget.',
                        arguments: [
                            {
                                name: 'period',
                                description: 'WEEKLY or MONTHLY (defaults to MONTHLY)',
                                required: false,
                            },
                        ],
                    },
                ],
            },
        };
    }

    if (method === 'prompts/get') {
        const name = String(params.name || '');
        const promptArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const productOrQuote = String(promptArgs.productOrQuote || '').trim();
        const reviewPeriod = String(promptArgs.period || 'MONTHLY').toUpperCase() === 'WEEKLY' ? 'WEEKLY' : 'MONTHLY';
        const promptMap: Record<string, string> = {
            daily_store_manager:
                'Call get_daily_manager_brief, get_inventory_ageing_and_health, and get_management_review (period: DAILY). Give me a clear daily action plan in plain English with rupee figures, highlighting urgent risks, restocks, slow stock, and data gaps.',
            invent_new_store_ideas:
                'Call get_catalogue_and_gaps, get_sales_and_social_summary, and evaluate_purchase_decision. Pitch 5 practical new products or store upgrades suitable for Nileshwar & Kasaragod shoppers with trial quantity, budget, Kerala season fit, and expected selling price.',
            clearance_discount_plan:
                'Call get_inventory_ageing_and_health, get_slow_and_stop_items, and calculate_safe_discount. Tell me exactly which items to discount, how much % off is safe without losing margin, and which items I should stop reordering completely.',
            evaluate_purchase_quote: productOrQuote
                ? `Analyze this supplier quote / product proposal using analyze_supplier_quotation and evaluate_purchase_decision for: ${productOrQuote}. Check category history in Nileshwar POS, Kerala weather/season suitability, 3 financial scenarios, negotiation levers, and give a clear BUY / BUY SMALL QUANTITY / NEGOTIATE / REJECT / INVESTIGATE FURTHER verdict.`
                : 'Ask me for the supplier quotation details or product description, then call analyze_supplier_quotation and evaluate_purchase_decision to give a structured BUY / BUY SMALL QUANTITY / NEGOTIATE / REJECT / INVESTIGATE FURTHER verdict with rupee scenarios.',
            monthly_business_review: `Call get_management_review (period: ${reviewPeriod}), get_inventory_ageing_and_health, audit_data_confidence_and_mapping, and allocate_buying_budget. Summarize how Zain Gents Palace performed, which categories carry dead or imbalanced stock, how trustworthy our cost/audit numbers are, and how much money to safely allocate next.`,
        };
        const text = promptMap[name];
        if (!text) {
            return { jsonrpc: '2.0', id, error: { code: -32602, message: `Prompt not found: ${name}` } };
        }
        return {
            jsonrpc: '2.0',
            id,
            result: {
                messages: [{ role: 'user', content: { type: 'text', text } }],
            },
        };
    }

    if (isNotification) return null;
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

// Streamable HTTP: POST /mcp
router.post('/', async (req: Request, res: Response) => {
    const auth = await authenticateMcpRequest(req);
    if (!auth) {
        return sendUnauthorizedChallenge(req, res);
    }

    const incomingSessionId = String(req.headers['mcp-session-id'] || '').trim();
    const sessionId = incomingSessionId || crypto.randomUUID();
    const now = Date.now();
    const existingSession = activeMcpSessions.get(sessionId);
    activeMcpSessions.set(sessionId, {
        userId: auth.actor.id,
        createdAt: existingSession?.createdAt ?? now,
        lastSeenAt: now,
    });
    if (activeMcpSessions.size > 500) {
        const cutoff = now - 2 * 60 * 60 * 1000;
        for (const [sid, meta] of activeMcpSessions.entries()) {
            if (meta.lastSeenAt < cutoff) activeMcpSessions.delete(sid);
        }
    }
    res.setHeader('Mcp-Session-Id', sessionId);

    const payload = req.body;
    if (Array.isArray(payload)) {
        const responses = (
            await Promise.all(payload.map((item) => handleJsonRpcMessage(item, req, auth)))
        ).filter(Boolean);
        if (responses.length === 0) {
            return res.status(202).end();
        }
        return res.status(200).json(responses);
    }

    const response = await handleJsonRpcMessage(payload, req, auth);
    if (response === null) {
        return res.status(202).end();
    }
    return res.status(200).json(response);
});

// Streamable HTTP: GET /mcp (SSE stream or info)
router.get('/', async (req: Request, res: Response) => {
    const auth = await authenticateMcpRequest(req);
    if (!auth) {
        return sendUnauthorizedChallenge(req, res);
    }

    const accept = String(req.headers.accept || '');
    if (accept.includes('text/event-stream')) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        res.write(': connected to Zain POS MCP\n\n');
        const timer = setInterval(() => {
            if (!res.writableEnded) res.write(': ping\n\n');
        }, 20_000);
        req.on('close', () => clearInterval(timer));
        return;
    }

    return res.json({
        name: 'zain-pos-store-manager',
        version: '2.0.0',
        protocol: 'MCP Streamable HTTP',
        status: 'ready',
        user: auth.actor.username,
        activeSessions: activeMcpSessions.size,
        tools: MCP_TOOLS.map((t) => t.name),
    });
});

// Streamable HTTP: DELETE /mcp
router.delete('/', async (req: Request, res: Response) => {
    const auth = await authenticateMcpRequest(req);
    if (!auth) {
        return sendUnauthorizedChallenge(req, res);
    }
    const sessionId = String(req.headers['mcp-session-id'] || '').trim();
    if (sessionId) {
        activeMcpSessions.delete(sessionId);
        const sse = sseSessions.get(sessionId);
        if (sse) {
            clearInterval(sse.timer);
            sseSessions.delete(sessionId);
        }
    }
    res.status(200).json({ closed: true, ...(sessionId ? { sessionId } : {}) });
});

// Legacy SSE Transport (2024-11-05 fallback): GET /mcp/sse + POST /mcp/messages
router.get('/sse', async (req: Request, res: Response) => {
    const auth = await authenticateMcpRequest(req);
    if (!auth) {
        return sendUnauthorizedChallenge(req, res);
    }
    const origin = getPublicOrigin(req);
    const sessionId = crypto.randomUUID();
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(`event: endpoint\ndata: ${origin}/mcp/messages?sessionId=${sessionId}\n\n`);
    const timer = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
    }, 20_000);

    sseSessions.set(sessionId, { res, auth, timer });
    req.on('close', () => {
        clearInterval(timer);
        sseSessions.delete(sessionId);
    });
});

router.post('/messages', async (req: Request, res: Response) => {
    const sessionId = String(req.query.sessionId || '');
    const session = sseSessions.get(sessionId);
    if (!session) {
        const auth = await authenticateMcpRequest(req);
        if (!auth) return sendUnauthorizedChallenge(req, res);
        const reply = await handleJsonRpcMessage(req.body, req, auth);
        return reply ? res.status(200).json(reply) : res.status(202).end();
    }

    const freshUser = await prisma.user.findUnique({ where: { id: session.auth.actor.id } });
    if (!freshUser || !freshUser.isActive || (freshUser.role !== 'ADMIN' && !freshUser.permViewInsights)) {
        clearInterval(session.timer);
        sseSessions.delete(sessionId);
        if (!session.res.writableEnded) {
            session.res.end();
        }
        return sendUnauthorizedChallenge(req, res, 'Session user is no longer active or authorized');
    }
    session.auth = { actor: freshUser, scope: session.auth.scope };

    const reply = await handleJsonRpcMessage(req.body, req, session.auth);
    if (reply && !session.res.writableEnded) {
        session.res.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
    }
    return res.status(202).end();
});

export default router;
