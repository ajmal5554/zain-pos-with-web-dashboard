const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');
const { createRequire } = require('node:module');

const moduleCache = new Map();

function loadTsModule(filePath, stubs = {}) {
    const absPath = path.resolve(filePath);
    if (moduleCache.has(absPath)) return moduleCache.get(absPath);

    const source = fs.readFileSync(absPath, 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;
    const mod = { exports: {} };
    moduleCache.set(absPath, mod.exports);

    const sourceRequire = createRequire(absPath);
    const localRequire = (name) => {
        if (Object.prototype.hasOwnProperty.call(stubs, name)) return stubs[name];
        if (name.startsWith('./') || name.startsWith('../')) {
            const candidateTs = path.resolve(path.dirname(absPath), `${name}.ts`);
            if (fs.existsSync(candidateTs)) {
                return loadTsModule(candidateTs, stubs);
            }
        }
        return sourceRequire(name);
    };
    new Function('require', 'exports', 'module', compiled)(localRequire, mod.exports, mod);
    return mod.exports;
}

const commonStubs = {
    '@prisma/client': { PrismaClient: function () {} },
    'mp4-muxer': { Muxer: function () {}, ArrayBufferTarget: function () {} },
};

const captionsMod = loadTsModule(
    path.resolve(__dirname, '../zain-pos-dashboard/src/lib/socialCaptions.ts'),
    commonStubs
);
const publisherMod = loadTsModule(
    path.resolve(__dirname, '../zain-pos-api/src/services/socialPublisher.ts'),
    commonStubs
);
const aiManagerMod = loadTsModule(
    path.resolve(__dirname, '../zain-pos-api/src/services/socialAiManager.ts'),
    commonStubs
);
const insightsMod = loadTsModule(
    path.resolve(__dirname, '../zain-pos-api/src/services/socialInsights.ts'),
    commonStubs
);

test('generateSocialCaption highlights fabric, engagement cues, and 5 focused reach hashtags without vanity brand tags', () => {
    const c1 = captionsMod.generateSocialCaption(
        { category: 'Shirt', fabric: 'Pure Linen', sizes: ['M', 'L', 'XL'] },
        0
    );
    const c2 = captionsMod.generateSocialCaption(
        { category: 'Shirt', fabric: 'Pure Linen', sizes: ['M', 'L', 'XL'] },
        1
    );

    const tags1 = c1.match(/#[A-Za-z0-9_]+/g) || [];
    const tags2 = c2.match(/#[A-Za-z0-9_]+/g) || [];

    assert.notEqual(c1, c2);
    assert.ok(c1.includes('Pure Linen'));
    assert.ok(c1.includes('Available Sizes: M, L, XL'));
    assert.ok(c1.includes('https://wa.me/919037106449'));
    assert.ok(!c1.includes('#ZainGentsPalace'));
    assert.ok(tags1.length >= 4 && tags1.length <= 5);
    assert.ok(tags2.length >= 4 && tags2.length <= 5);
    assert.ok(tags1.some((t) => t === '#PureLinen' || t === '#LinenShirts' || t === '#SummerShirtsMen'));
    assert.ok(!c1.includes('₹'));
});

test('computeNextSocialSlot schedules 18:30 IST on consecutive free days without double-booking', () => {
    // 2026-11-27 10:00 IST = 2026-11-27T04:30:00.000Z (before 18:30 IST today)
    const now = new Date('2026-11-27T04:30:00.000Z');

    const slot1 = publisherMod.computeNextSocialSlot([], '18:30', now);
    // 18:30 IST = 13:00 UTC
    assert.equal(slot1.toISOString(), '2026-11-27T13:00:00.000Z');

    // Once Nov 27 is booked, next item automatically moves to Nov 28 18:30 IST
    const slot2 = publisherMod.computeNextSocialSlot([slot1], '18:30', now);
    assert.equal(slot2.toISOString(), '2026-11-28T13:00:00.000Z');

    // Once Nov 27 & Nov 28 are booked, next item moves to Nov 29 18:30 IST
    const slot3 = publisherMod.computeNextSocialSlot([slot1, slot2], '18:30', now);
    assert.equal(slot3.toISOString(), '2026-11-29T13:00:00.000Z');
});

test('publishToFacebookPage and publishToInstagram publish multi-photo color carousels cleanly', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null });
        if (String(url).includes('?fields=access_token')) {
            return { ok: true, json: async () => ({ access_token: 'page_tok_123' }) };
        }
        return { ok: true, json: async () => ({ id: `id_${calls.length}` }) };
    };

    const slides = [
        'https://example.com/api/social/media/a.jpg',
        'https://example.com/api/social/media/b.jpg',
        'https://example.com/api/social/media/c.jpg',
    ];

    // Facebook multi-photo
    const fbId = await publisherMod.publishToFacebookPage('page_1', 'sys_tok', slides, 'Linen Shirts', mockFetch);
    assert.ok(fbId);
    const fbUnpublishedUploads = calls.filter((c) => c.url.endsWith('/page_1/photos'));
    const fbFeedCall = calls.find((c) => c.url.endsWith('/page_1/feed'));
    assert.equal(fbUnpublishedUploads.length, 3);
    assert.equal(fbUnpublishedUploads[0].body.published, false);
    assert.equal(fbFeedCall.body.attached_media.length, 3);

    // Instagram carousel
    calls.length = 0;
    const igId = await publisherMod.publishToInstagram('ig_1', 'sys_tok', slides, 'Linen Shirts', mockFetch);
    assert.ok(igId);
    const igMediaCalls = calls.filter((c) => c.url.endsWith('/ig_1/media'));
    const igPublishCall = calls.find((c) => c.url.endsWith('/ig_1/media_publish'));
    assert.equal(igMediaCalls.length, 4); // 3 carousel items + 1 parent CAROUSEL container
    assert.equal(igMediaCalls[0].body.is_carousel_item, true);
    assert.equal(igMediaCalls[3].body.media_type, 'CAROUSEL');
    assert.equal(igMediaCalls[3].body.children.length, 3);
    assert.ok(igPublishCall.body.creation_id);
});

test('publishReelToInstagram & publishReelToFacebookPage post REELS MP4 URLs cleanly', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null });
        if (String(url).includes('?fields=access_token')) {
            return { ok: true, json: async () => ({ access_token: 'page_tok_reel' }) };
        }
        return { ok: true, json: async () => ({ id: `reel_id_${calls.length}` }) };
    };

    const videoUrl = 'https://example.com/api/social/reel/post_1.mp4';
    const fbId = await publisherMod.publishReelToFacebookPage('page_1', 'sys_tok', videoUrl, 'Reel Drop', mockFetch);
    assert.ok(fbId);
    const fbVideoCall = calls.find((c) => c.url.endsWith('/page_1/videos'));
    assert.equal(fbVideoCall.body.file_url, videoUrl);

    calls.length = 0;
    const igId = await publisherMod.publishReelToInstagram('ig_1', 'sys_tok', videoUrl, 'Reel Drop', mockFetch);
    assert.ok(igId);
    const igMediaCall = calls.find((c) => c.url.endsWith('/ig_1/media'));
    assert.equal(igMediaCall.body.media_type, 'REELS');
    assert.equal(igMediaCall.body.video_url, videoUrl);
    assert.equal(igMediaCall.body.share_to_feed, true);
});

test('analyzePhotosAndWriteCaption parses Gemini Vision JSON cleanly', async () => {
    const mockGeminiFetch = async (_url, init) => {
        const parsed = JSON.parse(init.body);
        assert.ok(parsed.contents[0].parts.some((p) => p.inlineData?.data === 'ZmFrZV9pbWc='));
        return {
            ok: true,
            json: async () => ({
                candidates: [
                    {
                        content: {
                            parts: [
                                {
                                    text: '```json\n{"visualSummary":"Olive textured pure cotton graphic tee","hookStyle":"detail_spotlight","suggestedFormat":"REEL","caption":"Olive waffle texture meets clean street fit.\\nAvailable Sizes: M, L, XL\\n#ZainGentsPalace"}\n```',
                                },
                            ],
                        },
                    },
                ],
            }),
        };
    };

    const result = await aiManagerMod.analyzePhotosAndWriteCaption(
        {
            apiKey: 'AIzaTestKey123',
            imagesBase64: [
                { base64Data: 'ZmFrZV9pbWc=', mimeType: 'image/jpeg' },
                { base64Data: 'ZmFrZV9pbWcy', mimeType: 'image/jpeg' },
            ],
            category: 'T-Shirt',
            fabric: 'Pure Cotton',
            sizes: 'M, L, XL',
        },
        mockGeminiFetch
    );

    assert.equal(result.hookStyle, 'detail_spotlight');
    assert.equal(result.suggestedFormat, 'REEL');
    assert.ok(result.visualSummary.includes('Olive textured'));
    assert.ok(result.caption.includes('Available Sizes: M, L, XL'));
});

test('computeEngagementScore & selectOptimalPostingHourIst shift schedule when a peak hour wins by >= 20%', () => {
    const scoreHigh = insightsMod.computeEngagementScore({
        reach: 1200,
        saves: 45,
        shares: 30,
        comments: 12,
        likes: 110,
    });
    const scoreLow = insightsMod.computeEngagementScore({
        reach: 400,
        saves: 5,
        shares: 2,
        comments: 2,
        likes: 35,
    });
    assert.ok(scoreHigh > scoreLow);

    // Build UTC timestamps for 20:00 IST (14:30 UTC) vs 18:30 IST (13:00 UTC)
    const result = insightsMod.selectOptimalPostingHourIst(
        [
            { publishedAt: new Date('2026-11-20T13:00:00.000Z'), engagementScore: 400 },
            { publishedAt: new Date('2026-11-21T14:30:00.000Z'), engagementScore: 1100 },
            { publishedAt: new Date('2026-11-22T14:30:00.000Z'), engagementScore: 1250 },
        ],
        '18:30'
    );

    assert.equal(result.shouldSwitch, true);
    assert.equal(result.bestHourIst, '20:00');
    assert.ok(result.reason.includes('Auto-shifted daily post time'));
});

test('draftOrClassifyComment handles fallback buying inquiries cleanly without Gemini key', async () => {
    const res = await aiManagerMod.draftOrClassifyComment({
        commentText: 'Price pls? Size XL available?',
        username: 'rahul_k',
        category: 'T-Shirt',
        fabric: 'Pure Cotton',
        sizes: 'M, L, XL',
    });
    assert.equal(res.category, 'BUYING_INQUIRY');
    assert.ok(res.replyText.includes('wa.me/919037106449'));
});

test('testGeminiConnection uses gemini-2.5-flash and auto-discovers active Flash model if deprecated', async () => {
    assert.equal(aiManagerMod.DEFAULT_GEMINI_MODEL, 'gemini-2.5-flash');

    const requestedUrls = [];
    const mockFetch = async (url) => {
        requestedUrls.push(String(url));
        if (requestedUrls.length === 1) {
            return {
                ok: false,
                status: 404,
                json: async () => ({ error: { message: 'Model deprecated, update your code' } }),
            };
        }
        if (String(url).includes('/v1beta/models?key=')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    models: [
                        { name: 'models/gemini-live-2.5-flash-preview', supportedGenerationMethods: ['generateContent'] },
                        { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] },
                        { name: 'models/gemini-3.9-flash', supportedGenerationMethods: ['generateContent'] },
                    ],
                }),
            };
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({
                candidates: [{ content: { parts: [{ text: 'OK' }] } }],
            }),
        };
    };

    const res = await aiManagerMod.testGeminiConnection('AIzaTest', mockFetch);
    assert.equal(res.connected, true);
    assert.equal(res.model, 'gemini-3.9-flash');
    assert.ok(requestedUrls[0].includes('models/gemini-2.5-flash:generateContent'));
});

test('fetchInstagramMediaMetrics & reconcileDeletedSocialPosts detect posts deleted on Instagram/Facebook', async () => {
    const mockDeletedFetch = async () => ({
        ok: false,
        status: 400,
        json: async () => ({
            error: {
                code: 100,
                error_subcode: 33,
                message: "Unsupported get request. Object with ID '17841_deleted' does not exist",
            },
        }),
    });

    const metrics = await insightsMod.fetchInstagramMediaMetrics('17841_deleted', 'tok', mockDeletedFetch);
    assert.equal(metrics.exists, false);

    const updatedCalls = [];
    const fakePrisma = {
        setting: {
            findUnique: async () => ({
                value: JSON.stringify({ fbPageId: 'p1', igUserId: 'ig1', accessToken: 'tok_live' }),
            }),
        },
        socialQueueItem: {
            findMany: async () => [
                {
                    id: 'post_deleted_1',
                    igMediaId: '17841_deleted',
                    fbPostId: 'p1_deleted',
                    status: 'PUBLISHED',
                },
            ],
            update: async (args) => {
                updatedCalls.push(args);
                return args;
            },
        },
    };

    const res = await insightsMod.reconcileDeletedSocialPosts(fakePrisma, mockDeletedFetch);
    assert.equal(res.markedDeleted, 1);
    assert.equal(updatedCalls[0].data.status, 'DELETED');
    assert.equal(updatedCalls[0].data.igMediaId, null);
    assert.equal(updatedCalls[0].data.fbPostId, null);
});
