import { prisma } from "../../lib/prisma.js";
import { validateListingReference } from "../../lib/listing-reference.js";
import type { AddWishlistInput } from "./wishlist.schema.js";

export async function addToWishlist(userId: string, data: AddWishlistInput) {
    const listingId = await validateListingReference(data.listingId, data.site, data.link);
    const existing = await prisma.wishlist.findFirst({
        where: listingId
            ? { userId, OR: [{ listingId }, { link: data.link }] }
            : { userId, link: data.link },
    });

    if (existing) {
        if (listingId && existing.listingId !== listingId) {
            return prisma.wishlist.update({ where: { id: existing.id }, data: { listingId } });
        }
        return existing;
    }

    return prisma.wishlist.create({
        data: {
            userId,
            listingId,
            ...data,
        },
    });
}

export async function getWishlist(userId: string) {
    return prisma.wishlist.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
    });
}

export async function removeFromWishlist(userId: string, id: string) {
    // Ensure the item belongs to the user
    const item = await prisma.wishlist.findFirst({
        where: { id, userId },
    });

    if (!item) {
        return null;
    }

    return prisma.wishlist.delete({
        where: { id },
    });
}
