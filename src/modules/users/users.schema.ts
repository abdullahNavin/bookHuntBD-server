import { z } from "zod";

export const profileUpdateSchema = z.object({
    name: z.string().trim().min(1).max(80).optional(),
    image: z.string().url().max(2048).nullable().optional(),
}).refine((value) => value.name !== undefined || value.image !== undefined, {
    message: "At least one profile field is required",
});

export const emailPreferencesSchema = z.object({
    emailAlertsPaused: z.boolean(),
});

export const unsubscribeTokenSchema = z.object({
    token: z.string().min(32).max(128),
});
