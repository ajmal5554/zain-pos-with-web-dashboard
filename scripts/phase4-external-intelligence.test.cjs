const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTs(relative) {
    const cache = new Map();
    const inner = (rel) => {
        if (cache.has(rel)) return cache.get(rel);
        const mod = { exports: {} };
        cache.set(rel, mod.exports);
        const full = path.join(root, /\.(ts|tsx|js|cjs)$/.test(rel) ? rel : `${rel}.ts`);
        const code = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        }).outputText;
        vm.runInNewContext(code, {
            exports: mod.exports,
            module: mod,
            Buffer,
            Uint8Array,
            ArrayBuffer,
            Date,
            Error,
            Math,
            JSON,
            console,
            process,
            URL,
            Intl,
            AbortSignal,
            fetch: global.fetch,
            setTimeout,
            clearTimeout,
            require: (name) => {
                if (name === './logger' || name.endsWith('/logger')) {
                    return { logger: { info() {}, warn() {}, error() {} } };
                }
                if (name.startsWith('.')) {
                    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), name));
                    return inner(target);
                }
                return require(name);
            },
        });
        cache.set(rel, mod.exports);
        return mod.exports;
    };
    return inner(relative);
}

const kerala = loadTs('src/lib/keralaSeasonality');
const ext = loadTs('src/lib/externalMarketResearch');
const managerAi = loadTs('electron/manager-ai.service');

test('Phase 4 modules stay byte-for-byte identical between Desktop src/lib and zain-pos-api/src/lib', () => {
    for (const file of ['keralaSeasonality.ts', 'externalMarketResearch.ts']) {
        assert.equal(
            fs.readFileSync(path.join(root, 'src/lib', file), 'utf8'),
            fs.readFileSync(path.join(root, 'zain-pos-api/src/lib', file), 'utf8')
        );
    }
});

test('Open-Meteo weather parser classifies Nileshwar climate regimes and falls back gracefully when offline', async () => {
    ext.clearWeatherCache();
    let requestedUrl = '';
    const monsoonFetch = async (url) => {
        requestedUrl = url;
        return {
            ok: true,
            json: async () => ({
                current: { temperature_2m: 26.4, relative_humidity_2m: 91, precipitation: 8.2 },
                daily: {
                    temperature_2m_max: Array(14).fill(28.5),
                    temperature_2m_min: Array(14).fill(23.1),
                    precipitation_sum: Array(14).fill(32),
                    precipitation_probability_max: Array(14).fill(90),
                },
            }),
        };
    };

    const liveMonsoon = await ext.fetchNileshwarWeatherForecast({
        todayIsoDate: '2026-07-15',
        fetcher: monsoonFetch,
    });
    assert.match(requestedUrl, /latitude=12\.2602&longitude=75\.1336/);
    assert.match(requestedUrl, /timezone=Asia%2FKolkata/);
    assert.equal(liveMonsoon.source, 'OPEN_METEO_LIVE');
    assert.equal(liveMonsoon.regime, 'HEAVY_MONSOON');
    assert.equal(liveMonsoon.currentHumidityPercent, 91);

    const offlineFallback = await ext.fetchNileshwarWeatherForecast({
        todayIsoDate: '2026-04-10',
        fetcher: async () => {
            throw new Error('Network offline');
        },
    });
    assert.equal(offlineFallback.source, 'HISTORICAL_CLIMATE_PRIOR');
    assert.equal(offlineFallback.regime, 'HOT_DRY_SUMMER');
});

test('Kerala seasonal calendar & garment suitability protect against off-season fleece/rainwear buys without faking religious dates', () => {
    // April hot humid summer: heavy fleece POOR, linen IDEAL, Vishu planning active
    const aprilCtx = kerala.getKeralaRetailSeasonContext('2026-04-05', kerala.buildClimatePriorFallback('2026-04-05'), [
        { id: 'rem-1', name: 'Local Fair', date: '2026-04-20' },
    ]);
    assert.ok(aprilCtx.activeWindows.some((w) => /Vishu/i.test(w.name)));
    assert.ok(aprilCtx.upcomingWindows.some((w) => /Owner-Confirmed Event: Local Fair/i.test(w.name)));

    const fleeceInApril = kerala.evaluateGarmentSeasonalSuitability({
        productName: 'Heavy 320 GSM Fleece Sweatshirt',
        categoryName: 'Winterwear',
        fabric: 'Fleece',
        gsm: 320,
        context: aprilCtx,
    });
    assert.equal(fleeceInApril.suitability, 'POOR');

    const linenInApril = kerala.evaluateGarmentSeasonalSuitability({
        productName: 'Pure Linen Half-Sleeve Shirt',
        categoryName: 'Shirts',
        context: aprilCtx,
    });
    assert.equal(linenInApril.suitability, 'IDEAL');

    // Monsoon July: windcheaters IDEAL, heavy fleece POOR
    const julyCtx = kerala.getKeralaRetailSeasonContext('2026-07-10', kerala.buildClimatePriorFallback('2026-07-10'));
    assert.equal(
        kerala.evaluateGarmentSeasonalSuitability({
            productName: 'Biker Packable Rain Suit & Windcheater',
            categoryName: 'Rainwear',
            context: julyCtx,
        }).suitability,
        'IDEAL'
    );

    // December mild coastal evening: lightweight cotton hoodie MODERATE (controlled trial only)
    const decCtx = kerala.getKeralaRetailSeasonContext('2026-12-03', kerala.buildClimatePriorFallback('2026-12-03'));
    assert.equal(
        kerala.evaluateGarmentSeasonalSuitability({
            productName: '200 GSM French Terry Cotton Hoodie',
            categoryName: 'Sweatshirts',
            fabric: 'French Terry Cotton',
            gsm: 200,
            context: decCtx,
        }).suitability,
        'MODERATE'
    );

    // Check lunar windows if present are always marked isApproximate: true
    for (const w of [...aprilCtx.activeWindows, ...aprilCtx.upcomingWindows]) {
        if (/Ramadan|Eid/i.test(w.name)) {
            assert.equal(w.isApproximate, true);
        }
    }
});

test('External market research supports client findings, Tavily, Gemini Search Grounding, and honest unconfigured mode', async () => {
    // 1. Unconfigured & offline -> honest missingInformation + Kasaragod caveat
    const unconf = await ext.researchExternalMarket({
        todayIsoDate: '2026-12-03',
        productName: 'Cotton Sweatshirts',
        categoryName: 'Winterwear',
        skipNetwork: true,
    });
    assert.equal(unconf.researchStatus, 'UNCONFIGURED_NO_SEARCH_KEY');
    assert.equal(unconf.findings.length, 0);
    assert.match(unconf.localMarketNote, /Nileshwar \/ Kasaragod/);
    assert.ok(unconf.missingInformation.length >= 1);

    // 2. Client findings preserved with date/source
    const withClient = await ext.researchExternalMarket({
        todayIsoDate: '2026-12-03',
        productName: 'Cotton Sweatshirts',
        clientFindings: [
            { source: 'Flipkart Men Sweatshirts Dec 2026', researchDate: '2026-12-02', finding: 'Budget fleece sweatshirts sell ₹599–₹899 online', onlineRetailAvgPaise: 74900 },
        ],
        skipNetwork: true,
    });
    assert.equal(withClient.researchStatus, 'CLIENT_FINDINGS_ONLY');
    assert.equal(withClient.findings[0].source, 'Flipkart Men Sweatshirts Dec 2026');

    // 3. Tavily live mock
    const withTavily = await ext.researchExternalMarket({
        todayIsoDate: '2026-12-03',
        productName: 'Cotton Sweatshirts',
        tavilyApiKey: 'tvly-test-key',
        fetcher: async () => ({
            ok: true,
            json: async () => ({
                answer: 'Men cotton sweatshirts in India retail typically around ₹699 to ₹999 on Amazon and Flipkart.',
                results: [{ url: 'https://www.amazon.in/sweatshirts-example', content: 'Popular price ₹799 for 220 GSM cotton.' }],
            }),
        }),
    });
    assert.equal(withTavily.researchStatus, 'LIVE_TAVILY_SEARCH');
    assert.ok(withTavily.findings.some((f) => f.source.includes('amazon.in') && f.researchDate === '2026-12-03'));

    // 4. Gemini Search Grounding mock
    const withGemini = await ext.researchExternalMarket({
        todayIsoDate: '2026-12-03',
        productName: 'Cotton Sweatshirts',
        geminiApiKey: 'gem-test-key',
        fetcher: async () => ({
            ok: true,
            json: async () => ({
                candidates: [
                    {
                        content: { parts: [{ text: 'Kasaragod retail range sits around ₹750–₹950; Tiruppur wholesale ₹350–₹450.' }] },
                        groundingMetadata: { groundingChunks: [{ web: { uri: 'https://www.ajio.com/sweatshirts' } }] },
                    },
                ],
            }),
        }),
    });
    assert.equal(withGemini.researchStatus, 'LIVE_GEMINI_GROUNDING');
    assert.ok(withGemini.findings[0].source.includes('ajio.com'));
});

test('End-to-end Cloud & Desktop evaluation embeds Nileshwar Open-Meteo weather, external benchmarks, and offline climate Q&A', async () => {
    const cloudMgr = require(path.join(root, 'zain-pos-api', 'dist', 'services', 'managerCloud.js'));
    const admin = { id: 'admin-1', role: 'ADMIN', permViewCostPrice: true, permViewInsights: true };

    const mockPrisma = {
        setting: { findUnique: async () => null },
        product: { findMany: async () => [] },
        sale: { findMany: async () => [] },
        refund: { findMany: async () => [] },
        whatsAppMessage: { findMany: async () => [] },
        productVariantGarmentProfile: { findMany: async () => [] },
        purchaseLineSummary: { findMany: async () => [] },
    };

    const hotLiveWeatherFetch = async () => ({
        ok: true,
        json: async () => ({
            current: { temperature_2m: 34.8, relative_humidity_2m: 78, precipitation: 0 },
            daily: {
                temperature_2m_max: Array(14).fill(35.0),
                temperature_2m_min: Array(14).fill(25.2),
                precipitation_sum: Array(14).fill(0),
                precipitation_probability_max: Array(14).fill(10),
            },
        }),
    });

    // Hot summer live weather must cause REJECT for a 30pc Heavy Fleece Sweatshirt order
    const cloudDecision = await cloudMgr.evaluateCloudPurchaseDecision(mockPrisma, admin, {
        productName: 'Heavy 320 GSM Fleece Pullover',
        categoryName: 'Winterwear',
        proposedQty: 30,
        unitCostPaise: 48000,
        proposedSellingPricePaise: 99900,
        fetcher: hotLiveWeatherFetch,
        externalBenchmarks: [
            { source: 'Local Kasaragod Survey', researchDate: '2026-12-03', finding: 'No winter sweater buyers in peak summer heat' },
        ],
    });
    assert.equal(cloudDecision.verdict, 'REJECT');
    assert.equal(cloudDecision.seasonalContext.weather.source, 'OPEN_METEO_LIVE');
    assert.equal(cloudDecision.externalResearchStatus, 'CLIENT_FINDINGS_ONLY');
    assert.match(cloudDecision.localMarketContextNote, /Nileshwar \/ Kasaragod/);

    const seasonSummary = await cloudMgr.getCloudSeasonalAndMarketContext(mockPrisma, admin, {
        productName: 'Linen Shirt',
        fetcher: hotLiveWeatherFetch,
    });
    assert.equal(seasonSummary.suitability.suitability, 'IDEAL');

    // Desktop offline AI chat answers Nileshwar weather & festival query cleanly
    const mockReport = {
        sourceBasis: 'DESKTOP_FULL', sourceNote: '', generatedAt: '2026-12-03T10:00:00Z', throughDate: '2026-12-03',
        costAccessGranted: true, config: { minGrossMarginPercent: 15, deadStockDays: 60, slowStockDays: 30, leadTimeDays: 7, bufferDays: 21, highBillDiscountPercent: 12, includeTaxInFloorCheck: true, autoApplyMobileDirectives: false, storeCity: 'Nileshwar, Kerala', storeNiche: 'Zain Gents Palace' },
        headlineBrief: '', kpis: {}, topActions: [], restockPlan: [], stopAndClearance: [], safeDiscounts: [], storeHealth: [],
        peakTiming: { hourlyDistribution: [], weekdayDistribution: [], operationalAdvice: [] }, proactiveIdeas: [],
        dataConfidence: { auditedVariants: 0, legacyVariants: 0, unknownCostVariants: 0, unclassifiedExpensesCount: 0, unresolvedExchangeBills: 0, notes: [] },
        aiStatus: { geminiConfigured: false, lastIdeaRefreshAt: null },
    };
    const chatClimate = managerAi.answerOfflineManagerQuestion(mockReport, 'What is the weather and upcoming Kerala season for Nileshwar?');
    assert.match(chatClimate.text, /Nileshwar & Kasaragod Retail Climate Context/i);

    // Desktop SQLite evaluateDesktopPurchaseDecision smoke
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zain-p4-'));
    const { PrismaClient } = require(path.join(root, 'prisma/generated/client'));
    const db = new PrismaClient({ datasources: { db: { url: 'file:' + path.join(dir, 'p4.db').replaceAll('\\', '/') } } });
    try {
        const sql = execFileSync(
            process.execPath,
            [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', path.join(root, 'prisma/generated/client/schema.prisma'), '--script'],
            { encoding: 'utf8', cwd: root }
        );
        for (const s of sql.split(';').map((x) => x.trim()).filter(Boolean)) await db.$executeRawUnsafe(s);
        const owner = await db.user.create({
            data: { username: 'p4-owner', password: 'pw', name: 'Owner', role: 'ADMIN', isActive: true, permViewCostPrice: true, permViewInsights: true },
        });
        const managerSvc = loadTs('electron/manager.service');
        const dRes = await managerSvc.evaluateDesktopPurchaseDecision(db, owner, {
            productName: 'Heavy 320 GSM Fleece Sweatshirt',
            proposedQty: 30,
            unitCostPaise: 45000,
            proposedSellingPricePaise: 99900,
            fetcher: hotLiveWeatherFetch,
        });
        assert.equal(dRes.verdict, 'REJECT');
        assert.equal(dRes.seasonalContext.weather.source, 'OPEN_METEO_LIVE');
    } finally {
        await db.$disconnect();
        if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('zain-p4-')) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});
