import "dotenv/config";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma.js";
import { automaticRetryWindowExpired } from "../src/queues/alert-notification-policy.js";

const outboxId = process.argv[2];
const providerConfirmedNotSent = process.argv.includes("--confirmed-not-sent");

if (!outboxId) {
    console.error("Usage: pnpm alert:retry-outbox -- <outbox-id> [--confirmed-not-sent]");
    process.exitCode = 2;
} else {
    try {
        const outbox = await prisma.notificationOutbox.findUnique({
            where: { id: outboxId },
            include: { alert: { select: { triggerGeneration: true, user: { select: { emailAlertsPaused: true } } } } },
        });

        if (!outbox) throw new Error("Notification outbox entry was not found.");
        if (!["DEAD", "NEEDS_REVIEW"].includes(outbox.status)) {
            throw new Error("Only DEAD or NEEDS_REVIEW entries can be manually retried.");
        }
        if (outbox.alert.user.emailAlertsPaused) {
            throw new Error("The account has paused price alert emails.");
        }

        const idempotencyWindowExpired = automaticRetryWindowExpired(outbox.firstAttemptAt);
        if (idempotencyWindowExpired && !providerConfirmedNotSent) {
            throw new Error("Provider idempotency has expired. Verify the provider event log and retry with --confirmed-not-sent only if no message was delivered.");
        }

        await prisma.$transaction([
            prisma.notificationOutbox.update({
                where: { id: outbox.id },
                data: {
                    status: "PENDING",
                    attempts: 0,
                    firstAttemptAt: null,
                    lastAttemptAt: null,
                    nextAttemptAt: null,
                    processingLeaseUntil: null,
                    lastError: null,
                    ...(idempotencyWindowExpired ? { idempotencyKey: `price-alert/manual/${randomUUID()}` } : {}),
                    updatedAt: new Date(),
                },
            }),
            prisma.priceAlert.updateMany({
                where: { id: outbox.alertId, triggerGeneration: outbox.generation },
                data: { notificationStatus: "PENDING" },
            }),
        ]);
        const { alertQueue } = await import("../src/queues/queue.js");
        try {
            await alertQueue.add("retry-outbox", {}, {
                delay: 1000,
                jobId: `manual-notification-retry-${outbox.id}-${Date.now()}`,
            });
        } finally {
            await alertQueue.close();
        }
        console.log(`Notification ${outbox.id} was queued for retry.`);
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Notification retry failed.");
        process.exitCode = 1;
    } finally {
        await prisma.$disconnect();
    }
}
