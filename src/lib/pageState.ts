import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';

const PAGE_STATE_PREFIX = 'zain_page_state_v1:';
const SCROLL_STATE_PREFIX = 'zain_page_scroll_v1:';

function getSessionStorage(): Storage | null {
    try {
        return typeof window !== 'undefined' ? window.sessionStorage : null;
    } catch {
        return null;
    }
}

export function getActivePageStateUserId(): string {
    try {
        return useAuthStore.getState().user?.id || 'anon';
    } catch {
        return 'anon';
    }
}

function getPageStorageKey(pageKey: string, userId?: string): string {
    return `${PAGE_STATE_PREFIX}${userId || getActivePageStateUserId()}:${pageKey}`;
}

function getScrollStorageKey(routePath: string, userId?: string): string {
    return `${SCROLL_STATE_PREFIX}${userId || getActivePageStateUserId()}:${routePath}`;
}

export function readPersistedPageRecord(pageKey: string, userId?: string): Record<string, unknown> {
    const storage = getSessionStorage();
    if (!storage) return {};
    try {
        const raw = storage.getItem(getPageStorageKey(pageKey, userId));
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

export function readPersistedField<T>(
    pageKey: string,
    fieldKey: string,
    fallback: T,
    userId?: string
): T {
    const record = readPersistedPageRecord(pageKey, userId);
    if (Object.prototype.hasOwnProperty.call(record, fieldKey) && record[fieldKey] !== undefined) {
        return record[fieldKey] as T;
    }
    return fallback;
}

export function writePersistedField<T>(
    pageKey: string,
    fieldKey: string,
    value: T,
    userId?: string
): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
        const key = getPageStorageKey(pageKey, userId);
        const existing = readPersistedPageRecord(pageKey, userId);
        existing[fieldKey] = value;
        storage.setItem(key, JSON.stringify(existing));
    } catch {
        // Ignore storage quota or serialization failures gracefully
    }
}

export function resetPersistedPage(pageKey: string, userId?: string): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
        storage.removeItem(getPageStorageKey(pageKey, userId));
    } catch {
        // Ignore storage errors
    }
}

export function clearAllPersistedPageStates(userId?: string): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
        const prefixes = userId
            ? [`${PAGE_STATE_PREFIX}${userId}:`, `${SCROLL_STATE_PREFIX}${userId}:`]
            : [PAGE_STATE_PREFIX, SCROLL_STATE_PREFIX];
        const keysToRemove: string[] = [];
        for (let i = 0; i < storage.length; i++) {
            const k = storage.key(i);
            if (k && prefixes.some((p) => k.startsWith(p))) {
                keysToRemove.push(k);
            }
        }
        for (const k of keysToRemove) {
            storage.removeItem(k);
        }
    } catch {
        // Ignore storage errors
    }
}

export interface PersistedStateOptions<T> {
    /** When true on mount (e.g. URL ?search= or ?tab=), overrideValue wins over previously persisted state. */
    hasOverride?: boolean;
    overrideValue?: T;
    /** Optional validator/sanitizer applied to stored values; falls back to initialValue if invalid. */
    validate?: (raw: unknown) => raw is T;
}

/**
 * Drop-in replacement for React.useState that persists the field value across route switches
 * within the current POS login session (via user-scoped sessionStorage).
 */
export function usePersistedState<T>(
    pageKey: string,
    fieldKey: string,
    initialValue: T | (() => T),
    options?: PersistedStateOptions<T>
): [T, React.Dispatch<React.SetStateAction<T>>] {
    const userId = useAuthStore((s) => s.user?.id || 'anon');

    const [value, setValue] = useState<T>(() => {
        if (options?.hasOverride && options.overrideValue !== undefined) {
            return options.overrideValue;
        }
        const fallback = typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue;
        const stored = readPersistedField<unknown>(pageKey, fieldKey, fallback, userId);
        if (options?.validate) {
            return options.validate(stored) ? stored : fallback;
        }
        return stored as T;
    });

    useEffect(() => {
        writePersistedField(pageKey, fieldKey, value, userId);
    }, [pageKey, fieldKey, value, userId]);

    return [value, setValue];
}

/**
 * Runs an effect only when dependencies change *after* initial mount.
 * Safe in React StrictMode because identical dependencies on remount are ignored.
 */
export function useDidMountEffect(effect: React.EffectCallback, deps: React.DependencyList): void {
    const prevDepsRef = useRef<React.DependencyList | null>(null);
    useEffect(() => {
        if (prevDepsRef.current === null) {
            prevDepsRef.current = deps;
            return;
        }
        const changed =
            deps.length !== prevDepsRef.current.length ||
            deps.some((dep, idx) => !Object.is(dep, prevDepsRef.current![idx]));
        prevDepsRef.current = deps;
        if (!changed) return;
        return effect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
}

export function readScrollPosition(routePath: string, userId?: string): number {
    const storage = getSessionStorage();
    if (!storage) return 0;
    try {
        const raw = storage.getItem(getScrollStorageKey(routePath, userId));
        const num = raw ? Number(raw) : 0;
        return Number.isFinite(num) && num >= 0 ? num : 0;
    } catch {
        return 0;
    }
}

export function saveScrollPosition(routePath: string, scrollTop: number, userId?: string): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
        const safeTop = Math.max(0, Math.round(scrollTop));
        storage.setItem(getScrollStorageKey(routePath, userId), String(safeTop));
    } catch {
        // Ignore storage errors
    }
}

/**
 * Restores the MainLayout scroll container to its last saved offset for this route
 * once async page content is ready.
 */
export function useRestoreScroll(ready: boolean, routePathOverride?: string): void {
    const location = useLocation();
    const userId = useAuthStore((s) => s.user?.id || 'anon');
    const routePath = routePathOverride || location.pathname;
    const restoredRef = useRef(false);

    useEffect(() => {
        restoredRef.current = false;
    }, [routePath, userId]);

    useEffect(() => {
        if (!ready || restoredRef.current) return;
        restoredRef.current = true;
        const targetTop = readScrollPosition(routePath, userId);
        if (targetTop <= 0) return;
        const raf = typeof requestAnimationFrame === 'function'
            ? requestAnimationFrame
            : (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0);
        const id = raf(() => {
            const container = typeof document !== 'undefined'
                ? document.querySelector<HTMLElement>('[data-pos-scroll-container="true"]')
                : null;
            if (container) {
                container.scrollTop = targetTop;
            }
        });
        return () => {
            if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id as number);
        };
    }, [ready, routePath, userId]);
}
