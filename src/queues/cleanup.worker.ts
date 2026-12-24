import { Worker } from "bullmq";
import { redis } from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { logEvent } from "../lib/logger.js";
import { twoYearAlertCutoff } from "./alert-matching.js";

export function startCleanupWorker() {
    const worker = new Worker(
        "cleanup-queue",
        async () => {
            logEvent("info", "cleanup.started");

            const { count } = await prisma.bookCache.deleteMany({
                where: {
                    expiresAt: { lt: new Date() },
                },
            });

            logEvent("info", "cleanup.cache_removed", { count });

            const clickOutCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
            try {
                const { count: removedClickOuts } = await prisma.clickOut.deleteMany({
                    where: { createdAt: { lt: clickOutCutoff } },
                });
                logEvent("info", "cleanup.clickouts_removed", { count: removedClickOuts });
            } catch {
                // Keep stale-cache cleanup useful while older installations roll out the analytics table.
                logEvent("warn", "cleanup.clickout_retention_unavailable");
            }

            const scraperRunCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
            const { count: removedScraperRuns } = await prisma.scraperRun.deleteMany({
                where: { createdAt: { lt: scraperRunCutoff } },
            });
            logEvent("info", "cleanup.scraper_runs_removed", { count: removedScraperRuns });

            // Two-year price alert lifecycle cleanup (NotificationOutbox cascades cleanly)
            const alertCutoff = twoYearAlertCutoff();
            const { count: removedExpiredAlerts } = await prisma.priceAlert.deleteMany({
                where: { createdAt: { lt: alertCutoff } },
            });
            logEvent("info", "cleanup.expired_alerts_removed", { count: removedExpiredAlerts });

            // 90-day SearchLog retention cleanup
            const searchLogCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
            const { count: removedSearchLogs } = await prisma.searchLog.deleteMany({
                where: { createdAt: { lt: searchLogCutoff } },
            });
            logEvent("info", "cleanup.search_logs_removed", { count: removedSearchLogs });
        },
        {
            connection: redis,
            concurrency: 1,
        }
    );

    worker.on("failed", (job) => {
        logEvent("error", "cleanup.job_failed", { jobId: job?.id ?? null });
    });

    logEvent("info", "cleanup.worker_started");
    return worker;
}
