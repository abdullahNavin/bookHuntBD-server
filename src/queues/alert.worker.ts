import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { Prisma } from "../generated/prisma/client.js";
import { redis } from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { logEvent } from "../lib/logger.js";
import { scrapers, withTimeout } from "../scrapers/index.js";
import { normalizeListingUrl } from "../modules/books/listing-identity.js";
import { sendPriceAlertEmail } from "../lib/email.js";
import { config } from "../config.js";
import { ensureEmailPauseToken } from "../modules/users/email-preferences.service.js";
import { alertQueue } from "./queue.js";
import {
    alertNotificationIdempotencyKey,
    automaticRetryWindowExpired,
    PROCESSING_LEASE_MS,
    retryPlanAfterFailure,
} from "./alert-notification-policy.js";

interface AlertEmailPayload {
    bookTitle: string;
    currentPrice: number;
    targetPrice: number;
    bookLink: string;
    site: string;
}

function asAlertEmailPayload(value: Prisma.JsonValue): AlertEmailPayload | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const payload = value as Record<string, unknown>;
    if (
        typeof payload.bookTitle !== "string" ||
        typeof payload.currentPrice !== "number" ||
        typeof payload.targetPrice !== "number" ||
        typeof payload.bookLink !== "string" ||
        typeof payload.site !== "string"
    ) return null;
    return {
        bookTitle: payload.bookTitle as string,
        currentPrice: payload.currentPrice as number,
        targetPrice: payload.targetPrice as number,
        bookLink: payload.bookLink as string,
        site: payload.site as string,
    };
}

function errorCode(error: unknown): { code: string; statusCode?: number } {
    if (error && typeof error === "object" && "statusCode" in error && typeof error.statusCode === "number") {
        return { code: `RESEND_HTTP_${error.statusCode}`, statusCode: error.statusCode };
    }
    return { code: "DELIVERY_ERROR" };
}

async function updateAlertCheck(
    alertId: string,
    data: {
        lastCheckedAt: Date;
        checkStatus: string;
        lastKnownPrice?: Prisma.Decimal;
        lastError: string | null;
    }
) {
    await prisma.priceAlert.updateMany({
        where: { id: alertId, isActive: true, notifiedAt: null },
        data,
    });
}

async function createNotificationForTriggeredAlert(
    alert: {
        id: string;
        triggerGeneration: number;
        targetPrice: number;
        title: string;
        link: string;
        site: string;
        user: { email: string; emailAlertsPaused: boolean };
    },
    currentPrice: number,
    checkedAt: Date
) {
    const idempotencyKey = alertNotificationIdempotencyKey(alert.id, alert.triggerGeneration);
    const payload: Prisma.InputJsonObject = {
        bookTitle: alert.title,
        currentPrice,
        targetPrice: alert.targetPrice,
        bookLink: alert.link,
        site: alert.site,
    };

    if (alert.user.emailAlertsPaused) {
        await prisma.priceAlert.updateMany({
            where: {
                id: alert.id,
                triggerGeneration: alert.triggerGeneration,
                isActive: true,
                notifiedAt: null,
            },
            data: {
                isActive: false,
                notifiedAt: checkedAt,
                lastCheckedAt: checkedAt,
                lastKnownPrice: new Prisma.Decimal(currentPrice.toFixed(2)),
                checkStatus: "TRIGGERED",
                lastError: null,
                notificationStatus: "SUPPRESSED",
            },
        });
        return;
    }

    await prisma.$transaction(async (transaction) => {
        const triggered = await transaction.priceAlert.updateMany({
            where: {
                id: alert.id,
                triggerGeneration: alert.triggerGeneration,
                isActive: true,
                notifiedAt: null,
            },
            data: {
                isActive: false,
                notifiedAt: checkedAt,
                lastCheckedAt: checkedAt,
                lastKnownPrice: new Prisma.Decimal(currentPrice.toFixed(2)),
                checkStatus: "TRIGGERED",
                lastError: null,
                notificationStatus: "PENDING",
            },
        });
        if (triggered.count === 0) return;

        await transaction.notificationOutbox.upsert({
            where: {
                alertId_generation: {
                    alertId: alert.id,
                    generation: alert.triggerGeneration,
                },
            },
            create: {
                id: randomUUID(),
                alertId: alert.id,
                generation: alert.triggerGeneration,
                idempotencyKey,
                recipient: alert.user.email,
                payload,
                status: "PENDING",
                updatedAt: checkedAt,
            },
            update: {},
        });
    });
}

async function checkActiveAlerts() {
    logEvent("info", "alerts.check_started");

    const alerts = await prisma.priceAlert.findMany({
        where: { isActive: true, notifiedAt: null },
        include: { user: { select: { email: true, emailAlertsPaused: true } } },
    });
    logEvent("info", "alerts.check_batch_loaded", { count: alerts.length });

    const failures: string[] = [];
    for (const alert of alerts) {
        const checkedAt = new Date();
        try {
            const scraper = scrapers.find((candidate) => candidate.site === alert.site);
            if (!scraper) {
                await updateAlertCheck(alert.id, {
                    lastCheckedAt: checkedAt,
                    checkStatus: "UNAVAILABLE",
                    lastError: "This bookshop is not available for price checks.",
                });
                failures.push(`${alert.id}: no scraper registered`);
                continue;
            }

            const results = await withTimeout((signal) => scraper.search(alert.title, signal), 10000);
            const targetUrl = normalizeListingUrl(alert.site, alert.link);
            const match = targetUrl
                ? results.find((result) => normalizeListingUrl(result.site, result.link) === targetUrl)
                : undefined;

            if (!match) {
                await updateAlertCheck(alert.id, {
                    lastCheckedAt: checkedAt,
                    checkStatus: "NO_MATCH",
                    lastError: "The tracked listing was not found in the latest bookshop search.",
                });
                failures.push(`${alert.id}: tracked listing was not returned`);
                continue;
            }

            const currentPrice = new Prisma.Decimal(match.price.toFixed(2));
            if (match.inStock === false) {
                await updateAlertCheck(alert.id, {
                    lastCheckedAt: checkedAt,
                    lastKnownPrice: currentPrice,
                    checkStatus: "OUT_OF_STOCK",
                    lastError: null,
                });
                continue;
            }

            if (match.price <= alert.targetPrice) {
                await createNotificationForTriggeredAlert(alert, match.price, checkedAt);
            } else {
                await updateAlertCheck(alert.id, {
                    lastCheckedAt: checkedAt,
                    lastKnownPrice: currentPrice,
                    checkStatus: "CHECKED",
                    lastError: null,
                });
            }
        } catch {
            await updateAlertCheck(alert.id, {
                lastCheckedAt: checkedAt,
                checkStatus: "FAILED",
                lastError: "The latest price check failed. We will try again later.",
            });
            failures.push(`${alert.id}: price check failed`);
        }
    }

    logEvent("info", "alerts.check_completed", { failedCount: failures.length });
    return failures;
}

async function updateNotificationState(
    outbox: { alertId: string; generation: number },
    notificationStatus: string
) {
    await prisma.priceAlert.updateMany({
        where: { id: outbox.alertId, triggerGeneration: outbox.generation },
        data: { notificationStatus },
    });
}

async function dispatchDueNotifications() {
    const now = new Date();
    const pending = await prisma.notificationOutbox.findMany({
        where: {
            OR: [
                { status: "PENDING" },
                { status: "RETRY", nextAttemptAt: { lte: now } },
                { status: "PROCESSING", processingLeaseUntil: { lte: now } },
            ],
        },
        orderBy: { createdAt: "asc" },
        take: 50,
        include: {
            alert: {
                select: {
                    userId: true,
                    user: { select: { emailAlertsPaused: true } },
                },
            },
        },
    });

    for (const outbox of pending) {
        if (outbox.alert.user.emailAlertsPaused) {
            await prisma.notificationOutbox.update({
                where: { id: outbox.id },
                data: {
                    status: "SUPPRESSED",
                    processingLeaseUntil: null,
                    lastError: "Email notifications are paused for this account.",
                    updatedAt: now,
                },
            });
            await updateNotificationState(outbox, "SUPPRESSED");
            continue;
        }

        if (
            outbox.attempts > 0 &&
            automaticRetryWindowExpired(outbox.firstAttemptAt, now)
        ) {
            await prisma.notificationOutbox.update({
                where: { id: outbox.id },
                data: {
                    status: "NEEDS_REVIEW",
                    processingLeaseUntil: null,
                    lastError: "Automatic retry window expired; operator review is required.",
                    updatedAt: now,
                },
            });
            await updateNotificationState(outbox, "NEEDS_REVIEW");
            continue;
        }

        const claimed = await prisma.notificationOutbox.updateMany({
            where: {
                id: outbox.id,
                OR: [
                    { status: "PENDING" },
                    { status: "RETRY", nextAttemptAt: { lte: now } },
                    { status: "PROCESSING", processingLeaseUntil: { lte: now } },
                ],
            },
            data: {
                status: "PROCESSING",
                attempts: { increment: 1 },
                firstAttemptAt: outbox.firstAttemptAt ?? now,
                lastAttemptAt: now,
                processingLeaseUntil: new Date(now.getTime() + PROCESSING_LEASE_MS),
                lastError: null,
                updatedAt: now,
            },
        });
        if (claimed.count === 0) continue;

        const payload = asAlertEmailPayload(outbox.payload);
        if (!payload) {
            await prisma.notificationOutbox.update({
                where: { id: outbox.id },
                data: {
                    status: "DEAD",
                    processingLeaseUntil: null,
                    lastError: "Stored notification payload is invalid.",
                    updatedAt: now,
                },
            });
            await updateNotificationState(outbox, "FAILED");
            continue;
        }

        try {
            const emailPauseToken = await ensureEmailPauseToken(outbox.alert.userId);
            const pauseEmailsUrl = `${config.FRONTEND_URL.replace(/\/+$/, "")}/email-preferences/unsubscribe?token=${encodeURIComponent(emailPauseToken)}`;
            const email = await sendPriceAlertEmail({
                ...payload,
                to: outbox.recipient,
                idempotencyKey: outbox.idempotencyKey,
                pauseEmailsUrl,
            });
            const sentAt = new Date();
            await prisma.$transaction([
                prisma.notificationOutbox.update({
                    where: { id: outbox.id },
                    data: {
                        status: "SENT",
                        sentAt,
                        providerEmailId: email?.id,
                        processingLeaseUntil: null,
                        lastError: null,
                        updatedAt: sentAt,
                    },
                }),
                prisma.priceAlert.updateMany({
                    where: { id: outbox.alertId, triggerGeneration: outbox.generation },
                    data: { notificationStatus: "SENT" },
                }),
            ]);
        } catch (error) {
            const providerError = errorCode(error);
            const definitiveClientError = providerError.statusCode !== undefined &&
                providerError.statusCode >= 400 && providerError.statusCode < 500 &&
                providerError.statusCode !== 409;
            const attempts = outbox.attempts + 1;
            const retryPlan = retryPlanAfterFailure(attempts);
            const isDead = definitiveClientError || retryPlan.status === "DEAD";
            const delay = retryPlan.delayMs ?? 0;
            const nextAttemptAt = isDead ? null : new Date(Date.now() + delay);
            const nextStatus = isDead ? "DEAD" : "RETRY";

            await prisma.notificationOutbox.update({
                where: { id: outbox.id },
                data: {
                    status: nextStatus,
                    nextAttemptAt,
                    processingLeaseUntil: null,
                    lastError: providerError.code,
                    updatedAt: new Date(),
                },
            });
            await updateNotificationState(outbox, isDead ? "FAILED" : "RETRYING");

            if (nextAttemptAt) {
                try {
                    await alertQueue.add("retry-outbox", {}, {
                        delay,
                        jobId: `notification-retry-${outbox.id}-${attempts}`,
                    });
                } catch {
                    // The six-hour scheduled sweep will pick up the durable outbox record if Redis is down.
                }
            }
        }
    }
}

export function startAlertWorker() {
    const worker = new Worker(
        "alert-queue",
        async (job) => {
            const failures = job.name === "retry-outbox" ? [] : await checkActiveAlerts();
            await dispatchDueNotifications();
            if (failures.length > 0) {
                throw new Error(`${failures.length} alert check(s) failed; BullMQ will retry this batch.`);
            }
        },
        {
            connection: redis,
            concurrency: 1,
        }
    );

    worker.on("failed", () => {
        logEvent("error", "alerts.job_failed");
    });

    logEvent("info", "alerts.worker_started");
    return worker;
}
