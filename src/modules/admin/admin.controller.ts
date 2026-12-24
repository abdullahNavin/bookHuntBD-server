import { Router, type Router as ExpressRouter } from "express";
import { ZodError } from "zod";
import { alertQueue, cleanupQueue, scrapeQueue } from "../../queues/queue.js";
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { logEvent } from "../../lib/logger.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { validate } from "../../middleware/validate.js";
import { adminRateLimiter } from "../../middleware/rate-limiter.js";
import {
    adminOverviewQuerySchema,
    promotionParamsSchema,
    toggleStoreBodySchema,
    toggleStoreParamsSchema,
    type AdminOverviewQuery,
} from "./admin.schema.js";
import { allScrapers } from "../../scrapers/index.js";
import { getScraperCircuitSnapshot } from "../../scrapers/circuit-breaker.js";
import { getStoreStates, setStoreEnabled } from "../stores/store.service.js";
import { getAllPromotions, upsertPromotion, type PromotionKey } from "./promotions.service.js";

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
            const [
                storeStates,
                groups,
                statuses,
                activeCacheCount,
                failureCount,
                recentFailures,
                lastSuccesses,
                lastFailures,
                outboxFailures,
                outboxFailureCount,
                userCount,
                bookCount,
                activeAlertCount,
                searchTotalCount,
                topSearchGroups,
                recentAuditLogs,
                recentInquiries,
            ] = await Promise.all([
                getStoreStates(),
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
                prisma.user.count(),
                prisma.book.count(),
                prisma.priceAlert.count({ where: { isActive: true, notifiedAt: null } }),
                prisma.searchLog.count({ where: { createdAt: { gte: since } } }),
                prisma.searchLog.groupBy({
                    by: ["queryNorm"],
                    where: { createdAt: { gte: since } },
                    _count: { _all: true },
                    orderBy: { _count: { queryNorm: "desc" } },
                    take: 10,
                }),
                req.user!.role === "ADMIN"
                    ? prisma.auditLog.findMany({
                        orderBy: { createdAt: "desc" },
                        take: 15,
                        select: { id: true, actorId: true, action: true, target: true, summary: true, createdAt: true },
                    })
                    : Promise.resolve([]),
                req.user!.role === "ADMIN"
                    ? prisma.contactInquiry.findMany({
                        orderBy: { createdAt: "desc" },
                        take: 15,
                        select: { id: true, name: true, email: true, category: true, message: true, status: true, createdAt: true },
                    })
                    : Promise.resolve([]),
            ]);

            const storeBySite = new Map(storeStates.map((s) => [s.site, s]));
            const bySite = new Map(groups.map((group) => [group.site, group]));
            const stores = allScrapers.map((scraper, index) => {
                const group = bySite.get(scraper.site);
                const storeMeta = storeBySite.get(scraper.site);
                const resultCount = group?._sum.resultCount ?? 0;
                const validResultCount = group?._sum.validResultCount ?? 0;
                const isEnabled = storeMeta?.enabled ?? false;
                const circuit = getScraperCircuitSnapshot(scraper.site);
                const lastSuccessAt = lastSuccesses[index]?.createdAt.toISOString() ?? null;
                const lastFailure = lastFailures[index] && safeFailureTypes.has(lastFailures[index].errorType ?? "")
                    ? { category: lastFailures[index].errorType, at: lastFailures[index].createdAt.toISOString() }
                    : lastFailures[index] ? { category: "UPSTREAM_ERROR", at: lastFailures[index].createdAt.toISOString() } : null;

                let healthStatus: "working" | "sync_issue" | "not_configured" | "disabled" = "disabled";
                if (!isEnabled) {
                    healthStatus = "disabled";
                } else if (circuit.open || (lastFailure && (!lastSuccessAt || lastFailure.at > lastSuccessAt))) {
                    healthStatus = "sync_issue";
                } else if (lastSuccessAt) {
                    healthStatus = "working";
                } else {
                    healthStatus = "not_configured";
                }

                return {
                    site: scraper.site,
                    label: storeMeta?.label ?? scraper.site,
                    enabled: isEnabled,
                    healthStatus,
                    circuit,
                    runs: group?._count._all ?? 0,
                    resultCount,
                    validResultCount,
                    validResultRate: resultCount > 0 ? Number((validResultCount / resultCount).toFixed(3)) : null,
                    averageLatencyMs: group?._avg.durationMs === null || group?._avg.durationMs === undefined
                        ? null : Math.round(group._avg.durationMs),
                    lastSuccessAt,
                    lastFailure,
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
                platform: {
                    users: userCount,
                    books: bookCount,
                    activeAlerts: activeAlertCount,
                    enabledStores: stores.filter((s) => s.enabled).length,
                    totalStores: stores.length,
                },
                searchAnalytics: {
                    totalSearches: searchTotalCount,
                    topQueries: topSearchGroups.map((entry) => ({
                        query: entry.queryNorm,
                        count: entry._count._all,
                    })),
                },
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
                auditLogs: req.user!.role === "ADMIN" ? recentAuditLogs.map((entry) => ({
                    id: entry.id,
                    actorId: entry.actorId,
                    action: entry.action,
                    target: entry.target,
                    summary: entry.summary,
                    createdAt: entry.createdAt.toISOString(),
                })) : undefined,
                contactInquiries: req.user!.role === "ADMIN" ? recentInquiries.map((inq) => ({
                    ...inq,
                    createdAt: inq.createdAt.toISOString(),
                })) : undefined,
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

router.patch(
    "/stores/:site",
    requireAuth,
    adminRateLimiter,
    requireRole("ADMIN"),
    validate({ params: toggleStoreParamsSchema, body: toggleStoreBodySchema }),
    async (req, res) => {
        try {
            const site = req.params.site as string;
            const { enabled } = req.body as { enabled: boolean };
            const updated = await setStoreEnabled(site, enabled, req.user!.id, req.requestId);
            if (!updated) {
                res.status(404).json({ error: "Retailer integration not found" });
                return;
            }
            res.json(updated);
        } catch (error) {
            logEvent("error", "admin.store_toggle_failed", {
                requestId: req.requestId ?? null,
                errorType: error instanceof Error ? error.name : "UnknownError",
            });
            res.status(500).json({ error: "Failed to update retailer status" });
        }
    }
);

router.get(
    "/promotions",
    requireAuth,
    adminRateLimiter,
    requireRole("VIEWER", "ADMIN"),
    async (req, res) => {
        try {
            const promotions = await getAllPromotions();
            res.json(promotions);
        } catch (error) {
            logEvent("error", "admin.promotions_fetch_failed", {
                requestId: req.requestId ?? null,
                errorType: error instanceof Error ? error.name : "UnknownError",
            });
            res.status(500).json({ error: "Failed to load promotion settings" });
        }
    }
);

router.put(
    "/promotions/:key",
    requireAuth,
    adminRateLimiter,
    requireRole("ADMIN"),
    validate({ params: promotionParamsSchema }),
    async (req, res) => {
        try {
            const key = req.params.key as PromotionKey;
            const updated = await upsertPromotion(key, req.body, req.user!.id, req.requestId);
            res.json(updated);
        } catch (error) {
            if (error instanceof ZodError) {
                res.status(400).json({ error: "Invalid promotion configuration", details: error.issues });
                return;
            }
            logEvent("error", "admin.promotion_update_failed", {
                requestId: req.requestId ?? null,
                errorType: error instanceof Error ? error.name : "UnknownError",
            });
            res.status(500).json({ error: "Failed to save promotion configuration" });
        }
    }
);

export const adminRouter: ExpressRouter = router;
