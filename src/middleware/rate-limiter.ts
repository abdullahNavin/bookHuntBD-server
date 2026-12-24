import type { Request, Response, NextFunction } from "express";
import { redis } from "../lib/redis.js";
import { logEvent } from "../lib/logger.js";

interface RateLimiterOptions {
    windowMs: number;
    max: number;
    keyPrefix?: string;
    keyResolver?: (req: Request) => string | null | undefined;
}

type LocalWindow = { count: number; resetAt: number };

export function createRateLimiter(options: RateLimiterOptions) {
    const { windowMs, max, keyPrefix = "rl", keyResolver } = options;
    const windowSec = Math.ceil(windowMs / 1000);
    const localWindows = new Map<string, LocalWindow>();
    const maxLocalKeys = 5000;
    let lastRedisWarningAt = 0;

    function incrementLocalWindow(key: string, now: number): LocalWindow | null {
        let entry = localWindows.get(key);
        if (!entry || entry.resetAt <= now) {
            if (localWindows.size >= maxLocalKeys) {
                for (const [localKey, localEntry] of localWindows) {
                    if (localEntry.resetAt <= now) localWindows.delete(localKey);
                }
            }
            if (localWindows.size >= maxLocalKeys) return null;
            entry = { count: 0, resetAt: now + windowMs };
            localWindows.set(key, entry);
        }
        entry.count += 1;
        return entry;
    }

    function respondWithLocalLimit(req: Request, res: Response, next: NextFunction, key: string, now: number) {
        const entry = incrementLocalWindow(key, now);
        if (!entry) {
            res.status(503).json({ error: "Rate limiting is temporarily unavailable.", requestId: req.requestId });
            return;
        }

        res.setHeader("X-RateLimit-Limit", max);
        res.setHeader("X-RateLimit-Remaining", Math.max(0, max - entry.count));
        if (entry.count > max) {
            const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
            res.setHeader("Retry-After", retryAfter);
            res.status(429).json({ error: "Too many requests. Please try again later.", retryAfter });
            return;
        }
        next();
    }

    return async (req: Request, res: Response, next: NextFunction) => {
        const ip = req.ip || req.socket.remoteAddress || "unknown";
        const key = `${keyPrefix}:${keyResolver?.(req) || ip}`;

        try {
            const current = Number(await redis.eval(
                "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return count",
                1,
                key,
                String(windowSec)
            ));

            res.setHeader("X-RateLimit-Limit", max);
            res.setHeader("X-RateLimit-Remaining", Math.max(0, max - current));
            if (current > max) {
                const ttl = Math.max(1, await redis.ttl(key));
                res.setHeader("Retry-After", ttl);
                res.status(429).json({ error: "Too many requests. Please try again later.", retryAfter: ttl });
                return;
            }
            next();
        } catch {
            const now = Date.now();
            if (now - lastRedisWarningAt >= 60_000) {
                logEvent("warn", "rate_limit.redis_unavailable", { keyPrefix });
                lastRedisWarningAt = now;
            }
            respondWithLocalLimit(req, res, next, key, now);
        }
    };
}

export const searchRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    keyPrefix: "rl:search",
});

export const suggestRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 60,
    keyPrefix: "rl:suggest",
});

export const authRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 5,
    keyPrefix: "rl:auth",
});

export const adminRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    keyPrefix: "rl:admin",
    keyResolver: (req) => req.user?.id,
});

export const contactRateLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 5,
    keyPrefix: "rl:contact",
});
