import { randomUUID } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { logEvent } from "../lib/logger.js";

declare global {
    namespace Express {
        interface Request {
            requestId?: string;
        }
    }
}

export function requestContext(req: Request, res: Response, next: NextFunction) {
    const requestId = randomUUID();
    const startedAt = Date.now();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);

    res.on("finish", () => {
        logEvent("info", "http.response", {
            requestId,
            method: req.method,
            statusCode: res.statusCode,
            durationMs: Date.now() - startedAt,
        });
    });

    next();
}
