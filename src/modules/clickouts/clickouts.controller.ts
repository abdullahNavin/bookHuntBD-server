import { randomUUID } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { config } from "../../config.js";
import { prisma } from "../../lib/prisma.js";
import { validate } from "../../middleware/validate.js";
import { searchRateLimiter } from "../../middleware/rate-limiter.js";
import { logEvent } from "../../lib/logger.js";
import { normalizeListingUrl } from "../books/listing-identity.js";

const router = Router();
const listingParamsSchema = z.object({ listingId: z.string().uuid() });
const clickOutQuerySchema = z.object({ destination: z.string().url().optional() });

router.get(
    "/:listingId",
    searchRateLimiter,
    validate({ params: listingParamsSchema, query: clickOutQuerySchema }),
    async (req, res) => {
        if (!config.ENABLE_LISTING_IDENTITY || !config.ENABLE_CLICK_OUTS) {
            res.status(404).json({ error: "Click-through is unavailable" });
            return;
        }

        try {
            const listing = await prisma.listing.findUnique({
                where: { id: req.params.listingId as string },
                select: { id: true, site: true, url: true },
            });
            const normalizedListingUrl = listing ? normalizeListingUrl(listing.site, listing.url) : null;
            if (!listing || !normalizedListingUrl) {
                res.status(404).json({ error: "Listing not found" });
                return;
            }

            const requestedDestination = req.query.destination as string | undefined;
            if (
                requestedDestination &&
                normalizeListingUrl(listing.site, requestedDestination) !== normalizedListingUrl
            ) {
                res.status(400).json({ error: "Destination does not match this retailer listing" });
                return;
            }

            const destination = new URL(requestedDestination ?? listing.url);
            await prisma.clickOut.create({
                data: { id: randomUUID(), listingId: listing.id, site: listing.site },
            });
            res.redirect(302, destination.toString());
        } catch (error) {
            logEvent("warn", "clickout.record_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
            res.status(503).json({ error: "Click-through is temporarily unavailable" });
        }
    }
);

export const clickoutsRouter: ExpressRouter = router;
