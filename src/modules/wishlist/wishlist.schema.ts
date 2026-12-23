import { z } from "zod";

const httpUrlSchema = z.string().url().refine(
    (value) => value.startsWith("https://") || value.startsWith("http://"),
    "Link must use HTTP or HTTPS"
);

export const addWishlistSchema = z.object({
    listingId: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(240),
    author: z.string().trim().max(160).optional(),
    link: httpUrlSchema,
    image: httpUrlSchema.optional(),
    price: z.number().positive().optional(),
    site: z.string().trim().max(40).optional(),
});

export type AddWishlistInput = z.infer<typeof addWishlistSchema>;
