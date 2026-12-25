import { z } from "zod";
import { PROMOTION_KEYS } from "./promotions.service.js";

export const adminOverviewQuerySchema = z.object({
    days: z.coerce.number().int().refine((value) => [1, 7, 30].includes(value)).default(7),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const adminListQuerySchema = z.object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    query: z.string().trim().max(120).optional(),
});

export const adminInquiryQuerySchema = z.object({
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    status: z.enum(["NEW", "REVIEWED", "ARCHIVED"]).optional(),
});

export const updateInquiryParamsSchema = z.object({
    id: z.string().uuid(),
});

export const updateInquiryBodySchema = z.object({
    status: z.enum(["NEW", "REVIEWED", "ARCHIVED"]),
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
