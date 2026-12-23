import type { Request, Response, NextFunction } from "express";
import { auth } from "../lib/auth.js";
import { prisma } from "../lib/prisma.js";
import { logEvent } from "../lib/logger.js";
import { fromNodeHeaders } from "better-auth/node";
import type { UserRole } from "./role.middleware.js";

export { requireRole } from "./role.middleware.js";

// Extend Express Request to include user info
declare global {
    namespace Express {
        interface Request {
            user?: {
                id: string;
                email: string;
                name: string;
                image?: string | null;
                role: UserRole;
            };
        }
    }
}
export async function requireAuth(
    req: Request,
    res: Response,
    next: NextFunction
) {
    try {
        const session = await auth.api.getSession({
            headers: fromNodeHeaders(req.headers),
        });

        if (!session) {
            res.status(401).json({ error: "Unauthorized" });
            return;
        }

        const user = await prisma.user.findUnique({
            where: { id: session.user.id },
            select: { id: true, role: true, disabledAt: true },
        });
        if (!user || user.disabledAt) {
            res.status(403).json({ error: "This account is unavailable" });
            return;
        }

        req.user = {
            id: session.user.id,
            email: session.user.email,
            name: session.user.name,
            image: session.user.image,
            role: user.role,
        };

        next();
    } catch (error) {
        logEvent("error", "auth.session_lookup_failed", {
            requestId: req.requestId ?? null,
            errorType: error instanceof Error ? error.name : "UnknownError",
        });
        res.status(503).json({ error: "Authentication is temporarily unavailable", requestId: req.requestId });
    }
}

