import { Router, type Router as ExpressRouter } from "express";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { logEvent } from "../../lib/logger.js";
import { scrapers } from "../../scrapers/index.js";
import { normalizeListingUrl } from "../books/listing-identity.js";
import { config } from "../../config.js";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";

const router = Router();
const priceDropsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(12).default(8) });

type PriceDropRow = {
    id: string;
    title: string;
    author: string | null;
    site: string;
    url: string;
    image: string | null;
    price: Prisma.Decimal;
    previousPrice: Prisma.Decimal;
    lastCheckedAt: Date | null;
};

router.get("/price-drops", validate({ query: priceDropsQuerySchema }), async (req, res) => {
    if (!config.ENABLE_LISTING_IDENTITY) {
        res.json({ items: [], asOf: new Date().toISOString() });
        return;
    }
    const enabledSites = scrapers.map((scraper) => scraper.site);
    if (enabledSites.length === 0) {
        res.json({ items: [], asOf: new Date().toISOString() });
        return;
    }

    const limit = Number((req.query as { limit: string }).limit);
    try {
        const rows = await prisma.$queryRaw<PriceDropRow[]>(Prisma.sql`
            WITH ranked AS (
                SELECT "listingId", "price", "seenAt",
                       ROW_NUMBER() OVER (PARTITION BY "listingId" ORDER BY "seenAt" DESC, "id" DESC) AS position
                FROM "PriceSnapshot"
                WHERE "seenAt" >= NOW() - INTERVAL '90 days'
            ), drops AS (
                SELECT latest."listingId", latest."price" AS "price",
                       prior."price" AS "previousPrice"
                FROM ranked latest
                JOIN ranked prior ON prior."listingId" = latest."listingId" AND prior.position = 2
                WHERE latest.position = 1 AND latest."price" < prior."price"
            )
            SELECT listing."id", listing."title", listing."author", listing."site", listing."url",
                   listing."image", drops."price", drops."previousPrice", listing."lastCheckedAt"
            FROM drops
            JOIN "Listing" listing ON listing."id" = drops."listingId"
            WHERE listing."site" IN (${Prisma.join(enabledSites)})
              AND listing."price" = drops."price"
              AND listing."lastCheckedAt" >= NOW() - INTERVAL '14 days'
            ORDER BY (drops."previousPrice" - drops."price") DESC, listing."lastCheckedAt" DESC
            LIMIT ${limit}
        `);

        const items = rows.flatMap((row) => {
            const link = normalizeListingUrl(row.site, row.url);
            const currentPrice = Number(row.price);
            const previousPrice = Number(row.previousPrice);
            if (!link || !Number.isFinite(currentPrice) || !Number.isFinite(previousPrice) || previousPrice <= currentPrice) return [];
            return [{
                id: row.id,
                title: row.title,
                author: row.author,
                site: row.site,
                link,
                image: row.image,
                price: currentPrice,
                previousPrice,
                changePercent: Math.round(((previousPrice - currentPrice) / previousPrice) * 100),
                checkedAt: row.lastCheckedAt?.toISOString() ?? null,
            }];
        });
        res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
        res.json({ items, asOf: new Date().toISOString() });
    } catch (error) {
        logEvent("warn", "discovery.price_drops_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(503).json({ error: "Price discovery is temporarily unavailable", requestId: req.requestId });
    }
});

export const discoveryRouter: ExpressRouter = router;
