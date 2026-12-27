import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "./prisma.js";
import { config } from "../config.js";

const isHttpsAuth = config.BETTER_AUTH_URL.startsWith("https://");
const isCrossOriginFrontend =
    new URL(config.FRONTEND_URL).origin !== new URL(config.BETTER_AUTH_URL).origin;
const useCrossSiteCookies = isHttpsAuth && isCrossOriginFrontend;

export const auth = betterAuth({
    database: prismaAdapter(prisma, {
        provider: "postgresql",
    }),
    secret: config.BETTER_AUTH_SECRET,
    baseURL: config.BETTER_AUTH_URL,
    emailAndPassword: {
        enabled: true,
    },
    socialProviders: {
        google: {
            clientId: config.GOOGLE_CLIENT_ID,
            clientSecret: config.GOOGLE_CLIENT_SECRET,
        },
    },
    trustedOrigins: [config.FRONTEND_URL],
    ...(useCrossSiteCookies
        ? {
            advanced: {
                useSecureCookies: true,
                defaultCookieAttributes: {
                    sameSite: "none",
                    secure: true,
                    httpOnly: true,
                    path: "/",
                },
            },
        }
        : {}),
});
