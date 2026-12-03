import type { Request, Response, NextFunction } from 'express';

export interface RateLimitOptions {
    name: string;
    windowMs: number;
    max: number;
    keyGenerator?: (req: Request) => string;
    message?: string;
}

export function createRateLimiter(options: RateLimitOptions) {
    const hits = new Map<string, { count: number; resetAt: number }>();
    let requestCounter = 0;

    const middleware = (req: Request, res: Response, next: NextFunction) => {
        if (process.env.DISABLE_RATE_LIMIT === '1') {
            return next();
        }

        const now = Date.now();
        requestCounter += 1;
        if (requestCounter % 200 === 0 || hits.size > 5000) {
            for (const [k, v] of hits.entries()) {
                if (v.resetAt <= now) hits.delete(k);
            }
        }

        const key = `${options.name}:${
            options.keyGenerator ? options.keyGenerator(req) : req.ip || req.socket?.remoteAddress || 'unknown'
        }`;
        let entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + options.windowMs };
            hits.set(key, entry);
        }

        entry.count += 1;
        const remaining = Math.max(0, options.max - entry.count);
        const resetSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
        res.setHeader('X-RateLimit-Limit', String(options.max));
        res.setHeader('X-RateLimit-Remaining', String(remaining));
        res.setHeader('X-RateLimit-Reset', String(resetSec));

        if (entry.count > options.max) {
            res.setHeader('Retry-After', String(resetSec));
            return res.status(429).json({
                error: options.message || 'Too many requests. Please wait a moment and try again.',
                retryAfterSeconds: resetSec,
            });
        }

        return next();
    };

    (middleware as any).resetForTests = () => hits.clear();
    return middleware;
}
