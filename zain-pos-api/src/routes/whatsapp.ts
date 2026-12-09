import express from 'express';
import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { authMiddleware, isValidSyncSecret } from '../middleware/auth';
import { requireAnyPermission } from '../lib/rbac';
import { timingSafeEqualString } from '../lib/security';
import { getIO } from '../socket';
import { getShopId } from '../lib/runtime';
import { notificationService } from '../services/notificationService';
import { maskPhone, maskPhonesInText } from '../services/mcpHelpers';
import {
    downloadMetaWhatsAppMedia,
    extractInboundMessageContent,
} from '../services/whatsappMedia';

const router = express.Router();

const WHATSAPP_CONFIG_KEY = 'WHATSAPP_WEBHOOK_CONFIG';
const DEFAULT_VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || 'zain_pos_wa_webhook_2026';

export interface CloudWhatsAppConfig {
    metaPhoneNumberId: string;
    metaAccessToken: string;
    verifyToken: string;
    appSecret?: string;
    autoReplyEnabled: boolean;
    forwardPhone: string;
    autoReplyMessage: string;
    cooldownHours: number;
}

const DEFAULT_AUTO_REPLY_MSG =
    'Thank you for messaging *Zain Gents Palace*! 🙏 Reply right here with your size/stock inquiry or payment screenshot — our team will respond directly in this chat.\n\nFor urgent calls: 📞 +91 90371 06449';

function normalizeWaPhone(phone: string): string {
    const digits = (phone || '').replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    return digits;
}

const META_STATUS_ERROR_HINTS: Record<number, string> = {
    131049: 'Meta Marketing Frequency Limit: Meta blocked this promotional template for this customer right now to maintain ecosystem engagement.',
    131042: 'Meta Billing / Payment Issue: Check your prepaid INR balance or payment method in Meta Business Suite -> Billing & Payments.',
    131053: 'Media Upload / Format Error: Meta could not deliver the attached image. Ensure a clean JPG/PNG under 5MB.',
    131052: 'Media Download Error: Meta could not process the attached media.',
    131026: 'Undeliverable: Recipient phone is not on WhatsApp or cannot receive messages.',
    131047: '24h Customer Care Window Expired: Re-engage using an approved template.',
    132001: 'Template Not Found / Pending: Template does not exist in this language or is not approved.',
    132012: 'Template Parameter Format Mismatch: Variable text did not match Meta template rules.',
};

function formatMetaWebhookError(errObj: any): {
    errorCode: number | null;
    errorTitle: string | null;
    errorDetails: string | null;
    formatted: string | null;
} {
    if (!errObj || typeof errObj !== 'object') {
        return { errorCode: null, errorTitle: null, errorDetails: null, formatted: null };
    }
    const rawCode = Number(errObj.code);
    const errorCode = Number.isFinite(rawCode) && rawCode > 0 ? rawCode : null;
    const errorTitle = String(errObj.title || errObj.message || '').trim() || null;
    const rawDetails = String(errObj.error_data?.details || errObj.message || '').trim() || null;
    const hint = errorCode ? META_STATUS_ERROR_HINTS[errorCode] : undefined;
    const errorDetails = [hint, rawDetails].filter((v, idx, arr) => v && arr.indexOf(v) === idx).join(' — ') || null;
    const formatted =
        errorCode || errorTitle || errorDetails
            ? `${errorCode ? `(#${errorCode}) ` : ''}${errorDetails || errorTitle || 'Meta delivery failure'}`
            : null;
    return { errorCode, errorTitle, errorDetails, formatted };
}

async function getWebhookConfig(): Promise<CloudWhatsAppConfig> {
    const defaults: CloudWhatsAppConfig = {
        metaPhoneNumberId: process.env.META_PHONE_NUMBER_ID || '',
        metaAccessToken: process.env.META_ACCESS_TOKEN || '',
        verifyToken: DEFAULT_VERIFY_TOKEN,
        appSecret: process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || '',
        autoReplyEnabled: true,
        forwardPhone: '919037106449',
        autoReplyMessage: DEFAULT_AUTO_REPLY_MSG,
        cooldownHours: 6,
    };

    try {
        const row = await prisma.setting.findUnique({ where: { key: WHATSAPP_CONFIG_KEY } });
        if (row?.value) {
            const parsed = JSON.parse(row.value);
            return {
                ...defaults,
                ...parsed,
                metaPhoneNumberId: parsed.metaPhoneNumberId || defaults.metaPhoneNumberId,
                metaAccessToken: parsed.metaAccessToken || defaults.metaAccessToken,
                verifyToken: parsed.verifyToken || defaults.verifyToken,
                appSecret: parsed.appSecret || defaults.appSecret,
                autoReplyMessage: parsed.autoReplyMessage || defaults.autoReplyMessage,
            };
        }
    } catch (err) {
        console.warn('Failed to parse WHATSAPP_WEBHOOK_CONFIG:', err);
    }

    return defaults;
}

export function verifyMetaWebhookSignature(
    rawBody: Buffer | string | undefined,
    signatureHeader: string | undefined,
    appSecret: string | undefined
): boolean {
    const secret = String(appSecret || '').trim();
    if (!secret) return false;
    const sig = String(signatureHeader || '').trim();
    if (!sig.startsWith('sha256=')) return false;
    const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
    return timingSafeEqualString(sig.toLowerCase(), expected.toLowerCase());
}

function requireWhatsappPermission(
    check: (actor: any) => boolean,
    errorMessage = 'You do not have permission to access WhatsApp operations'
) {
    return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
        const syncHeader = req.header('x-sync-secret');
        if (syncHeader) {
            if (isValidSyncSecret(syncHeader)) {
                return next();
            }
            return res.status(401).json({ error: 'Invalid sync authentication.' });
        }
        return authMiddleware(req as any, res, async (err?: any) => {
            if (err) return next(err);
            const actor = await requireAnyPermission(req as any, res, check, errorMessage);
            if (!actor) return;
            (req as any).actor = actor;
            return next();
        });
    };
}

const requireInboxAuth = requireWhatsappPermission(
    (u) => Boolean(u.permViewInsights || u.permManageUsers || u.permEditSettings),
    'Missing permission to access WhatsApp Inbox'
);
const requireWhatsappSettingsWrite = requireWhatsappPermission(
    (u) => Boolean(u.permEditSettings),
    'Missing permission: edit settings'
);

async function sendMetaTextMessage(
    phone: string,
    bodyText: string,
    config: CloudWhatsAppConfig
): Promise<{ messageId?: string; error?: string }> {
    if (!config.metaPhoneNumberId || !config.metaAccessToken) {
        return { error: 'Meta credentials not yet synced to cloud server.' };
    }

    const to = normalizeWaPhone(phone);
    const url = `https://graph.facebook.com/v22.0/${config.metaPhoneNumberId}/messages`;

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${config.metaAccessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to,
            type: 'text',
            text: { preview_url: true, body: bodyText },
        }),
    });

    const data: any = await response.json().catch(() => ({}));
    if (!response.ok) {
        const errMsg = data?.error?.message || `Meta API HTTP ${response.status}`;
        return { error: errMsg };
    }

    return { messageId: data?.messages?.[0]?.id };
}

async function uploadMetaMediaBuffer(
    base64Data: string,
    mimeType: string,
    filename: string,
    config: CloudWhatsAppConfig
): Promise<{ mediaId?: string; cleanBase64: string; cleanMime: string; error?: string }> {
    if (!config.metaPhoneNumberId || !config.metaAccessToken) {
        return { cleanBase64: '', cleanMime: 'image/jpeg', error: 'Meta credentials not yet synced to cloud server.' };
    }

    const stripped = String(base64Data || '').replace(/^data:[^;]+;base64,/i, '').trim();
    const cleanMime = String(mimeType || 'image/jpeg').trim() || 'image/jpeg';
    const buf = Buffer.from(stripped, 'base64');
    if (!buf.length) {
        return { cleanBase64: '', cleanMime, error: 'Empty image payload.' };
    }

    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', cleanMime);
    form.append('file', new Blob([buf], { type: cleanMime }), filename || 'poster.jpg');

    const url = `https://graph.facebook.com/v22.0/${config.metaPhoneNumberId}/media`;
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${config.metaAccessToken}`,
        },
        body: form,
    });

    const data: any = await response.json().catch(() => ({}));
    if (!response.ok || !data?.id) {
        const errMsg = data?.error?.message || `Meta Media API HTTP ${response.status}`;
        return { cleanBase64: stripped, cleanMime, error: errMsg };
    }

    return { mediaId: String(data.id), cleanBase64: stripped, cleanMime };
}

async function sendMetaGraphMessage(
    payload: Record<string, any>,
    config: CloudWhatsAppConfig
): Promise<{ messageId?: string; error?: string }> {
    if (!config.metaPhoneNumberId || !config.metaAccessToken) {
        return { error: 'Meta credentials not yet synced to cloud server.' };
    }

    const url = `https://graph.facebook.com/v22.0/${config.metaPhoneNumberId}/messages`;
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${config.metaAccessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });

    const data: any = await response.json().catch(() => ({}));
    if (!response.ok) {
        const errMsg = data?.error?.message || `Meta API HTTP ${response.status}`;
        return { error: errMsg };
    }

    return { messageId: data?.messages?.[0]?.id };
}

async function processWebhookPayload(payload: any): Promise<void> {
    if (payload?.object !== 'whatsapp_business_account') return;

    const config = await getWebhookConfig();
    const entries = Array.isArray(payload.entry) ? payload.entry : [];

    for (const entry of entries) {
        const changes = Array.isArray(entry.changes) ? entry.changes : [];
        for (const change of changes) {
            const value = change?.value || {};
            const contacts = Array.isArray(value.contacts) ? value.contacts : [];
            const messages = Array.isArray(value.messages) ? value.messages : [];
            const statuses = Array.isArray(value.statuses) ? value.statuses : [];

            // Process delivery/read/failed status updates
            for (const st of statuses) {
                if (!st?.id || !st?.status) continue;
                const mappedStatus = String(st.status).toUpperCase();
                const firstErr = Array.isArray(st.errors) && st.errors.length > 0 ? formatMetaWebhookError(st.errors[0]) : null;
                const clearError = ['SENT', 'DELIVERED', 'READ'].includes(mappedStatus);

                await prisma.whatsAppMessage
                    .updateMany({
                        where: { waMessageId: st.id },
                        data: {
                            status: mappedStatus,
                            ...(clearError ? { error: null } : firstErr?.formatted ? { error: firstErr.formatted } : {}),
                        },
                    })
                    .catch(() => { });

                const recipientPhone = normalizeWaPhone(String(st.recipient_id || ''));
                await prisma.whatsAppDispatchStatus
                    .upsert({
                        where: { waMessageId: st.id },
                        create: {
                            waMessageId: st.id,
                            recipientPhone,
                            status: mappedStatus,
                            errorCode: firstErr?.errorCode ?? null,
                            errorTitle: firstErr?.errorTitle ?? null,
                            errorDetails: firstErr?.errorDetails ?? null,
                        },
                        update: {
                            ...(recipientPhone ? { recipientPhone } : {}),
                            status: mappedStatus,
                            errorCode: clearError ? null : firstErr?.errorCode ?? null,
                            errorTitle: clearError ? null : firstErr?.errorTitle ?? null,
                            errorDetails: clearError ? null : firstErr?.errorDetails ?? null,
                        },
                    })
                    .catch((err) => {
                        console.warn('Failed to store WhatsAppDispatchStatus:', err);
                    });

                try {
                    const io = getIO();
                    io.to(`shop_${getShopId()}`).emit('whatsapp:status', {
                        waMessageId: st.id,
                        customerPhone: recipientPhone,
                        status: mappedStatus,
                        errorCode: clearError ? null : firstErr?.errorCode ?? null,
                        errorTitle: clearError ? null : firstErr?.errorTitle ?? null,
                        errorDetails: clearError ? null : firstErr?.errorDetails ?? null,
                    });
                } catch {
                    // Socket server might not have connected clients
                }
            }

            // Process incoming customer messages
            for (const msg of messages) {
                const rawFrom = msg?.from;
                const waMessageId = msg?.id;
                if (!rawFrom || !waMessageId) continue;

                const customerPhone = normalizeWaPhone(rawFrom);
                const profileName = contacts.find((c: any) => c.wa_id === rawFrom)?.profile?.name || null;
                const { type, body, mediaId, mediaMimeType } = extractInboundMessageContent(msg);
                const trimmedUpper = body.trim().toUpperCase();

                const isOptOut = ['STOP', 'UNSUBSCRIBE', 'CANCEL', 'OPT OUT', 'OPTOUT'].includes(trimmedUpper);
                const isOptIn = ['START', 'SUBSCRIBE', 'UNSTOP'].includes(trimmedUpper);

                const existingContact = await prisma.whatsAppContact.findUnique({ where: { phone: customerPhone } });

                // Deduplicate webhook retries by checking waMessageId
                const existingMsg = await prisma.whatsAppMessage.findUnique({ where: { waMessageId } });
                if (existingMsg) continue;

                let downloadedMedia: { base64: string; mimeType: string } | null = null;
                if (mediaId && config.metaAccessToken) {
                    downloadedMedia = await downloadMetaWhatsAppMedia(mediaId, config.metaAccessToken).catch(() => null);
                }

                const now = new Date();
                const createdInbound = await prisma.whatsAppMessage.create({
                    data: {
                        waMessageId,
                        customerPhone,
                        customerName: profileName || existingContact?.name || null,
                        direction: 'INBOUND',
                        type,
                        body,
                        mediaId,
                        mediaMimeType: downloadedMedia?.mimeType || mediaMimeType,
                        mediaBase64: downloadedMedia?.base64 || null,
                        isAutoReply: false,
                        read: false,
                        status: 'DELIVERED',
                    },
                });

                await prisma.whatsAppContact.upsert({
                    where: { phone: customerPhone },
                    create: {
                        phone: customerPhone,
                        name: profileName,
                        lastInboundAt: now,
                        optedOut: isOptOut,
                    },
                    update: {
                        ...(profileName ? { name: profileName } : {}),
                        lastInboundAt: now,
                        ...(isOptOut ? { optedOut: true } : isOptIn ? { optedOut: false } : {}),
                    },
                });

                try {
                    const io = getIO();
                    const inlineSocketMedia =
                        createdInbound.mediaBase64 && createdInbound.mediaBase64.length <= 2 * 1024 * 1024
                            ? `data:${createdInbound.mediaMimeType || 'image/jpeg'};base64,${createdInbound.mediaBase64}`
                            : null;
                    io.to(`shop_${getShopId()}`).emit('whatsapp:inbound', {
                        ...createdInbound,
                        mediaBase64: undefined,
                        mediaDataUrl: inlineSocketMedia,
                    });
                } catch {
                    // Socket server might not have connected clients
                }

                // Dispatch mobile Web Push + in-app bell notification so owner gets alerted immediately
                const senderLabel = createdInbound.customerName
                    ? maskPhonesInText(createdInbound.customerName)
                    : maskPhone(customerPhone) || 'Customer';
                const cleanPreview = maskPhonesInText(String(createdInbound.body || '').replace(/\s+/g, ' ').trim());
                const previewText =
                    cleanPreview.length > 140 ? `${cleanPreview.slice(0, 137)}...` : cleanPreview || 'Sent a message';
                void notificationService
                    .send({
                        shopId: String(getShopId()),
                        type: 'whatsapp_inbound',
                        title: `WhatsApp: ${senderLabel}`,
                        message: previewText,
                        referenceId: createdInbound.id,
                        metadata: {
                            phone: customerPhone,
                            customerName: maskPhonesInText(createdInbound.customerName || '') || null,
                            messageType: type,
                            hasMedia: Boolean(mediaId),
                            route: 'whatsapp-inbox',
                        },
                    })
                    .catch((notifErr) => {
                        console.warn('WhatsApp inbound push notification error:', notifErr);
                    });

                // Trigger Smart Auto-Reply (Option A) if enabled and cooldown has elapsed
                if (config.autoReplyEnabled && !isOptOut) {
                    const cooldownMs = (config.cooldownHours || 6) * 60 * 60 * 1000;
                    const lastAutoMs = existingContact?.lastAutoReplyAt ? new Date(existingContact.lastAutoReplyAt).getTime() : 0;
                    const shouldSendAutoReply = !lastAutoMs || Date.now() - lastAutoMs > cooldownMs;

                    if (shouldSendAutoReply) {
                        const autoReplyRes = await sendMetaTextMessage(customerPhone, config.autoReplyMessage, config);
                        if (!autoReplyRes.error) {
                            await prisma.whatsAppContact.update({
                                where: { phone: customerPhone },
                                data: { lastAutoReplyAt: new Date() },
                            });

                            await prisma.whatsAppMessage.create({
                                data: {
                                    waMessageId: autoReplyRes.messageId || `auto-${Date.now()}`,
                                    customerPhone,
                                    customerName: profileName || existingContact?.name || null,
                                    direction: 'OUTBOUND',
                                    type: 'text',
                                    body: config.autoReplyMessage,
                                    isAutoReply: true,
                                    read: true,
                                    status: 'SENT',
                                },
                            });
                        } else {
                            console.warn('Auto-reply failed:', autoReplyRes.error);
                        }
                    }
                }
            }
        }
    }
}

// =========================================================================
// PUBLIC META WEBHOOK ENDPOINTS (Verified by Token)
// =========================================================================

router.get('/webhook', async (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    const config = await getWebhookConfig();
    if (mode === 'subscribe' && timingSafeEqualString(String(token || ''), config.verifyToken)) {
        console.log('✅ WhatsApp Webhook verified successfully by Meta!');
        return res.status(200).type('text/plain').send(String(challenge || ''));
    }

    console.warn('❌ WhatsApp Webhook verification failed.');
    return res.sendStatus(403);
});

router.post('/webhook', async (req, res) => {
    try {
        const config = await getWebhookConfig();
        const appSecret = (
            process.env.META_APP_SECRET ||
            process.env.WHATSAPP_APP_SECRET ||
            config.appSecret ||
            ''
        ).trim();
        if (appSecret || process.env.REQUIRE_META_WEBHOOK_SIGNATURE === '1') {
            const rawBody = (req as any).rawBody ?? JSON.stringify(req.body ?? {});
            const signature = req.header('x-hub-signature-256');
            if (!verifyMetaWebhookSignature(rawBody, signature, appSecret)) {
                console.warn('❌ Rejected WhatsApp webhook: invalid or missing X-Hub-Signature-256.');
                return res.status(401).json({ error: 'Invalid webhook signature' });
            }
        }
    } catch (err) {
        console.error('WhatsApp webhook verification error:', err);
        return res.sendStatus(500);
    }

    // Always acknowledge receipt immediately within Meta's timeout window
    res.sendStatus(200);

    Promise.resolve()
        .then(() => processWebhookPayload(req.body))
        .catch((err) => {
            console.error('Error processing WhatsApp webhook payload:', err);
        });
});

// =========================================================================
// AUTHENTICATED POS & DASHBOARD INBOX ENDPOINTS
// =========================================================================

router.get('/config', requireInboxAuth, async (_req, res) => {
    try {
        const config = await getWebhookConfig();
        res.json({
            success: true,
            data: {
                metaPhoneNumberId: config.metaPhoneNumberId,
                hasAccessToken: Boolean(config.metaAccessToken),
                hasAppSecret: Boolean(config.appSecret),
                verifyToken: config.verifyToken,
                autoReplyEnabled: config.autoReplyEnabled,
                forwardPhone: config.forwardPhone,
                autoReplyMessage: config.autoReplyMessage,
                cooldownHours: config.cooldownHours,
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/config', requireWhatsappSettingsWrite, async (req, res) => {
    try {
        const current = await getWebhookConfig();
        const body = req.body || {};

        const updated: CloudWhatsAppConfig = {
            metaPhoneNumberId: body.metaPhoneNumberId ?? current.metaPhoneNumberId,
            metaAccessToken: body.metaAccessToken ?? current.metaAccessToken,
            verifyToken: body.verifyToken ?? current.verifyToken,
            appSecret: body.appSecret ?? current.appSecret,
            autoReplyEnabled: typeof body.autoReplyEnabled === 'boolean' ? body.autoReplyEnabled : current.autoReplyEnabled,
            forwardPhone: body.forwardPhone ?? current.forwardPhone,
            autoReplyMessage: body.autoReplyMessage ?? current.autoReplyMessage,
            cooldownHours: typeof body.cooldownHours === 'number' ? body.cooldownHours : current.cooldownHours,
        };

        await prisma.setting.upsert({
            where: { key: WHATSAPP_CONFIG_KEY },
            create: { key: WHATSAPP_CONFIG_KEY, value: JSON.stringify(updated) },
            update: { value: JSON.stringify(updated) },
        });

        res.json({
            success: true,
            data: {
                metaPhoneNumberId: updated.metaPhoneNumberId,
                hasAccessToken: Boolean(updated.metaAccessToken),
                hasAppSecret: Boolean(updated.appSecret),
                verifyToken: updated.verifyToken,
                autoReplyEnabled: updated.autoReplyEnabled,
                forwardPhone: updated.forwardPhone,
                autoReplyMessage: updated.autoReplyMessage,
                cooldownHours: updated.cooldownHours,
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/conversations', requireInboxAuth, async (_req, res) => {
    try {
        const [contacts, recentMessages] = await Promise.all([
            prisma.whatsAppContact.findMany({ orderBy: { updatedAt: 'desc' } }),
            prisma.whatsAppMessage.findMany({
                orderBy: { createdAt: 'desc' },
                take: 500,
                select: {
                    id: true,
                    customerPhone: true,
                    customerName: true,
                    direction: true,
                    type: true,
                    body: true,
                    read: true,
                    createdAt: true,
                },
            }),
        ]);

        const contactMap = new Map<string, any>();
        for (const c of contacts) {
            contactMap.set(c.phone, c);
        }

        const threadMap = new Map<string, any>();
        for (const msg of recentMessages) {
            const phone = msg.customerPhone;
            if (!threadMap.has(phone)) {
                const contact = contactMap.get(phone);
                const lastInboundMs = contact?.lastInboundAt ? new Date(contact.lastInboundAt).getTime() : 0;
                const windowOpen = lastInboundMs > 0 && Date.now() - lastInboundMs < 24 * 60 * 60 * 1000;

                threadMap.set(phone, {
                    phone,
                    name: contact?.name || msg.customerName || phone,
                    lastMessage: msg.body,
                    lastDirection: msg.direction,
                    lastMessageAt: msg.createdAt,
                    lastInboundAt: contact?.lastInboundAt || null,
                    windowOpen,
                    optedOut: Boolean(contact?.optedOut),
                    unreadCount: 0,
                });
            }

            if (msg.direction === 'INBOUND' && !msg.read) {
                const thread = threadMap.get(phone);
                thread.unreadCount += 1;
            }
        }

        res.json({
            success: true,
            data: Array.from(threadMap.values()),
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/messages/:phone', requireInboxAuth, async (req, res) => {
    try {
        const phone = normalizeWaPhone(String(req.params.phone || ''));
        const rawMessages = await prisma.whatsAppMessage.findMany({
            where: { customerPhone: phone },
            orderBy: { createdAt: 'asc' },
            take: 200,
        });

        const missingMediaMsgs = rawMessages.filter((m) => m.mediaId && !m.mediaBase64);
        if (missingMediaMsgs.length > 0) {
            const config = await getWebhookConfig();
            if (config.metaAccessToken) {
                await Promise.all(
                    missingMediaMsgs.slice(0, 5).map(async (m) => {
                        const dl = await downloadMetaWhatsAppMedia(m.mediaId!, config.metaAccessToken).catch(() => null);
                        if (dl?.base64) {
                            m.mediaBase64 = dl.base64;
                            m.mediaMimeType = dl.mimeType;
                            await prisma.whatsAppMessage
                                .update({
                                    where: { id: m.id },
                                    data: { mediaBase64: dl.base64, mediaMimeType: dl.mimeType },
                                })
                                .catch(() => { });
                        }
                    })
                );
            }
        }

        const messages = rawMessages.map((m) => ({
            id: m.id,
            waMessageId: m.waMessageId,
            customerPhone: m.customerPhone,
            customerName: m.customerName,
            direction: m.direction,
            type: m.type,
            body: m.body,
            mediaId: m.mediaId,
            mediaMimeType: m.mediaMimeType,
            mediaDataUrl: m.mediaBase64
                ? `data:${m.mediaMimeType || 'image/jpeg'};base64,${m.mediaBase64}`
                : null,
            isAutoReply: m.isAutoReply,
            read: m.read,
            status: m.status,
            error: m.error,
            createdAt: m.createdAt,
        }));

        const contact = await prisma.whatsAppContact.findUnique({ where: { phone } });
        const lastInboundMs = contact?.lastInboundAt ? new Date(contact.lastInboundAt).getTime() : 0;
        const windowOpen = lastInboundMs > 0 && Date.now() - lastInboundMs < 24 * 60 * 60 * 1000;

        res.json({
            success: true,
            data: {
                messages,
                contact,
                windowOpen,
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/media/:messageId', requireInboxAuth, async (req, res) => {
    try {
        const msg = await prisma.whatsAppMessage.findUnique({
            where: { id: String(req.params.messageId || '') },
            select: { id: true, mediaId: true, mediaMimeType: true, mediaBase64: true },
        });
        if (!msg) return res.status(404).send('Message not found');

        let base64 = msg.mediaBase64;
        let mimeType = msg.mediaMimeType || 'image/jpeg';

        if (!base64 && msg.mediaId) {
            const config = await getWebhookConfig();
            if (config.metaAccessToken) {
                const dl = await downloadMetaWhatsAppMedia(msg.mediaId, config.metaAccessToken).catch(() => null);
                if (dl?.base64) {
                    base64 = dl.base64;
                    mimeType = dl.mimeType;
                    await prisma.whatsAppMessage
                        .update({ where: { id: msg.id }, data: { mediaBase64: base64, mediaMimeType: mimeType } })
                        .catch(() => { });
                }
            }
        }

        if (!base64) return res.status(404).send('Media unavailable');
        const buf = Buffer.from(base64, 'base64');
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.send(buf);
    } catch (err: any) {
        res.status(500).send(err.message || 'Failed to load WhatsApp media');
    }
});

router.post('/mark-read/:phone', requireInboxAuth, async (req, res) => {
    try {
        const phone = normalizeWaPhone(String(req.params.phone || ''));
        await prisma.whatsAppMessage.updateMany({
            where: { customerPhone: phone, direction: 'INBOUND', read: false },
            data: { read: true },
        });
        res.json({ success: true });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/reply', requireInboxAuth, async (req, res) => {
    try {
        const { phone, text } = req.body || {};
        if (!phone || !text || !String(text).trim()) {
            return res.status(400).json({ success: false, error: 'Phone and message text are required.' });
        }

        const normalizedPhone = normalizeWaPhone(String(phone));
        const config = await getWebhookConfig();
        const contact = await prisma.whatsAppContact.findUnique({ where: { phone: normalizedPhone } });

        const lastInboundMs = contact?.lastInboundAt ? new Date(contact.lastInboundAt).getTime() : 0;
        const windowOpen = lastInboundMs > 0 && Date.now() - lastInboundMs < 24 * 60 * 60 * 1000;

        if (!windowOpen) {
            return res.status(400).json({
                success: false,
                error: '24-hour customer reply window has expired. Meta only allows free-form replies within 24 hours of a customer message.',
            });
        }

        const sendRes = await sendMetaTextMessage(normalizedPhone, String(text).trim(), config);
        if (sendRes.error) {
            return res.status(502).json({ success: false, error: sendRes.error });
        }

        const saved = await prisma.whatsAppMessage.create({
            data: {
                waMessageId: sendRes.messageId || `out-${Date.now()}`,
                customerPhone: normalizedPhone,
                customerName: contact?.name || null,
                direction: 'OUTBOUND',
                type: 'text',
                body: String(text).trim(),
                isAutoReply: false,
                read: true,
                status: 'SENT',
            },
        });

        // Mark inbound messages read upon manual reply
        await prisma.whatsAppMessage.updateMany({
            where: { customerPhone: normalizedPhone, direction: 'INBOUND', read: false },
            data: { read: true },
        });

        try {
            const io = getIO();
            io.to(`shop_${getShopId()}`).emit('whatsapp:status', {
                waMessageId: saved.waMessageId,
                customerPhone: normalizedPhone,
                status: 'SENT',
            });
        } catch {
            // Ignore socket errors
        }

        res.json({ success: true, data: saved });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/reply-media', requireInboxAuth, async (req, res) => {
    try {
        const { phone, mode, caption, images } = req.body || {};
        const rawImages: any[] = Array.isArray(images) ? images : [];
        if (!phone || rawImages.length === 0) {
            return res.status(400).json({ success: false, error: 'Phone and at least one image are required.' });
        }
        if (rawImages.length > 10) {
            return res.status(400).json({ success: false, error: 'Maximum 10 images can be sent in one batch.' });
        }

        const normalizedPhone = normalizeWaPhone(String(phone));
        const config = await getWebhookConfig();
        const contact = await prisma.whatsAppContact.findUnique({ where: { phone: normalizedPhone } });

        const lastInboundMs = contact?.lastInboundAt ? new Date(contact.lastInboundAt).getTime() : 0;
        const windowOpen = lastInboundMs > 0 && Date.now() - lastInboundMs < 24 * 60 * 60 * 1000;
        if (!windowOpen) {
            return res.status(400).json({
                success: false,
                error: '24-hour customer reply window has expired. Meta only allows free-form images/carousels within 24 hours of a customer message.',
            });
        }

        const uploaded: Array<{ mediaId: string; cleanBase64: string; cleanMime: string; caption: string }> = [];
        for (let idx = 0; idx < rawImages.length; idx++) {
            const img = rawImages[idx] || {};
            const up = await uploadMetaMediaBuffer(
                String(img.base64 || ''),
                String(img.mimeType || 'image/jpeg'),
                String(img.filename || `poster-${idx + 1}.jpg`),
                config
            );
            if (up.error || !up.mediaId) {
                return res.status(502).json({ success: false, error: up.error || 'Failed to upload media to Meta.' });
            }
            uploaded.push({
                mediaId: up.mediaId,
                cleanBase64: up.cleanBase64,
                cleanMime: up.cleanMime,
                caption: String(img.caption || '').trim(),
            });
        }

        const wantCarousel = String(mode || '').toUpperCase() === 'CAROUSEL' && uploaded.length >= 2;
        const savedMessages: any[] = [];
        const introText = String(caption || '').trim() || 'Shared from *Zain Gents Palace* — swipe to view all styles 👇';

        if (wantCarousel) {
            const ctaBasePhone = '919778404804';
            const sendRes = await sendMetaGraphMessage(
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to: normalizedPhone,
                    type: 'interactive',
                    interactive: {
                        type: 'carousel',
                        body: { text: introText.slice(0, 1024) },
                        action: {
                            cards: uploaded.map((item, idx) => {
                                const cardBody = (item.caption || `Style ${idx + 1} — Zain Gents Palace`).slice(0, 160);
                                const prefill = encodeURIComponent(`Hi Zain Gents Palace, I'm interested in: ${cardBody}`);
                                return {
                                    card_index: idx,
                                    type: 'cta_url',
                                    header: {
                                        type: 'image',
                                        image: { id: item.mediaId },
                                    },
                                    body: { text: cardBody },
                                    action: {
                                        name: 'cta_url',
                                        parameters: {
                                            display_text: 'Enquire on Chat',
                                            url: `https://wa.me/${ctaBasePhone}?text=${prefill}`,
                                        },
                                    },
                                };
                            }),
                        },
                    },
                },
                config
            );

            if (sendRes.error) {
                return res.status(502).json({ success: false, error: sendRes.error });
            }

            const wamid = sendRes.messageId || `out-carousel-${Date.now()}`;
            const saved = await prisma.whatsAppMessage.create({
                data: {
                    waMessageId: wamid,
                    customerPhone: normalizedPhone,
                    customerName: contact?.name || null,
                    direction: 'OUTBOUND',
                    type: 'carousel',
                    body: `[Carousel: ${uploaded.length} photos] ${introText}`,
                    mediaId: uploaded[0].mediaId,
                    mediaMimeType: uploaded[0].cleanMime,
                    mediaBase64: uploaded[0].cleanBase64,
                    isAutoReply: false,
                    read: true,
                    status: 'SENT',
                },
            });

            await prisma.whatsAppDispatchStatus
                .upsert({
                    where: { waMessageId: wamid },
                    create: {
                        waMessageId: wamid,
                        recipientPhone: normalizedPhone,
                        campaignName: 'WA Inbox Carousel',
                        templateName: '24h_interactive_carousel',
                        status: 'SENT',
                    },
                    update: {
                        campaignName: 'WA Inbox Carousel',
                        templateName: '24h_interactive_carousel',
                    },
                })
                .catch(() => {});

            savedMessages.push({
                ...saved,
                mediaBase64: undefined,
                mediaDataUrl: `data:${uploaded[0].cleanMime};base64,${uploaded[0].cleanBase64}`,
            });
        } else {
            for (let idx = 0; idx < uploaded.length; idx++) {
                const item = uploaded[idx];
                const effectiveCaption = item.caption || (idx === 0 ? String(caption || '').trim() : '');
                const sendRes = await sendMetaGraphMessage(
                    {
                        messaging_product: 'whatsapp',
                        recipient_type: 'individual',
                        to: normalizedPhone,
                        type: 'image',
                        image: {
                            id: item.mediaId,
                            ...(effectiveCaption ? { caption: effectiveCaption.slice(0, 1024) } : {}),
                        },
                    },
                    config
                );

                if (sendRes.error) {
                    return res.status(502).json({
                        success: false,
                        error: `Sent ${savedMessages.length}/${uploaded.length} images before error: ${sendRes.error}`,
                        data: savedMessages,
                    });
                }

                const wamid = sendRes.messageId || `out-img-${Date.now()}-${idx}`;
                const saved = await prisma.whatsAppMessage.create({
                    data: {
                        waMessageId: wamid,
                        customerPhone: normalizedPhone,
                        customerName: contact?.name || null,
                        direction: 'OUTBOUND',
                        type: 'image',
                        body: effectiveCaption || 'Photo attachment',
                        mediaId: item.mediaId,
                        mediaMimeType: item.cleanMime,
                        mediaBase64: item.cleanBase64,
                        isAutoReply: false,
                        read: true,
                        status: 'SENT',
                    },
                });

                await prisma.whatsAppDispatchStatus
                    .upsert({
                        where: { waMessageId: wamid },
                        create: {
                            waMessageId: wamid,
                            recipientPhone: normalizedPhone,
                            campaignName: 'WA Inbox Photo',
                            templateName: '24h_image_attachment',
                            status: 'SENT',
                        },
                        update: {
                            campaignName: 'WA Inbox Photo',
                            templateName: '24h_image_attachment',
                        },
                    })
                    .catch(() => {});

                savedMessages.push({
                    ...saved,
                    mediaBase64: undefined,
                    mediaDataUrl: `data:${item.cleanMime};base64,${item.cleanBase64}`,
                });
            }
        }

        await prisma.whatsAppMessage.updateMany({
            where: { customerPhone: normalizedPhone, direction: 'INBOUND', read: false },
            data: { read: true },
        });

        try {
            const io = getIO();
            for (const msg of savedMessages) {
                io.to(`shop_${getShopId()}`).emit('whatsapp:status', {
                    waMessageId: msg.waMessageId,
                    customerPhone: normalizedPhone,
                    status: 'SENT',
                });
            }
        } catch {
            // Socket optional
        }

        res.json({ success: true, data: savedMessages });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

function normalizeMetaAudioMime(rawMime: string): { mime: string; ext: string } {
    const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
    if (base === 'audio/ogg' || base === 'audio/opus') {
        return { mime: 'audio/ogg', ext: 'ogg' };
    }
    if (base === 'audio/mp4' || base === 'audio/x-m4a' || base === 'audio/m4a') {
        return { mime: 'audio/mp4', ext: 'm4a' };
    }
    if (base === 'audio/aac') {
        return { mime: 'audio/aac', ext: 'aac' };
    }
    if (base === 'audio/amr') {
        return { mime: 'audio/amr', ext: 'amr' };
    }
    return { mime: 'audio/mpeg', ext: 'mp3' };
}

router.post('/reply-audio', requireInboxAuth, async (req, res) => {
    try {
        const { phone, base64, mimeType, filename, durationSeconds } = req.body || {};
        if (!phone || !base64) {
            return res.status(400).json({ success: false, error: 'Phone and audio recording data are required.' });
        }

        const normalizedPhone = normalizeWaPhone(String(phone));
        const config = await getWebhookConfig();
        const contact = await prisma.whatsAppContact.findUnique({ where: { phone: normalizedPhone } });

        const lastInboundMs = contact?.lastInboundAt ? new Date(contact.lastInboundAt).getTime() : 0;
        const windowOpen = lastInboundMs > 0 && Date.now() - lastInboundMs < 24 * 60 * 60 * 1000;
        if (!windowOpen) {
            return res.status(400).json({
                success: false,
                error: '24-hour customer reply window has expired. Meta only allows free-form voice replies within 24 hours of a customer message.',
            });
        }

        const { mime, ext } = normalizeMetaAudioMime(String(mimeType || 'audio/mpeg'));
        const safeFilename = String(filename || `voice-note.${ext}`);
        const up = await uploadMetaMediaBuffer(String(base64), mime, safeFilename, config);
        if (up.error || !up.mediaId) {
            return res.status(502).json({ success: false, error: up.error || 'Failed to upload voice message to Meta.' });
        }

        const sendRes = await sendMetaGraphMessage(
            {
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: normalizedPhone,
                type: 'audio',
                audio: { id: up.mediaId },
            },
            config
        );

        if (sendRes.error) {
            return res.status(502).json({ success: false, error: sendRes.error });
        }

        const secs = Math.max(0, Math.round(Number(durationSeconds) || 0));
        const durationLabel = secs > 0 ? ` (${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')})` : '';
        const wamid = sendRes.messageId || `out-audio-${Date.now()}`;

        const saved = await prisma.whatsAppMessage.create({
            data: {
                waMessageId: wamid,
                customerPhone: normalizedPhone,
                customerName: contact?.name || null,
                direction: 'OUTBOUND',
                type: 'audio',
                body: `Voice message${durationLabel}`,
                mediaId: up.mediaId,
                mediaMimeType: mime,
                mediaBase64: up.cleanBase64,
                isAutoReply: false,
                read: true,
                status: 'SENT',
            },
        });

        await prisma.whatsAppDispatchStatus
            .upsert({
                where: { waMessageId: wamid },
                create: {
                    waMessageId: wamid,
                    recipientPhone: normalizedPhone,
                    campaignName: 'WA Inbox Voice Note',
                    templateName: '24h_voice_message',
                    status: 'SENT',
                },
                update: {
                    campaignName: 'WA Inbox Voice Note',
                    templateName: '24h_voice_message',
                },
            })
            .catch(() => {});

        await prisma.whatsAppMessage.updateMany({
            where: { customerPhone: normalizedPhone, direction: 'INBOUND', read: false },
            data: { read: true },
        });

        try {
            const io = getIO();
            io.to(`shop_${getShopId()}`).emit('whatsapp:status', {
                waMessageId: wamid,
                customerPhone: normalizedPhone,
                status: 'SENT',
            });
        } catch {
            // Socket optional
        }

        res.json({
            success: true,
            data: {
                ...saved,
                mediaBase64: undefined,
                mediaDataUrl: `data:${mime};base64,${up.cleanBase64}`,
            },
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/dispatches/register', requireInboxAuth, async (req, res) => {
    try {
        const items = Array.isArray(req.body?.items) ? req.body.items : [];
        let registered = 0;

        for (const item of items) {
            const waMessageId = String(item?.waMessageId || '').trim();
            if (!waMessageId) continue;

            const recipientPhone = normalizeWaPhone(String(item?.recipientPhone || ''));
            const campaignName = item?.campaignName ? String(item.campaignName) : null;
            const templateName = item?.templateName ? String(item.templateName) : null;

            await prisma.whatsAppDispatchStatus.upsert({
                where: { waMessageId },
                create: {
                    waMessageId,
                    recipientPhone,
                    campaignName,
                    templateName,
                    status: 'ACCEPTED',
                },
                update: {
                    ...(recipientPhone ? { recipientPhone } : {}),
                    ...(campaignName ? { campaignName } : {}),
                    ...(templateName ? { templateName } : {}),
                },
            });
            registered += 1;
        }

        res.json({ success: true, registered });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/dispatches/statuses', requireInboxAuth, async (req, res) => {
    try {
        const waMessageIds: string[] = Array.isArray(req.body?.waMessageIds)
            ? req.body.waMessageIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
            : [];
        const limit = Math.min(Math.max(Number(req.body?.limit) || 100, 1), 300);

        const rows = await prisma.whatsAppDispatchStatus.findMany({
            ...(waMessageIds.length > 0 ? { where: { waMessageId: { in: waMessageIds } } } : {}),
            orderBy: { updatedAt: 'desc' },
            take: limit,
        });

        res.json({ success: true, data: rows });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.post('/message-logs/sync', requireInboxAuth, async (req, res) => {
    try {
        const rawLogs = Array.isArray(req.body?.logs) ? req.body.logs : [];
        if (rawLogs.length === 0) {
            return res.json({ success: true, synced: 0 });
        }

        let synced = 0;
        for (const item of rawLogs.slice(0, 300)) {
            const id = String(item?.id || '').trim();
            const customerPhone = normalizeWaPhone(String(item?.customerPhone || ''));
            if (!id || !customerPhone) continue;

            const waMessageId = item?.waMessageId ? String(item.waMessageId).trim() : null;
            const createdAt = item?.createdAt ? new Date(item.createdAt) : new Date();
            const validCreatedAt = Number.isNaN(createdAt.getTime()) ? new Date() : createdAt;

            await prisma.whatsAppMessageLog.upsert({
                where: { id },
                create: {
                    id,
                    saleId: item?.saleId ? String(item.saleId) : null,
                    billNo: item?.billNo ? String(item.billNo) : null,
                    customerName: item?.customerName ? String(item.customerName) : null,
                    customerPhone,
                    channel: String(item?.channel || 'WHATSAPP').toUpperCase(),
                    provider: String(item?.provider || 'WhatsApp Cloud API'),
                    status: String(item?.status || 'SENT').toUpperCase(),
                    fallback: Boolean(item?.fallback),
                    fallbackReason: item?.fallbackReason ? String(item.fallbackReason) : null,
                    messageText: String(item?.messageText || ''),
                    error: item?.error ? String(item.error) : null,
                    waMessageId,
                    createdAt: validCreatedAt,
                },
                update: {
                    status: String(item?.status || 'SENT').toUpperCase(),
                    error: item?.error ? String(item.error) : null,
                    waMessageId,
                    ...(item?.customerName ? { customerName: String(item.customerName) } : {}),
                },
            });
            synced += 1;
        }

        if (synced > 0) {
            try {
                const io = getIO();
                io.to(`shop_${getShopId()}`).emit('whatsapp:log_sync', { synced });
            } catch {
                // Socket optional
            }
        }

        res.json({ success: true, synced });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

router.get('/dispatches', requireInboxAuth, async (req, res) => {
    try {
        const limit = Math.min(Math.max(Number(req.query?.limit) || 120, 1), 300);
        const statusFilter = String(req.query?.status || 'ALL').trim().toUpperCase();
        const searchQuery = String(req.query?.q || '').trim().toLowerCase();

        const phoneKey = (raw: string | null | undefined): string => {
            const digits = String(raw || '').replace(/\D/g, '');
            return digits.length >= 10 ? digits.slice(-10) : digits;
        };

        const [dispatchRows, logRows, outboundMessages, waContacts, posCustomers, recentSales] = await Promise.all([
            prisma.whatsAppDispatchStatus.findMany({
                orderBy: { updatedAt: 'desc' },
                take: 300,
            }),
            prisma.whatsAppMessageLog
                .findMany({
                    orderBy: { createdAt: 'desc' },
                    take: 250,
                })
                .catch(() => [] as any[]),
            prisma.whatsAppMessage.findMany({
                where: { direction: 'OUTBOUND' },
                orderBy: { createdAt: 'desc' },
                take: 150,
                select: {
                    id: true,
                    waMessageId: true,
                    customerPhone: true,
                    customerName: true,
                    type: true,
                    body: true,
                    isAutoReply: true,
                    status: true,
                    error: true,
                    createdAt: true,
                },
            }),
            prisma.whatsAppContact.findMany({
                select: { phone: true, name: true },
            }),
            prisma.customer.findMany({
                select: { phone: true, name: true },
                take: 5000,
            }),
            prisma.sale.findMany({
                where: { customerPhone: { not: null } },
                orderBy: { createdAt: 'desc' },
                take: 2000,
                select: { customerPhone: true, customerName: true },
            }),
        ]);

        const isPlaceholderName = (raw: string | null | undefined): boolean => {
            const v = String(raw || '').trim().toLowerCase();
            return !v || v === 'walk-in' || v === 'walk-in customer' || v.startsWith('customer ');
        };

        const nameByPhoneKey = new Map<string, string>();
        for (const s of recentSales) {
            const k = phoneKey(s.customerPhone);
            if (k && !isPlaceholderName(s.customerName) && !nameByPhoneKey.has(k)) {
                nameByPhoneKey.set(k, String(s.customerName).trim());
            }
        }
        for (const c of posCustomers) {
            const k = phoneKey(c.phone);
            if (k && c.name && (!isPlaceholderName(c.name) || !nameByPhoneKey.has(k))) {
                nameByPhoneKey.set(k, c.name);
            }
        }
        for (const c of waContacts) {
            const k = phoneKey(c.phone);
            if (k && c.name && !isPlaceholderName(c.name)) {
                nameByPhoneKey.set(k, c.name);
            }
        }

        const logByWaId = new Map<string, any>();
        for (const l of logRows) {
            if (l.waMessageId) {
                logByWaId.set(String(l.waMessageId), l);
            }
        }

        const msgByWaId = new Map<string, any>();
        for (const m of outboundMessages) {
            if (m.waMessageId) {
                msgByWaId.set(String(m.waMessageId), m);
            }
        }

        const unifiedMap = new Map<string, any>();

        // 1. Live Meta webhook & registered Cloud dispatches (canonical status source)
        for (const d of dispatchRows) {
            const matchedLog = logByWaId.get(d.waMessageId);
            const matchedMsg = msgByWaId.get(d.waMessageId);
            const resolvedName =
                matchedLog?.customerName ||
                matchedMsg?.customerName ||
                nameByPhoneKey.get(phoneKey(d.recipientPhone)) ||
                null;

            const hint = d.errorCode ? META_STATUS_ERROR_HINTS[d.errorCode] : undefined;
            const errParts = [
                d.errorCode ? `#${d.errorCode}` : '',
                d.errorTitle || '',
                d.errorDetails || hint || matchedLog?.error || '',
            ].filter(Boolean);
            const errorSummary = errParts.length > 0 ? Array.from(new Set(errParts)).join(' — ') : null;

            unifiedMap.set(`wamid:${d.waMessageId}`, {
                id: `dispatch:${d.waMessageId}`,
                waMessageId: d.waMessageId,
                source: matchedLog ? 'POS_AND_CLOUD' : 'CLOUD_WEBHOOK',
                recipientPhone: d.recipientPhone,
                customerName: resolvedName,
                campaignName: d.campaignName || (matchedLog?.billNo ? `Invoice #${matchedLog.billNo}` : null),
                templateName: d.templateName || null,
                billNo: matchedLog?.billNo || null,
                saleId: matchedLog?.saleId || null,
                channel: matchedLog?.channel || 'WHATSAPP',
                provider: matchedLog?.provider || 'WhatsApp Cloud API',
                status: String(d.status || 'ACCEPTED').toUpperCase(),
                fallback: Boolean(matchedLog?.fallback),
                fallbackReason: matchedLog?.fallbackReason || null,
                messageText:
                    matchedLog?.messageText ||
                    matchedMsg?.body ||
                    (d.campaignName
                        ? `[Campaign: ${d.campaignName}]${d.templateName ? ` Template: ${d.templateName}` : ''}`
                        : d.templateName
                          ? `Template: ${d.templateName}`
                          : 'Meta WhatsApp template / message'),
                errorCode: d.errorCode,
                errorTitle: d.errorTitle,
                errorDetails: d.errorDetails || hint || null,
                errorSummary,
                createdAt: (matchedLog?.createdAt || d.createdAt).toISOString(),
                updatedAt: d.updatedAt.toISOString(),
            });
        }

        // 2. Synced Desktop POS MessageLogs not yet mapped by wamid (e.g. inline failures, SMS fallbacks, wa.me links)
        for (const l of logRows) {
            if (l.waMessageId && unifiedMap.has(`wamid:${l.waMessageId}`)) continue;
            const resolvedName = l.customerName || nameByPhoneKey.get(phoneKey(l.customerPhone)) || null;
            unifiedMap.set(`log:${l.id}`, {
                id: l.id,
                waMessageId: l.waMessageId || null,
                source: 'POS_SYNC',
                recipientPhone: l.customerPhone,
                customerName: resolvedName,
                campaignName: l.billNo ? `Invoice #${l.billNo}` : null,
                templateName: null,
                billNo: l.billNo || null,
                saleId: l.saleId || null,
                channel: l.channel || 'WHATSAPP',
                provider: l.provider || 'WhatsApp Cloud API',
                status: String(l.status || 'SENT').toUpperCase(),
                fallback: Boolean(l.fallback),
                fallbackReason: l.fallbackReason || null,
                messageText: l.messageText || '',
                errorCode: null,
                errorTitle: null,
                errorDetails: null,
                errorSummary: l.error || null,
                createdAt: l.createdAt.toISOString(),
                updatedAt: l.syncedAt.toISOString(),
            });
        }

        // 3. Cloud Outbound Replies / Auto-Replies not in WhatsAppDispatchStatus
        for (const m of outboundMessages) {
            if (m.waMessageId && unifiedMap.has(`wamid:${m.waMessageId}`)) continue;
            const resolvedName = m.customerName || nameByPhoneKey.get(phoneKey(m.customerPhone)) || null;
            unifiedMap.set(`msg:${m.id}`, {
                id: `msg:${m.id}`,
                waMessageId: m.waMessageId || null,
                source: m.isAutoReply ? 'CLOUD_AUTO_REPLY' : 'CLOUD_REPLY',
                recipientPhone: m.customerPhone,
                customerName: resolvedName,
                campaignName: m.isAutoReply ? 'Auto-Reply' : 'Inbox Reply',
                templateName: null,
                billNo: null,
                saleId: null,
                channel: 'WHATSAPP',
                provider: m.isAutoReply ? 'Cloud Webhook Auto-Reply' : 'Web Inbox Reply',
                status: String(m.status || 'SENT').toUpperCase(),
                fallback: false,
                fallbackReason: null,
                messageText: m.body || '',
                errorCode: null,
                errorTitle: null,
                errorDetails: null,
                errorSummary: m.error || null,
                createdAt: m.createdAt.toISOString(),
                updatedAt: m.createdAt.toISOString(),
            });
        }

        const allRows = Array.from(unifiedMap.values()).sort(
            (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
        );

        const summary = {
            total: allRows.length,
            accepted: allRows.filter((r) => r.status === 'ACCEPTED').length,
            sent: allRows.filter((r) => r.status === 'SENT').length,
            delivered: allRows.filter((r) => r.status === 'DELIVERED').length,
            read: allRows.filter((r) => r.status === 'READ').length,
            failed: allRows.filter((r) => r.status === 'FAILED').length,
            smsFallback: allRows.filter((r) => Boolean(r.fallback) || r.channel === 'SMS').length,
            syncedPosLogs: logRows.length,
        };

        const filtered = allRows.filter((r) => {
            if (statusFilter === 'FALLBACK') {
                if (!r.fallback && r.channel !== 'SMS') return false;
            } else if (statusFilter !== 'ALL' && statusFilter !== '') {
                if (r.status !== statusFilter) return false;
            }

            if (searchQuery) {
                const haystack = [
                    r.customerName,
                    r.recipientPhone,
                    r.campaignName,
                    r.templateName,
                    r.billNo,
                    r.provider,
                    r.channel,
                    r.messageText,
                    r.errorSummary,
                    r.errorCode ? String(r.errorCode) : '',
                ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!haystack.includes(searchQuery)) return false;
            }

            return true;
        });

        res.json({
            success: true,
            data: filtered.slice(0, limit),
            summary,
        });
    } catch (err: any) {
        res.status(500).json({ success: false, error: err.message });
    }
});

export default router;

