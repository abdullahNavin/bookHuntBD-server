import { z } from "zod";

export const adminOverviewQuerySchema = z.object({
    days: z.coerce.number().int().refine((value) => [1, 7, 30].includes(value)).default(7),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type AdminOverviewQuery = z.infer<typeof adminOverviewQuerySchema>;
