import { prisma } from "./prisma.js";
import { normalizeListingUrl } from "../modules/books/listing-identity.js";

export class ListingReferenceError extends Error {
    constructor() {
        super("The listing reference does not match this retailer link.");
        this.name = "ListingReferenceError";
    }
}

export async function validateListingReference(
    listingId: string | undefined,
    site: string | undefined,
    link: string
): Promise<string | undefined> {
    if (!listingId) return undefined;

    const listing = await prisma.listing.findUnique({
        where: { id: listingId },
        select: { id: true, site: true, url: true, normalizedUrl: true },
    });
    if (!listing || (site && site !== listing.site)) throw new ListingReferenceError();

    const incoming = normalizeListingUrl(listing.site, link);
    const stored = normalizeListingUrl(listing.site, listing.normalizedUrl ?? listing.url);
    if (!incoming || !stored || incoming !== stored) throw new ListingReferenceError();

    return listing.id;
}
