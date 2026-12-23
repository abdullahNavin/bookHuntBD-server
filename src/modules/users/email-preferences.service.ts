import { randomBytes } from "node:crypto";
import { prisma } from "../../lib/prisma.js";

export async function ensureEmailPauseToken(userId: string): Promise<string> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { emailPauseToken: true },
    });
    if (!user) throw new Error("User not found");
    if (user.emailPauseToken) return user.emailPauseToken;

    const candidate = randomBytes(32).toString("base64url");
    await prisma.user.updateMany({
        where: { id: userId, emailPauseToken: null },
        data: { emailPauseToken: candidate },
    });
    const refreshed = await prisma.user.findUnique({
        where: { id: userId },
        select: { emailPauseToken: true },
    });
    if (!refreshed?.emailPauseToken) throw new Error("Could not create email preference token");
    return refreshed.emailPauseToken;
}

export async function getEmailPreferences(userId: string) {
    return prisma.user.findUnique({
        where: { id: userId },
        select: { emailAlertsPaused: true },
    });
}

export async function setEmailAlertsPaused(userId: string, paused: boolean) {
    return prisma.user.update({
        where: { id: userId },
        data: {
            emailAlertsPaused: paused,
            ...(paused ? { emailPauseToken: null } : {}),
        },
        select: { emailAlertsPaused: true },
    });
}

export async function pauseEmailAlertsWithToken(token: string): Promise<boolean> {
    const result = await prisma.user.updateMany({
        where: { emailPauseToken: token },
        data: { emailAlertsPaused: true, emailPauseToken: null },
    });
    return result.count > 0;
}
