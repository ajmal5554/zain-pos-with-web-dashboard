const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadPageStateHarness({ initialUser = { id: 'admin-1' }, initialPath = '/reports' } = {}) {
    const store = new Map();
    let user = initialUser;
    let routePath = initialPath;
    let scrollContainer = { scrollTop: 0 };

    const sessionStorage = {
        get length() {
            return store.size;
        },
        key(i) {
            return Array.from(store.keys())[i] ?? null;
        },
        getItem(k) {
            return store.has(k) ? store.get(k) : null;
        },
        setItem(k, v) {
            store.set(k, String(v));
        },
        removeItem(k) {
            store.delete(k);
        },
    };

    const hooks = [];
    const effects = [];
    let cursor = 0;

    const react = {
        useState(initial) {
            const idx = cursor++;
            if (!(idx in hooks)) {
                hooks[idx] = { value: typeof initial === 'function' ? initial() : initial };
            }
            const setState = (updater) => {
                hooks[idx].value = typeof updater === 'function' ? updater(hooks[idx].value) : updater;
            };
            return [hooks[idx].value, setState];
        },
        useRef(initial) {
            const idx = cursor++;
            if (!(idx in hooks)) hooks[idx] = { current: initial };
            return hooks[idx];
        },
        useEffect(fn, deps) {
            const idx = cursor++;
            const prev = hooks[idx];
            const changed = !prev || !deps || deps.some((d, i) => !Object.is(d, prev.deps?.[i]));
            if (changed) {
                hooks[idx] = { deps };
                effects.push(() => {
                    prev?.cleanup?.();
                    hooks[idx].cleanup = fn();
                });
            }
        },
    };

    const src = fs.readFileSync(path.join(root, 'src/lib/pageState.ts'), 'utf8');
    const js = ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText;

    const mod = { exports: {} };
    vm.runInNewContext(
        js,
        {
            exports: mod.exports,
            module: mod,
            window: { sessionStorage },
            document: {
                querySelector: (sel) => (sel === '[data-pos-scroll-container="true"]' ? scrollContainer : null),
            },
            requestAnimationFrame: (fn) => {
                fn(0);
                return 1;
            },
            cancelAnimationFrame: () => {},
            setTimeout,
            clearTimeout,
            Object,
            Number,
            String,
            Array,
            JSON,
            require: (name) => {
                if (name === 'react') return { __esModule: true, default: react, ...react };
                if (name === 'react-router-dom') return { useLocation: () => ({ pathname: routePath }) };
                if (name.endsWith('/authStore')) {
                    const useAuthStore = (selector) => selector({ user });
                    useAuthStore.getState = () => ({ user });
                    return { useAuthStore };
                }
                throw new Error(`Unexpected import: ${name}`);
            },
        },
        { filename: path.join(root, 'src/lib/pageState.ts') }
    );

    const runEffects = () => {
        while (effects.length) effects.shift()();
    };
    const render = (componentFn) => {
        cursor = 0;
        const out = componentFn();
        runEffects();
        return out;
    };
    const remountFresh = () => {
        hooks.length = 0;
        effects.length = 0;
        cursor = 0;
    };

    return {
        api: mod.exports,
        store,
        scrollContainer,
        setUser: (u) => {
            user = u;
        },
        setPath: (p) => {
            routePath = p;
        },
        render,
        remountFresh,
    };
}

test('persists fields across route remounts, isolates by user, and clears on logout', () => {
    const h = loadPageStateHarness({ initialUser: { id: 'admin-1' }, initialPath: '/reports' });

    let state = h.render(() => {
        const [startDate, setStartDate] = h.api.usePersistedState('reports', 'startDate', '2026-12-01');
        const [reportType, setReportType] = h.api.usePersistedState('reports', 'reportType', 'detailed');
        return { startDate, setStartDate, reportType, setReportType };
    });
    assert.equal(state.startDate, '2026-12-01');

    state.setStartDate('2026-10-01');
    state.setReportType('summary');
    h.render(() => {
        const [startDate] = h.api.usePersistedState('reports', 'startDate', '2026-12-01');
        const [reportType] = h.api.usePersistedState('reports', 'reportType', 'detailed');
        return { startDate, reportType };
    });

    // Simulate navigating away and remounting Reports cleanly
    h.remountFresh();
    const restored = h.render(() => {
        const [startDate] = h.api.usePersistedState('reports', 'startDate', '2026-12-01');
        const [reportType] = h.api.usePersistedState('reports', 'reportType', 'detailed');
        return { startDate, reportType };
    });
    assert.equal(restored.startDate, '2026-10-01');
    assert.equal(restored.reportType, 'summary');

    // Different user does not see admin-1's persisted range
    h.remountFresh();
    h.setUser({ id: 'cashier-2' });
    const otherUser = h.render(() => {
        const [startDate] = h.api.usePersistedState('reports', 'startDate', '2026-12-01');
        return { startDate };
    });
    assert.equal(otherUser.startDate, '2026-12-01');

    // Logout wipes all persisted page & scroll state
    h.api.clearAllPersistedPageStates();
    assert.equal(h.store.size, 0);
});

test('explicit deep-link override beats saved state and corrupted JSON falls back cleanly', () => {
    const h = loadPageStateHarness({ initialUser: { id: 'admin-1' }, initialPath: '/sales' });

    h.api.writePersistedField('sales', 'searchQuery', 'linen shirt', 'admin-1');
    h.api.writePersistedField('sales', 'timePeriod', 'month', 'admin-1');

    const withOverride = h.render(() => {
        const [q] = h.api.usePersistedState('sales', 'searchQuery', '', {
            hasOverride: true,
            overrideValue: '9847123456',
        });
        const [period] = h.api.usePersistedState('sales', 'timePeriod', 'day', {
            hasOverride: true,
            overrideValue: 'all',
        });
        return { q, period };
    });
    assert.equal(withOverride.q, '9847123456');
    assert.equal(withOverride.period, 'all');

    // Corrupted JSON falls back cleanly without throwing
    h.remountFresh();
    h.store.set('zain_page_state_v1:admin-1:profit', '{broken-json');
    const safeProfit = h.render(() => {
        const [from] = h.api.usePersistedState('profit', 'from', '2026-12-01');
        return { from };
    });
    assert.equal(safeProfit.from, '2026-12-01');
});

test('useDidMountEffect skips initial mount and StrictMode remounts, running only on real changes', () => {
    const h = loadPageStateHarness();
    let filter = 'day';
    let resets = 0;

    const mountRender = () =>
        h.render(() => {
            h.api.useDidMountEffect(() => {
                resets += 1;
            }, [filter]);
        });

    mountRender();
    assert.equal(resets, 0);

    // Same dep on StrictMode / re-render must NOT trigger reset
    mountRender();
    assert.equal(resets, 0);

    // Actual filter change DOES trigger reset
    filter = 'month';
    mountRender();
    assert.equal(resets, 1);
});

test('useRestoreScroll restores saved scrollTop only once content is ready', () => {
    const h = loadPageStateHarness({ initialUser: { id: 'admin-1' }, initialPath: '/products' });
    h.api.saveScrollPosition('/products', 640, 'admin-1');

    let ready = false;
    h.render(() => {
        h.api.useRestoreScroll(ready);
    });
    assert.equal(h.scrollContainer.scrollTop, 0);

    ready = true;
    h.render(() => {
        h.api.useRestoreScroll(ready);
    });
    assert.equal(h.scrollContainer.scrollTop, 640);
});
