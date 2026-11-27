const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');
const { createRequire } = require('node:module');

function loadTsModule(filePath, stubs = {}) {
    const source = fs.readFileSync(filePath, 'utf8');
    const compiled = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
    }).outputText;
    const mod = { exports: {} };
    const sourceRequire = createRequire(filePath);
    const localRequire = (name) => {
        if (Object.prototype.hasOwnProperty.call(stubs, name)) return stubs[name];
        return sourceRequire(name);
    };
    new Function('require', 'exports', 'module', compiled)(localRequire, mod.exports, mod);
    return mod.exports;
}

const captionsMod = loadTsModule(
    path.resolve(__dirname, '../zain-pos-dashboard/src/lib/socialCaptions.ts')
);
const publisherMod = loadTsModule(
    path.resolve(__dirname, '../zain-pos-api/src/services/socialPublisher.ts'),
    { '@prisma/client': { PrismaClient: function () {} } }
);

test('generateSocialCaption highlights fabric and sizes without requiring price and rotates openers', () => {
    const c1 = captionsMod.generateSocialCaption(
        { category: 'Shirt', fabric: 'Pure Linen', sizes: ['M', 'L', 'XL'] },
        0
    );
    const c2 = captionsMod.generateSocialCaption(
        { category: 'Shirt', fabric: 'Pure Linen', sizes: ['M', 'L', 'XL'] },
        1
    );

    assert.notEqual(c1, c2);
    assert.ok(c1.includes('Pure Linen'));
    assert.ok(c1.includes('Available Sizes: M, L, XL'));
    assert.ok(c1.includes('https://wa.me/919037106449'));
    assert.ok(c1.includes('#PureLinen'));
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
