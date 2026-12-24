import { z } from "zod";

const siteSchema = z.enum([
    "bookshoper",
    "dheebooks",
    "boibazar",
    "harekrokom",
    "eboighar",
    "baatighar",
    "rokomari",
    "wafilife",
    "prothoma",
]);

const siteDomains: Record<z.infer<typeof siteSchema>, string> = {
    bookshoper: "bookshoper.com",
    dheebooks: "dheebooks.com",
    boibazar: "boibazar.com",
    harekrokom: "harekrokom.com",
    eboighar: "eboighar.com",
    baatighar: "baatighar.com",
    rokomari: "rokomari.com",
    wafilife: "wafilife.com",
    prothoma: "prothoma.com",
};

const productUrlSchema = z.string().url().max(2048).refine(
    (value) => value.startsWith("https://") || value.startsWith("http://"),
    "Product link must use HTTP or HTTPS"
);

export const createAlertSchema = z.object({
    bookId: z.string().uuid().optional(),
    listingId: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(240),
    author: z.string().trim().max(240).optional().nullable(),
    targetPrice: z.number().finite().positive().max(100000),
    link: productUrlSchema.optional(),
    site: siteSchema.optional(),
}).superRefine(({ link, site }, context) => {
    if (!link || !site) return;
    try {
        const url = new URL(link);
        const expectedDomain = siteDomains[site];
        if (url.hostname !== expectedDomain && !url.hostname.endsWith(`.${expectedDomain}`)) {
            context.addIssue({ code: z.ZodIssueCode.custom, path: ["link"], message: "Product link must belong to the selected bookshop" });
        }
    } catch {
        // The URL schema reports malformed links.
    }
});

export const updateAlertSchema = z.object({
    targetPrice: z.number().finite().positive().max(100000).optional(),
    isActive: z.boolean().optional(),
});

export type CreateAlertInput = z.infer<typeof createAlertSchema>;
export type UpdateAlertInput = z.infer<typeof updateAlertSchema>;
