import { createHash, randomUUID } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { validate } from "../../middleware/validate.js";
import { searchRateLimiter, suggestRateLimiter } from "../../middleware/rate-limiter.js";
import { searchQuerySchema, suggestQuerySchema } from "./books.schema.js";
import { searchBooks, suggestBooks } from "./books.service.js";
import { logEvent } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { config } from "../../config.js";

const router = Router();

function recordSearchLogAsync(rawQuery: string, resultCount: number, cached: boolean, ip: string | undefined) {
    const queryNorm = rawQuery.normalize("NFKC").toLowerCase().trim().slice(0, 200);
    if (!queryNorm) return;

    const daySalt = new Date().toISOString().slice(0, 10);
    const sessionHash = ip
        ? createHash("sha256").update(`${ip}:${daySalt}:${config.BETTER_AUTH_SECRET}`).digest("hex").slice(0, 24)
        : null;

    void prisma.searchLog.create({
        data: {
            id: randomUUID(),
            queryNorm,
            resultCount,
            cached,
            sessionHash,
        },
    }).catch(() => {
        logEvent("warn", "search.log_write_failed");
    });
}

router.get("/suggest", suggestRateLimiter, validate({ query: suggestQuerySchema }), async (req, res) => {
    try {
        const suggestions = await suggestBooks((req.query as { query: string }).query);
        res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
        res.json({ suggestions });
    } catch (error) {
        logEvent("warn", "books.suggest_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(503).json({ error: "Suggestions are temporarily unavailable", requestId: req.requestId });
    }
});

// GET /books/search?query=...&page=1&limit=10
router.get(
    "/search",
    searchRateLimiter,
    validate({ query: searchQuerySchema }),
    async (req, res) => {
        try {
            const result = await searchBooks(req.query as any);
            recordSearchLogAsync(result.query, result.total, result.cached, req.ip);
            res.json(result);
        } catch (error) {
            logEvent("error", "books.search_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(500).json({ error: "Failed to search books" });
        }
    }
);

export const booksRouter: ExpressRouter = router;
