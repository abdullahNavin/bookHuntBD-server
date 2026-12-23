import { z } from "zod";

const SITE_OPTIONS = new Set([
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

export const searchQuerySchema = z.object({
    query: z.string().trim().min(1, "Search query is required").max(200),
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
    site: z.string().trim().min(1).max(200).optional().refine(
        (value) => !value || value.split(",").every((site) => SITE_OPTIONS.has(site.trim())),
        "One or more bookshops are invalid"
    ),
    sort: z
        .enum(["price_asc", "price_desc", "discount_desc", "site_asc"])
        .default("price_asc"),
    minPrice: z.coerce.number().finite().min(0).optional(),
    maxPrice: z.coerce.number().finite().min(0).optional(),
    minDiscount: z.coerce.number().int().min(0).max(100).optional(),
    stock: z.enum(["in_stock", "out_of_stock", "unknown"]).optional(),
}).superRefine((filters, context) => {
    if (filters.minPrice !== undefined && filters.maxPrice !== undefined && filters.minPrice > filters.maxPrice) {
        context.addIssue({
            code: "custom",
            path: ["minPrice"],
            message: "Minimum price must be less than or equal to maximum price",
        });
    }
});

export const suggestQuerySchema = z.object({
    query: z.string().trim().min(2).max(80).regex(/[\p{L}\p{N}]/u),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;
