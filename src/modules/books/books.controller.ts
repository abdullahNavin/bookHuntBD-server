import { Router, type Router as ExpressRouter } from "express";
import { validate } from "../../middleware/validate.js";
import { searchRateLimiter, suggestRateLimiter } from "../../middleware/rate-limiter.js";
import { searchQuerySchema, suggestQuerySchema } from "./books.schema.js";
import { searchBooks, suggestBooks } from "./books.service.js";
import { logEvent } from "../../lib/logger.js";

const router = Router();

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
            res.json(result);
        } catch (error) {
            logEvent("error", "books.search_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(500).json({ error: "Failed to search books" });
        }
    }
);

export const booksRouter: ExpressRouter = router;
