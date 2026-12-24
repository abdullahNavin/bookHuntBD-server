import { Router, type Router as ExpressRouter } from "express";
import { config } from "../config.js";
import { getStoreStates } from "./stores/store.service.js";
import { getPublicPromotions } from "./admin/promotions.service.js";
import { logEvent } from "../lib/logger.js";

const router = Router();

router.get("/", async (_req, res) => {
    const stores = await getStoreStates();
    res.json({
        apiVersion: "2.0",
        capabilities: {
            stableListingIds: config.ENABLE_LISTING_IDENTITY,
            clickOuts: config.ENABLE_LISTING_IDENTITY && config.ENABLE_CLICK_OUTS,
            serverFilters: ["site", "minPrice", "maxPrice", "minDiscount", "stock"],
            autocomplete: true,
            priceHistory: config.ENABLE_LISTING_IDENTITY,
            priceDrops: config.ENABLE_LISTING_IDENTITY,
            popularSearches: true,
            newsletter: false,
        },
        maintenance: {
            enabled: config.MAINTENANCE_MODE,
            message: config.MAINTENANCE_MESSAGE,
        },
        stores: stores.map((store) => ({
            site: store.site,
            label: store.label,
            enabled: store.enabled,
        })),
    });
});

router.get("/promotions", async (req, res) => {
    try {
        const promotions = await getPublicPromotions();
        res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
        res.json(promotions);
    } catch (error) {
        logEvent("warn", "meta.promotions_failed", { requestId: req.requestId ?? null, errorType: error instanceof Error ? error.name : "UnknownError" });
        res.json({
            homeSponsorBanner: null,
            searchSponsorBanner: null,
            homePromoPlacement: null,
            entryModal: null,
        });
    }
});

export const metaRouter: ExpressRouter = router;
