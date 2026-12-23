import { config } from "./config.js";
import { app } from "./app.js";
import { prisma } from "./lib/prisma.js";
import { logEvent } from "./lib/logger.js";

async function main() {
    try {
        // Test database connection
        await prisma.$connect();
        logEvent("info", "database.connected");

        if (config.ENABLE_BACKGROUND_WORKERS) {
            const [{ scheduleJobs }, { startAlertWorker }, { startCleanupWorker }] = await Promise.all([
                import("./queues/queue.js"),
                import("./queues/alert.worker.js"),
                import("./queues/cleanup.worker.js"),
            ]);

            await scheduleJobs();
            startAlertWorker();
            startCleanupWorker();
            logEvent("info", "workers.started");
        } else {
            logEvent("info", "workers.disabled");
        }

        // Start Express server
        app.listen(config.PORT, () => {
            logEvent("info", "api.started", { port: config.PORT, environment: config.NODE_ENV });
        });
    } catch (error) {
        logEvent("error", "api.start_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
        process.exit(1);
    }
}

// Graceful shutdown
process.on("SIGINT", async () => {
    logEvent("info", "api.shutdown_started");
    await prisma.$disconnect();
    process.exit(0);
});

process.on("SIGTERM", async () => {
    await prisma.$disconnect();
    process.exit(0);
});

main();
