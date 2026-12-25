import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

function isSafeUrlOrPath(value: string): boolean {
    if (value.startsWith("/") && !value.startsWith("//")) {
        return true;
    }
    try {
        const parsed = new URL(value);
        return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password;
    } catch {
        return false;
    }
}

const safeUrlSchema = z.string().trim().max(2048).refine(
    (value) => value === "" || isSafeUrlOrPath(value),
    "URL must start with https://, http://, or /"
);

export const sponsorBannerSchema = z.object({
    enabled: z.boolean().default(false),
    title: z.string().trim().max(120).default(""),
    imageUrl: safeUrlSchema.default(""),
    destinationUrl: safeUrlSchema.default(""),
    altText: z.string().trim().max(160).default("Sponsored promotion"),
}).superRefine((data, ctx) => {
    if (data.enabled) {
        if (!data.imageUrl) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["imageUrl"], message: "Image URL is required when banner is enabled" });
        }
        if (!data.destinationUrl) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destinationUrl"], message: "Destination URL is required when banner is enabled" });
        }
    }
});

export const homePromoPlacementSchema = z.object({
    enabled: z.boolean().default(false),
    badgeLabel: z.string().trim().max(40).default("Promoted"),
    title: z.string().trim().max(120).default(""),
    description: z.string().trim().max(300).default(""),
    ctaLabel: z.string().trim().max(40).default("Learn more"),
    imageUrl: safeUrlSchema.default(""),
    destinationUrl: safeUrlSchema.default(""),
}).superRefine((data, ctx) => {
    if (data.enabled) {
        if (!data.title) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["title"], message: "Title is required when promotion is enabled" });
        }
        if (!data.destinationUrl) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["destinationUrl"], message: "Destination URL is required when promotion is enabled" });
        }
    }
});

export const entryModalSchema = z.object({
    enabled: z.boolean().default(false),
    title: z.string().trim().max(120).default(""),
    description: z.string().trim().max(400).default(""),
    imageUrl: safeUrlSchema.default(""),
    ctaLabel: z.string().trim().max(40).default(""),
    destinationUrl: safeUrlSchema.default(""),
}).superRefine((data, ctx) => {
    if (data.enabled) {
        if (!data.title) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["title"], message: "Title is required when modal is enabled" });
        }
        if (!data.description && !data.imageUrl) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["description"], message: "Provide a description or image URL when modal is enabled" });
        }
    }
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
