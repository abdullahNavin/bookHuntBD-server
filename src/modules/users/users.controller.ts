import { Router, type Router as ExpressRouter } from "express";
import { requireAuth } from "../../middleware/auth.middleware.js";
import { logEvent } from "../../lib/logger.js";
import { validate } from "../../middleware/validate.js";
import { authRateLimiter } from "../../middleware/rate-limiter.js";
import { getUserProfile, updateUserProfile } from "./users.service.js";
import { emailPreferencesSchema, profileUpdateSchema, unsubscribeTokenSchema } from "./users.schema.js";
import {
    getEmailPreferences,
    pauseEmailAlertsWithToken,
    setEmailAlertsPaused,
} from "./email-preferences.service.js";

const router = Router();

// GET /users/me
router.get("/me", requireAuth, async (req, res) => {
    try {
        const user = await getUserProfile(req.user!.id);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        res.json(user);
    } catch (error) {
        logEvent("error", "users.profile_read_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(500).json({ error: "Failed to get user profile" });
    }
});

// PATCH /users/me
router.patch("/me", requireAuth, validate({ body: profileUpdateSchema }), async (req, res) => {
    try {
        const { name, image } = req.body;
        const user = await updateUserProfile(req.user!.id, { name, image });
        res.json(user);
    } catch (error) {
        logEvent("error", "users.profile_update_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(500).json({ error: "Failed to update profile" });
    }
});

router.get("/me/email-preferences", requireAuth, async (req, res) => {
    try {
        const preferences = await getEmailPreferences(req.user!.id);
        if (!preferences) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        res.json(preferences);
    } catch (error) {
        logEvent("error", "users.email_preferences_read_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(500).json({ error: "Failed to get email preferences" });
    }
});

router.patch(
    "/me/email-preferences",
    requireAuth,
    validate({ body: emailPreferencesSchema }),
    async (req, res) => {
        try {
            res.json(await setEmailAlertsPaused(req.user!.id, req.body.emailAlertsPaused));
        } catch (error) {
            logEvent("error", "users.email_preferences_update_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(500).json({ error: "Failed to update email preferences" });
        }
    }
);

// GET only serves the frontend confirmation page; scanners following email links do not change preferences.
router.post(
    "/email-preferences/unsubscribe",
    authRateLimiter,
    validate({ body: unsubscribeTokenSchema }),
    async (req, res) => {
        try {
            const paused = await pauseEmailAlertsWithToken(req.body.token);
            if (!paused) {
                res.status(400).json({ error: "This email preference link is invalid or has already been used" });
                return;
            }
            res.json({ emailAlertsPaused: true });
        } catch (error) {
            logEvent("error", "users.unsubscribe_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(500).json({ error: "Failed to update email preferences" });
        }
    }
);

export const usersRouter: ExpressRouter = router;
