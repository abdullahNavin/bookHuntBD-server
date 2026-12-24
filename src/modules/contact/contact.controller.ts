import { Router, type Router as ExpressRouter } from "express";
import { prisma } from "../../lib/prisma.js";
import { contactRateLimiter } from "../../middleware/rate-limiter.js";
import { validate } from "../../middleware/validate.js";
import { logEvent } from "../../lib/logger.js";
import { contactInquirySchema, type ContactInquiryInput } from "./contact.schema.js";

const router = Router();

router.post(
    "/",
    contactRateLimiter,
    validate({ body: contactInquirySchema }),
    async (req, res) => {
        const body = req.body as ContactInquiryInput;

        // Silently accept honeypot submissions without persisting spam
        if (body.website && body.website.trim().length > 0) {
            res.status(201).json({ received: true });
            return;
        }

        try {
            const inquiry = await prisma.contactInquiry.create({
                data: {
                    name: body.name,
                    email: body.email.toLowerCase(),
                    category: body.category,
                    message: body.message,
                },
                select: { id: true, category: true, createdAt: true },
            });

            logEvent("info", "contact.inquiry_created", {
                category: inquiry.category,
                requestId: req.requestId ?? null,
            });

            res.status(201).json({
                received: true,
                id: inquiry.id,
                createdAt: inquiry.createdAt.toISOString(),
            });
        } catch (error) {
            logEvent("error", "contact.inquiry_failed", {
                requestId: req.requestId ?? null,
                errorType: error instanceof Error ? error.name : "UnknownError",
            });
            res.status(500).json({ error: "Could not submit your inquiry right now. Please try again later." });
        }
    }
);

export const contactRouter: ExpressRouter = router;
