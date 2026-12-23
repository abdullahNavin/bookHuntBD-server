import { prisma } from "../../lib/prisma.js";
import { validateListingReference } from "../../lib/listing-reference.js";
import type { CreateAlertInput, UpdateAlertInput } from "./alerts.schema.js";

function isUniqueConstraintConflict(error: unknown): boolean {
    return error !== null && typeof error === "object" && "code" in error && error.code === "P2002";
}

function findExistingAlert(userId: string, data: CreateAlertInput, listingId: string | undefined) {
    return prisma.priceAlert.findFirst({
        where: listingId
            ? { userId, site: data.site, OR: [{ listingId }, { link: data.link }] }
            : { userId, site: data.site, link: data.link },
    });
}

function rearmExistingAlert(
    existing: NonNullable<Awaited<ReturnType<typeof findExistingAlert>>>,
    data: CreateAlertInput,
    listingId: string | undefined
) {
    const startsNewGeneration = Boolean(existing.notifiedAt) || existing.notificationStatus !== "NOT_REQUIRED";
    return prisma.priceAlert.update({
        where: { id: existing.id },
        data: {
            title: data.title,
            targetPrice: data.targetPrice,
            listingId: listingId ?? existing.listingId,
            isActive: true,
            notifiedAt: null,
            lastError: null,
            checkStatus: "PENDING",
            notificationStatus: "NOT_REQUIRED",
            ...(startsNewGeneration ? { triggerGeneration: { increment: 1 } } : {}),
        },
    });
}

export async function createAlert(userId: string, data: CreateAlertInput) {
    const listingId = await validateListingReference(data.listingId, data.site, data.link);
    const existing = await findExistingAlert(userId, data, listingId);

    if (existing) return rearmExistingAlert(existing, data, listingId);

    try {
        return await prisma.priceAlert.create({
            data: {
                userId,
                listingId,
                ...data,
                checkStatus: "PENDING",
                notificationStatus: "NOT_REQUIRED",
            },
        });
    } catch (error) {
        if (!isUniqueConstraintConflict(error)) throw error;
        const concurrentAlert = await findExistingAlert(userId, data, listingId);
        if (!concurrentAlert) throw error;
        return rearmExistingAlert(concurrentAlert, data, listingId);
    }
}

export async function getAlerts(userId: string) {
    return prisma.priceAlert.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
    });
}

export async function updateAlert(
    userId: string,
    id: string,
    data: UpdateAlertInput
) {
    const alert = await prisma.priceAlert.findFirst({
        where: { id, userId },
    });

    if (!alert) return null;

    const isRearming = data.isActive === true || data.targetPrice !== undefined;
    const startsNewGeneration = isRearming && (Boolean(alert.notifiedAt) || alert.notificationStatus !== "NOT_REQUIRED");

    return prisma.priceAlert.update({
        where: { id },
        data: {
            ...data,
            ...(isRearming ? {
                notifiedAt: null,
                checkStatus: "PENDING",
                lastError: null,
                notificationStatus: "NOT_REQUIRED",
            } : {}),
            ...(startsNewGeneration ? { triggerGeneration: { increment: 1 } } : {}),
        },
    });
}

export async function deleteAlert(userId: string, id: string) {
    const alert = await prisma.priceAlert.findFirst({
        where: { id, userId },
    });

    if (!alert) return null;

    return prisma.priceAlert.delete({
        where: { id },
    });
}
