import type { Request, Response, NextFunction } from "express";
import { config } from "../config.js";

const writeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const frontendOrigin = new URL(config.FRONTEND_URL).origin;

export function requireSameOriginForWrites(req: Request, res: Response, next: NextFunction) {
    if (!writeMethods.has(req.method) || !req.path.startsWith("/api/")) {
        next();
        return;
    }

    if (req.get("origin") !== frontendOrigin) {
        res.status(403).json({ error: "Request origin is not allowed", requestId: req.requestId });
        return;
    }
    next();
}
