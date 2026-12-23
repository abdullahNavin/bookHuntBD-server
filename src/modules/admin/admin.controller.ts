import { Router, type Router as ExpressRouter } from "express";
import { alertQueue, cleanupQueue, scrapeQueue } from "../../queues/queue.js";
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { logEvent } from "../../lib/logger.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { validate } from "../../middleware/validate.js";
import { adminRateLimiter } from "../../middleware/rate-limiter.js";
import { adminOverviewQuerySchema, type AdminOverviewQuery } from "./admin.schema.js";
import { allScrapers, scrapers } from "../../scrapers/index.js";
import { getScraperCircuitSnapshot } from "../../scrapers/circuit-breaker.js";

const router = Router();
const safeFailureTypes = new Set([
    "TIMEOUT", "RATE_LIMITED", "ACCESS_DENIED", "UPSTREAM_5XX", "NETWORK_ERROR", "UNSAFE_LISTING",
]);

router.get(
    "/overview",
    requireAuth,
    adminRateLimiter,
    requireRole("VIEWER", "ADMIN"),
    validate({ query: adminOverviewQuerySchema }),
    async (req, res) => {
        const query = req.query as unknown as AdminOverviewQuery;
        const since = new Date(Date.now() - query.days * 24 * 60 * 60 * 1000);
        try {
            const [groups, statuses, activeCacheCount, failureCount, recentFailures, lastSuccesses, lastFailures, outboxFailures, outboxFailureCount] = await Promise.all([
                prisma.scraperRun.groupBy({
                    by: ["site"], where: { createdAt: { gte: since } },
                    _count: { _all: true },
                    _sum: { resultCount: true, validResultCount: true, durationMs: true },
                    _avg: { durationMs: true },
                }),
                prisma.notificationOutbox.groupBy({ by: ["status"], _count: { _all: true } }),
                prisma.bookCache.count({ where: { expiresAt: { gt: new Date() } } }),
                prisma.scraperRun.count({ where: { createdAt: { gte: since }, ok: false } }),
                prisma.scraperRun.findMany({
                    where: { createdAt: { gte: since }, ok: false },
                    orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit,
                    select: { site: true, errorType: true, createdAt: true, durationMs: true },
                }),
                Promise.all(allScrapers.map((scraper) => prisma.scraperRun.findFirst({
                    where: { site: scraper.site, ok: true }, orderBy: { createdAt: "desc" }, select: { createdAt: true },
                }))),
                Promise.all(allScrapers.map((scraper) => prisma.scraperRun.findFirst({
                    where: { site: scraper.site, ok: false }, orderBy: { createdAt: "desc" }, select: { errorType: true, createdAt: true },
                }))),
                prisma.notificationOutbox.findMany({
                    where: { status: { in: ["FAILED", "NEEDS_REVIEW"] } },
                    orderBy: { updatedAt: "desc" }, take: 10,
                    select: { id: true, status: true, attempts: true, updatedAt: true },
                }),
                prisma.notificationOutbox.count({ where: { status: { in: ["FAILED", "NEEDS_REVIEW"] } } }),
            ]);

            const bySite = new Map(groups.map((group) => [group.site, group]));
            const stores = allScrapers.map((scraper, index) => {
                const group = bySite.get(scraper.site);
                const resultCount = group?._sum.resultCount ?? 0;
                const validResultCount = group?._sum.validResultCount ?? 0;
                const isEnabled = scrapers.some((enabled) => enabled.site === scraper.site);
                const circuit = getScraperCircuitSnapshot(scraper.site);
                return {
                    site: scraper.site,
                    enabled: isEnabled,
                    circuit,
                    runs: group?._count._all ?? 0,
                    resultCount,
                    validResultCount,
                    validResultRate: resultCount > 0 ? Number((validResultCount / resultCount).toFixed(3)) : null,
                    averageLatencyMs: group?._avg.durationMs === null || group?._avg.durationMs === undefined
                        ? null : Math.round(group._avg.durationMs),
                    lastSuccessAt: lastSuccesses[index]?.createdAt.toISOString() ?? null,
                    lastFailure: lastFailures[index] && safeFailureTypes.has(lastFailures[index].errorType ?? "")
                        ? { category: lastFailures[index].errorType, at: lastFailures[index].createdAt.toISOString() }
                        : lastFailures[index] ? { category: "UPSTREAM_ERROR", at: lastFailures[index].createdAt.toISOString() } : null,
                };
            });

            const timeout = <T,>(promise: Promise<T>, ms: number) => new Promise<T>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("timeout")), ms);
                promise.then(
                    (value) => { clearTimeout(timer); resolve(value); },
                    (error: unknown) => { clearTimeout(timer); reject(error); },
                );
            });
            const [redisStatus, queueCounts, databaseStatus] = await Promise.all([
                timeout(redis.ping(), 1000).then(() => "ready" as const).catch(() => "degraded" as const),
                Promise.all([alertQueue, scrapeQueue, cleanupQueue].map((queue) =>
                    timeout(queue.getJobCounts("waiting", "active", "delayed", "failed"), 1200).catch(() => null)
                )),
                timeout(prisma.$queryRaw`SELECT 1`, 1200).then(() => "ready" as const).catch(() => "degraded" as const),
            ]);

            res.json({
                generatedAt: new Date().toISOString(),
                windowDays: query.days,
                role: req.user!.role,
                health: { database: databaseStatus, redis: redisStatus, workersConfigured: process.env.ENABLE_BACKGROUND_WORKERS === "true" },
                totals: {
                    scraperRuns: groups.reduce((total, group) => total + group._count._all, 0),
                    scraperFailures: failureCount,
                    activeCacheRows: activeCacheCount,
                    outboxByStatus: Object.fromEntries(statuses.map((entry) => [entry.status, entry._count._all])),
                },
                queues: {
                    alerts: queueCounts[0],
                    scraping: queueCounts[1],
                    cleanup: queueCounts[2],
                },
                stores,
                failures: req.user!.role === "ADMIN" ? {
                    page: query.page,
                    limit: query.limit,
                    total: failureCount,
                    totalPages: Math.ceil(failureCount / query.limit),
                    items: recentFailures.map((failure) => ({
                        site: failure.site,
                        category: safeFailureTypes.has(failure.errorType ?? "") ? failure.errorType : "UPSTREAM_ERROR",
                        at: failure.createdAt.toISOString(),
                        durationMs: failure.durationMs,
                    })),
                } : undefined,
                alertDelivery: req.user!.role === "ADMIN" ? {
                    needsReviewCount: outboxFailureCount,
                    items: outboxFailures.map((item) => ({
                        reference: item.id.slice(-8),
                        status: item.status,
                        attempts: item.attempts,
                        updatedAt: item.updatedAt.toISOString(),
                    })),
                } : undefined,
            });
        } catch (error) {
            logEvent("error", "admin.overview_failed", {
                requestId: req.requestId ?? null,
                errorType: error instanceof Error ? error.name : "UnknownError",
            });
            res.status(503).json({ error: "Operator data is temporarily unavailable", requestId: req.requestId });
        }
    }
);

export const adminRouter: ExpressRouter = router;
