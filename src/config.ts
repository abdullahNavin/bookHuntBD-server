import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
    DATABASE_URL: z.string().url(),
    REDIS_URL: z.string().url(),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.string().url(),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    RESEND_API_KEY: z.string().startsWith("re_"),
    ALERT_FROM_EMAIL: z.string().email(),
    NODE_ENV: z
        .enum(["development", "production", "test"])
        .default("development"),
    ENABLE_BACKGROUND_WORKERS: z.enum(["true", "false"]).optional(),
    ENABLE_LISTING_IDENTITY: z.enum(["true", "false"]).optional(),
    ENABLE_CLICK_OUTS: z.enum(["true", "false"]).optional(),
    ENABLE_BOIBAZAR_SCRAPER: z.enum(["true", "false"]).optional(),
    ENABLE_ROKOMARI_SCRAPER: z.enum(["true", "false"]).optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    MAINTENANCE_MODE: z.enum(["true", "false"]).default("false"),
    MAINTENANCE_MESSAGE: z.string().trim().min(1).max(200).default("Some features may be temporarily unavailable while we make improvements."),
    PORT: z.coerce.number().default(3000),
    FRONTEND_URL: z.string().url().default("http://localhost:5173"),
});

const parsedConfig = envSchema.parse(process.env);

export const config = {
    ...parsedConfig,
    ENABLE_BACKGROUND_WORKERS:
        parsedConfig.ENABLE_BACKGROUND_WORKERS === undefined
            ? parsedConfig.NODE_ENV === "production"
            : parsedConfig.ENABLE_BACKGROUND_WORKERS === "true",
    ENABLE_LISTING_IDENTITY: parsedConfig.ENABLE_LISTING_IDENTITY === "true",
    ENABLE_CLICK_OUTS: parsedConfig.ENABLE_CLICK_OUTS === "true",
    ENABLE_BOIBAZAR_SCRAPER: parsedConfig.ENABLE_BOIBAZAR_SCRAPER === "true",
    ENABLE_ROKOMARI_SCRAPER: parsedConfig.ENABLE_ROKOMARI_SCRAPER === "true",
    MAINTENANCE_MODE: parsedConfig.MAINTENANCE_MODE === "true",
};

export type Config = typeof config;
