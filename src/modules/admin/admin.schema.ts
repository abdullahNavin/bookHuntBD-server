import { z } from "zod";
import { PROMOTION_KEYS } from "./promotions.service.js";

export const adminOverviewQuerySchema = z.object({
    days: z.coerce.number().int().refine((value) => [1, 7, 30].includes(value)).default(7),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const toggleStoreParamsSchema = z.object({
    site: z.string().trim().min(1).max(60),
});

export const toggleStoreBodySchema = z.object({
    enabled: z.boolean(),
});

export const promotionParamsSchema = z.object({
    key: z.enum(PROMOTION_KEYS),
});

export type AdminOverviewQuery = z.infer<typeof adminOverviewQuerySchema>;
