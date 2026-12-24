import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./lib/auth.js";
import { config } from "./config.js";
import { prisma } from "./lib/prisma.js";
import { redis } from "./lib/redis.js";
import { logEvent } from "./lib/logger.js";
import { requestContext } from "./middleware/request-context.js";
import { authRateLimiter } from "./middleware/rate-limiter.js";
import { requireSameOriginForWrites } from "./middleware/same-origin.js";

// Route imports
import { booksRouter } from "./modules/books/books.controller.js";
import { usersRouter } from "./modules/users/users.controller.js";
import { wishlistRouter } from "./modules/wishlist/wishlist.controller.js";
import { alertsRouter } from "./modules/alerts/alerts.controller.js";
import { metaRouter } from "./modules/meta.controller.js";
import { clickoutsRouter } from "./modules/clickouts/clickouts.controller.js";
import { adminRouter } from "./modules/admin/admin.controller.js";
import { discoveryRouter } from "./modules/discovery/discovery.controller.js";
import { contactRouter } from "./modules/contact/contact.controller.js";

const app: Express = express();
app.set("trust proxy", config.TRUST_PROXY_HOPS);
app.use(requestContext);

// --- Security -------------------------------------------------------
app.use(helmet());
app.use(
    cors({
        origin: config.FRONTEND_URL,
        credentials: true,
    })
);

// --- Better Auth handler (must be before body parsing) --------------
// Better Auth handles /api/auth/* routes internally. Session reads and
// preflight requests do not consume the custom mutation rate limit.
app.all(
    "/api/auth/*splat",
    (req, res, next) => {
        if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
            next();
            return;
        }
        return authRateLimiter(req, res, next);
    },
    toNodeHandler(auth)
);

app.use(requireSameOriginForWrites);
app.use(express.json());

// --- API Routes -----------------------------------------------------
app.use("/api/books", booksRouter);
app.use("/api/users", usersRouter);
app.use("/api/wishlist", wishlistRouter);
app.use("/api/alerts", alertsRouter);
app.use("/api/meta", metaRouter);
app.use("/api/out", clickoutsRouter);
app.use("/api/admin", adminRouter);
app.use("/api/discovery", discoveryRouter);
app.use("/api/contact", contactRouter);

// --- Health check ---------------------------------------------------
app.get("/", (_req, res) => {
    res.json({
        status: "ok",
        service: "BookHuntBD API",
        version: "2.0.0",
    });
});

app.get("/healthz", (req, res) => {
    res.json({ status: "ok", requestId: req.requestId });
});

app.get("/readyz", async (req, res) => {
    let database = "ok";
    let redisStatus = "ok";

    let databaseTimer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            prisma.$queryRaw`SELECT 1`,
            new Promise<never>((_, reject) => {
                databaseTimer = setTimeout(() => reject(new Error("Database readiness timeout")), 3000);
            }),
        ]);
    } catch {
        database = "unavailable";
    } finally {
        if (databaseTimer) clearTimeout(databaseTimer);
    }

    let redisTimer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            redis.ping(),
            new Promise<never>((_, reject) => {
                redisTimer = setTimeout(() => reject(new Error("Redis readiness timeout")), 1000);
            }),
        ]);
    } catch {
        redisStatus = "degraded";
    } finally {
        if (redisTimer) clearTimeout(redisTimer);
    }

    const ready = database === "ok";
    res.status(ready ? 200 : 503).json({
        status: ready ? (redisStatus === "ok" ? "ready" : "degraded") : "not_ready",
        dependencies: { database, redis: redisStatus },
        requestId: req.requestId,
    });
});

// --- Global error handler -------------------------------------------
app.use(
    (
        err: Error,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction
    ) => {
        logEvent("error", "request.unhandled", {
            requestId: _req.requestId ?? null,
            errorType: err.name,
        });
        res.status(500).json({ error: "Internal server error", requestId: _req.requestId });
    }
);

export { app };
