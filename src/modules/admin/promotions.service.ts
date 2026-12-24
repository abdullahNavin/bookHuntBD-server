import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

const httpUrlSchema = z.string().trim().url().max(2048).refine(
    (value) => value.startsWith("https://") || value.startsWith("http://"),
    "URL must use HTTP or HTTPS"
);

const optionalHttpUrlSchema = z.union([httpUrlSchema, z.literal("")]).optional().transform((v) => v || "");

export const sponsorBannerSchema = z.object({
    enabled: z.boolean().default(false),
    title: z.string().trim().max(120).default(""),
    imageUrl: optionalHttpUrlSchema,
    destinationUrl: optionalHttpUrlSchema,
    altText: z.string().trim().max(160).default("Sponsored promotion"),
});

export const homePromoPlacementSchema = z.object({
    enabled: z.boolean().default(false),
    badgeLabel: z.string().trim().max(40).default("Promoted"),
    title: z.string().trim().max(120).default(""),
    description: z.string().trim().max(300).default(""),
    ctaLabel: z.string().trim().max(40).default("Learn more"),
    imageUrl: optionalHttpUrlSchema,
    destinationUrl: optionalHttpUrlSchema,
});

export const entryModalSchema = z.object({
    enabled: z.boolean().default(false),
    title: z.string().trim().max(120).default(""),
    description: z.string().trim().max(400).default(""),
    imageUrl: optionalHttpUrlSchema,
    ctaLabel: z.string().trim().max(40).default(""),
    destinationUrl: optionalHttpUrlSchema,
});

export const PROMOTION_KEYS = [
    "home_sponsor_banner",
    "search_sponsor_banner",
    "home_promo_placement",
    "entry_modal",
] as const;

export type PromotionKey = (typeof PROMOTION_KEYS)[number];

export type SponsorBannerConfig = z.infer<typeof sponsorBannerSchema>;
export type HomePromoPlacementConfig = z.infer<typeof homePromoPlacementSchema>;
export type EntryModalConfig = z.infer<typeof entryModalSchema>;

export interface PromotionsBundle {
    home_sponsor_banner: SponsorBannerConfig;
    search_sponsor_banner: SponsorBannerConfig;
    home_promo_placement: HomePromoPlacementConfig;
    entry_modal: EntryModalConfig;
}

const DEFAULT_PROMOTIONS: PromotionsBundle = {
    home_sponsor_banner: { enabled: false, title: "", imageUrl: "", destinationUrl: "", altText: "Sponsored promotion" },
    search_sponsor_banner: { enabled: false, title: "", imageUrl: "", destinationUrl: "", altText: "Sponsored promotion" },
    home_promo_placement: { enabled: false, badgeLabel: "Promoted", title: "", description: "", ctaLabel: "Learn more", imageUrl: "", destinationUrl: "" },
    entry_modal: { enabled: false, title: "", description: "", imageUrl: "", ctaLabel: "", destinationUrl: "" },
};

export function validatePromotionPayload(key: PromotionKey, raw: unknown) {
    switch (key) {
        case "home_sponsor_banner":
        case "search_sponsor_banner":
            return sponsorBannerSchema.parse(raw);
        case "home_promo_placement":
            return homePromoPlacementSchema.parse(raw);
        case "entry_modal":
            return entryModalSchema.parse(raw);
    }
}

export async function getAllPromotions(): Promise<PromotionsBundle> {
    const rows = await prisma.setting.findMany({
        where: { key: { in: [...PROMOTION_KEYS] } },
        select: { key: true, value: true },
    });
    const byKey = new Map(rows.map((row) => [row.key, row.value]));

    const parseSafe = <T,>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, key: PromotionKey, fallback: T): T => {
        const raw = byKey.get(key);
        if (!raw) return fallback;
        const parsed = schema.safeParse(raw);
        return parsed.success ? parsed.data : fallback;
    };

    return {
        home_sponsor_banner: parseSafe(sponsorBannerSchema, "home_sponsor_banner", DEFAULT_PROMOTIONS.home_sponsor_banner),
        search_sponsor_banner: parseSafe(sponsorBannerSchema, "search_sponsor_banner", DEFAULT_PROMOTIONS.search_sponsor_banner),
        home_promo_placement: parseSafe(homePromoPlacementSchema, "home_promo_placement", DEFAULT_PROMOTIONS.home_promo_placement),
        entry_modal: parseSafe(entryModalSchema, "entry_modal", DEFAULT_PROMOTIONS.entry_modal),
    };
}

export async function getPublicPromotions() {
    const all = await getAllPromotions();
    const isBannerReady = (b: SponsorBannerConfig) =>
        b.enabled && Boolean(b.imageUrl) && Boolean(b.destinationUrl);
    const isPromoReady = (p: HomePromoPlacementConfig) =>
        p.enabled && Boolean(p.title) && Boolean(p.destinationUrl);
    const isModalReady = (m: EntryModalConfig) =>
        m.enabled && Boolean(m.title) && (Boolean(m.description) || Boolean(m.imageUrl));

    return {
        homeSponsorBanner: isBannerReady(all.home_sponsor_banner) ? all.home_sponsor_banner : null,
        searchSponsorBanner: isBannerReady(all.search_sponsor_banner) ? all.search_sponsor_banner : null,
        homePromoPlacement: isPromoReady(all.home_promo_placement) ? all.home_promo_placement : null,
        entryModal: isModalReady(all.entry_modal) ? all.entry_modal : null,
    };
}

export async function upsertPromotion(
    key: PromotionKey,
    payload: unknown,
    actorId: string,
    requestId?: string
) {
    const validated = validatePromotionPayload(key, payload);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
        await tx.setting.upsert({
            where: { key },
            create: {
                key,
                value: validated as unknown as Prisma.InputJsonObject,
                updatedAt: now,
            },
            update: {
                value: validated as unknown as Prisma.InputJsonObject,
                updatedAt: now,
            },
        });

        await tx.auditLog.create({
            data: {
                id: randomUUID(),
                actorId,
                action: "PROMOTION_UPDATED",
                target: `setting:${key}`,
                summary: `Updated ${key} (enabled=${String(validated.enabled)})`,
                requestId: requestId ?? null,
            },
        });
    });

    return validated;
}
