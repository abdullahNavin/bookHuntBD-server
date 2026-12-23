import { Router, type Router as ExpressRouter } from "express";
import { config } from "../config.js";
import { allScrapers, scrapers } from "../scrapers/index.js";

const router = Router();

router.get("/", (_req, res) => {
    res.json({
        apiVersion: "2.0",
        capabilities: {
            stableListingIds: config.ENABLE_LISTING_IDENTITY,
            clickOuts: config.ENABLE_LISTING_IDENTITY && config.ENABLE_CLICK_OUTS,
            serverFilters: ["site", "minPrice", "maxPrice", "minDiscount", "stock"],
            autocomplete: true,
            priceHistory: config.ENABLE_LISTING_IDENTITY,
            priceDrops: config.ENABLE_LISTING_IDENTITY,
            popularSearches: false,
            newsletter: false,
        },
        maintenance: {
            enabled: config.MAINTENANCE_MODE,
            message: config.MAINTENANCE_MESSAGE,
        },
        stores: allScrapers.map((scraper) => ({
            site: scraper.site,
            enabled: scrapers.some((enabled) => enabled.site === scraper.site),
        })),
    });
});

export const metaRouter: ExpressRouter = router;
