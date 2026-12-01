import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { PrismaClient, User } from '@prisma/client';
import { getPublicOrigin } from './oauth';
import { callMcpTool, MCP_TOOLS } from '../services/mcpTools';
import { getCloudManagerOverview } from '../services/managerCloud';

const router = Router();
const prisma = new PrismaClient();

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

interface AuthenticatedMcpContext {
    actor: User;
    scope: string;
}

// Legacy SSE active client streams (for older 2024-11-05 MCP SSE clients)
const sseSessions = new Map<string, { res: Response; auth: AuthenticatedMcpContext; timer: NodeJS.Timeout }>();

function getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET is not configured');
    return secret;
}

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
        : String(req.headers['x-mcp-token'] || req.query.token || '').trim();

    if (!token) return null;

    try {
        const decoded: any = jwt.verify(token, getJwtSecret());
        const userId = String(decoded?.userId || '');
        if (!userId) return null;
        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user || !user.isActive) return null;
        if (user.role !== 'ADMIN' && !user.permViewInsights) return null;

        const scope =
            typeof decoded?.scope === 'string' && decoded.scope.trim()
                ? decoded.scope.trim()
                : 'mcp:read mcp:actions';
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
                    version: '1.1.0',
                },
                instructions:
                    'You are connected to Zain Gents Palace POS (Nileshwar, Kerala) with full read access across sales (calendar date ranges & MoM comparisons), products/stock, bills/returns/exchanges, staff, customers (phone numbers masked to last 4 digits), cash drawer/expenses, inventory movements/audit logs, suppliers/purchases/credit notes, WhatsApp/social queues, and Shop PC sync/pending directives. Never guess numbers — call the relevant tools before advising. Ask the owner before calling queue_price_change_for_shop_pc or queue_stop_item_for_shop_pc, and use get_sync_and_pending_changes / cancel_pending_change to check or undo queued changes.',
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
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: out.text }],
                    structuredContent: out.structured,
                    isError: Boolean(out.isError),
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
                ],
            },
        };
    }

    if (method === 'prompts/get') {
        const name = String(params.name || '');
        const promptMap: Record<string, string> = {
            daily_store_manager:
                'Call get_daily_manager_brief, get_restock_recommendations, get_slow_and_stop_items, and get_store_leaks_and_timing. Give me a clear, simple action plan in plain English with rupee figures for what I should do today.',
            invent_new_store_ideas:
                'Call get_catalogue_and_gaps and get_sales_and_social_summary. Pitch 5 practical new products or store upgrades Zain Gents Palace has NEVER stocked before (for example seasonal rider gear like balaclavas, counter impulse packs, or missing sizes), with trial quantity, budget, and expected selling price.',
            clearance_discount_plan:
                'Call get_slow_and_stop_items and calculate_safe_discount. Tell me exactly which items to discount, how much % off is safe without losing margin, and which items I should stop reordering completely.',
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
        protocol: 'MCP Streamable HTTP',
        status: 'ready',
        user: auth.actor.username,
        tools: MCP_TOOLS.map((t) => t.name),
    });
});

// Streamable HTTP: DELETE /mcp
router.delete('/', async (req: Request, res: Response) => {
    const auth = await authenticateMcpRequest(req);
    if (!auth) {
        return sendUnauthorizedChallenge(req, res);
    }
    res.status(200).json({ closed: true });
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

    const reply = await handleJsonRpcMessage(req.body, req, session.auth);
    if (reply && !session.res.writableEnded) {
        session.res.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
    }
    return res.status(202).end();
});

export default router;
