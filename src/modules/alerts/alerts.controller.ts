import { Router, type Router as ExpressRouter } from "express";
import { requireAuth } from "../../middleware/auth.middleware.js";
import { validate } from "../../middleware/validate.js";
import { idParamsSchema } from "../../middleware/params.schema.js";
import { logEvent } from "../../lib/logger.js";
import { ListingReferenceError } from "../../lib/listing-reference.js";
import { createAlertSchema, updateAlertSchema } from "./alerts.schema.js";
import {
    createAlert,
    getAlerts,
    updateAlert,
    deleteAlert,
} from "./alerts.service.js";

const router = Router();

// POST /alerts — create a price alert
router.post(
    "/",
    requireAuth,
    validate({ body: createAlertSchema }),
    async (req, res) => {
        try {
            const alert = await createAlert(req.user!.id, req.body);
            res.status(201).json(alert);
        } catch (error) {
            if (error instanceof ListingReferenceError) {
                res.status(400).json({ error: error.message });
                return;
            }
            logEvent("error", "alerts.create_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(500).json({ error: "Failed to create alert" });
        }
    }
);

// GET /alerts — list user's alerts
router.get("/", requireAuth, async (req, res) => {
    try {
        const alerts = await getAlerts(req.user!.id);
        res.json(alerts);
    } catch (error) {
        logEvent("error", "alerts.list_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(500).json({ error: "Failed to get alerts" });
    }
});

// PATCH /alerts/:id — update target price or deactivate
router.patch(
    "/:id",
    requireAuth,
    validate({ params: idParamsSchema }),
    validate({ body: updateAlertSchema }),
    async (req, res) => {
        try {
            const alert = await updateAlert(req.user!.id, req.params.id as string, req.body);
            if (!alert) {
                res.status(404).json({ error: "Alert not found" });
                return;
            }
            res.json(alert);
        } catch (error) {
            logEvent("error", "alerts.update_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(500).json({ error: "Failed to update alert" });
        }
    }
);

// DELETE /alerts/:id — delete an alert
router.delete("/:id", requireAuth, validate({ params: idParamsSchema }), async (req, res) => {
    try {
        const alert = await deleteAlert(req.user!.id, req.params.id as string);
        if (!alert) {
            res.status(404).json({ error: "Alert not found" });
            return;
        }
        res.json({ message: "Alert deleted" });
    } catch (error) {
        logEvent("error", "alerts.delete_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(500).json({ error: "Failed to delete alert" });
    }
});

export const alertsRouter: ExpressRouter = router;
