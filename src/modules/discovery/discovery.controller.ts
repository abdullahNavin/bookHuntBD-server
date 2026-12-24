import { Router, type Router as ExpressRouter } from "express";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { logEvent } from "../../lib/logger.js";
import { getActiveScrapers } from "../stores/store.service.js";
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
    const { enabled: activeScrapers } = await getActiveScrapers();
    const enabledSites = activeScrapers.map((scraper) => scraper.site);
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

router.get("/popular", validate({ query: priceDropsQuerySchema }), async (req, res) => {
    const { enabled: activeScrapers } = await getActiveScrapers();
    const enabledSites = activeScrapers.map((scraper) => scraper.site);
    if (enabledSites.length === 0) {
        res.json({ items: [], source: "none", asOf: new Date().toISOString() });
        return;
    }

    const limit = Number((req.query as { limit: string }).limit);
    try {
        const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const topQueries = await prisma.searchLog.groupBy({
            by: ["queryNorm"],
            where: { createdAt: { gte: since }, resultCount: { gt: 0 } },
            _count: { _all: true },
            orderBy: { _count: { queryNorm: "desc" } },
            take: limit,
        });

        if (topQueries.length > 0) {
            const matchedListings = await Promise.all(
                topQueries.map(async (q) => {
                    const listing = await prisma.listing.findFirst({
                        where: {
                            site: { in: enabledSites },
                            inStock: { not: false },
                            price: { gt: 0 },
                            title: { contains: q.queryNorm, mode: "insensitive" },
                        },
                        orderBy: { lastSeenAt: "desc" },
                        select: { id: true, title: true, author: true, site: true, url: true, image: true, price: true },
                    });
                    return listing ? { ...listing, query: q.queryNorm, searchCount: q._count._all } : null;
                })
            );

            const items = matchedListings.flatMap((row) => {
                if (!row || row.price === null) return [];
                const link = normalizeListingUrl(row.site, row.url);
                if (!link) return [];
                return [{
                    id: row.id,
                    title: row.title,
                    author: row.author,
                    site: row.site,
                    link,
                    image: row.image,
                    price: Number(row.price),
                    searchQuery: row.title,
                }];
            });

            if (items.length > 0) {
                res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
                res.json({ items, source: "search_activity", asOf: new Date().toISOString() });
                return;
            }
        }

        // Fallback: recent observed in-stock listings from enabled stores (editorial/discovery feed, no invented popularity counts)
        const recent = await prisma.listing.findMany({
            where: {
                site: { in: enabledSites },
                inStock: { not: false },
                price: { gt: 0 },
            },
            orderBy: { lastSeenAt: "desc" },
            take: limit * 2,
            select: { id: true, title: true, author: true, site: true, url: true, image: true, price: true },
        });

        const seenTitles = new Set<string>();
        const items = [];
        for (const row of recent) {
            if (row.price === null) continue;
            const normTitle = row.title.trim().toLowerCase();
            if (seenTitles.has(normTitle)) continue;
            const link = normalizeListingUrl(row.site, row.url);
            if (!link) continue;
            seenTitles.add(normTitle);
            items.push({
                id: row.id,
                title: row.title,
                author: row.author,
                site: row.site,
                link,
                image: row.image,
                price: Number(row.price),
                searchQuery: row.title,
            });
            if (items.length >= limit) break;
        }

        res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
        res.json({ items, source: "recent_listings", asOf: new Date().toISOString() });
    } catch (error) {
        logEvent("warn", "discovery.popular_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.status(503).json({ error: "Book discovery is temporarily unavailable", requestId: req.requestId });
    }
});

export const discoveryRouter: ExpressRouter = router;
