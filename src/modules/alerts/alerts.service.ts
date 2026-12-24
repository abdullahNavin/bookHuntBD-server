import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { validateListingReference } from "../../lib/listing-reference.js";
import { normalizeSearchText } from "../../scrapers/search-relevance.js";
import { buildBookKey } from "../../queues/alert-matching.js";
import type { CreateAlertInput, UpdateAlertInput } from "./alerts.schema.js";

function isUniqueConstraintConflict(error: unknown): boolean {
    return error !== null && typeof error === "object" && "code" in error && error.code === "P2002";
}

function serializeAlert<T extends { targetPrice: Prisma.Decimal; lastKnownPrice: Prisma.Decimal | null }>(alert: T) {
    return {
        ...alert,
        targetPrice: Number(alert.targetPrice),
        lastKnownPrice: alert.lastKnownPrice !== null ? Number(alert.lastKnownPrice) : null,
    };
}

async function resolveBookAndListing(data: CreateAlertInput) {
    let listingId: string | undefined;
    let bookId = data.bookId;

    if (data.listingId && data.site && data.link) {
        listingId = await validateListingReference(data.listingId, data.site, data.link);
        if (!bookId && listingId) {
            const listing = await prisma.listing.findUnique({
                where: { id: listingId },
                select: { bookId: true },
            });
            bookId = listing?.bookId ?? undefined;
        }
    }

    if (bookId) {
        const book = await prisma.book.findUnique({
            where: { id: bookId },
            select: { id: true },
        });
        if (!book) bookId = undefined;
    }

    const titleNorm = normalizeSearchText(data.title) || data.title.trim().toLowerCase();
    const authorNorm = data.author ? normalizeSearchText(data.author) || null : null;
    const bookKey = buildBookKey(titleNorm, authorNorm, bookId);

    return { bookId, listingId, titleNorm, authorNorm, bookKey };
}

function findExistingAlert(userId: string, bookKey: string) {
    return prisma.priceAlert.findUnique({
        where: { userId_bookKey: { userId, bookKey } },
    });
}

function rearmExistingAlert(
    existing: NonNullable<Awaited<ReturnType<typeof findExistingAlert>>>,
    data: CreateAlertInput,
    resolved: Awaited<ReturnType<typeof resolveBookAndListing>>
) {
    const startsNewGeneration = Boolean(existing.notifiedAt) || existing.notificationStatus !== "NOT_REQUIRED";
    return prisma.priceAlert.update({
        where: { id: existing.id },
        data: {
            title: data.title,
            author: data.author ?? existing.author,
            titleNorm: resolved.titleNorm,
            authorNorm: resolved.authorNorm,
            bookId: resolved.bookId ?? existing.bookId,
            listingId: resolved.listingId ?? existing.listingId,
            targetPrice: new Prisma.Decimal(data.targetPrice.toFixed(2)),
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
    const resolved = await resolveBookAndListing(data);
    const existing = await findExistingAlert(userId, resolved.bookKey);

    if (existing) {
        return serializeAlert(await rearmExistingAlert(existing, data, resolved));
    }

    try {
        const created = await prisma.priceAlert.create({
            data: {
                userId,
                bookId: resolved.bookId,
                bookKey: resolved.bookKey,
                listingId: resolved.listingId,
                title: data.title,
                author: data.author ?? null,
                titleNorm: resolved.titleNorm,
                authorNorm: resolved.authorNorm,
                targetPrice: new Prisma.Decimal(data.targetPrice.toFixed(2)),
                link: data.link ?? null,
                site: data.site ?? null,
                checkStatus: "PENDING",
                notificationStatus: "NOT_REQUIRED",
            },
        });
        return serializeAlert(created);
    } catch (error) {
        if (!isUniqueConstraintConflict(error)) throw error;
        const concurrentAlert = await findExistingAlert(userId, resolved.bookKey);
        if (!concurrentAlert) throw error;
        return serializeAlert(await rearmExistingAlert(concurrentAlert, data, resolved));
    }
}

export async function getAlerts(userId: string) {
    const alerts = await prisma.priceAlert.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
    });
    return alerts.map(serializeAlert);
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

    const updated = await prisma.priceAlert.update({
        where: { id },
        data: {
            ...(data.targetPrice !== undefined ? { targetPrice: new Prisma.Decimal(data.targetPrice.toFixed(2)) } : {}),
            ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
            ...(isRearming ? {
                notifiedAt: null,
                checkStatus: "PENDING",
                lastError: null,
                notificationStatus: "NOT_REQUIRED",
            } : {}),
            ...(startsNewGeneration ? { triggerGeneration: { increment: 1 } } : {}),
        },
    });
    return serializeAlert(updated);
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
