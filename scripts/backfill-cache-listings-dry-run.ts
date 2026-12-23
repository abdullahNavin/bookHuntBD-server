import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { normalizeListingUrl } from "../src/modules/books/listing-identity.js";

const BATCH_SIZE = 500;

interface CacheCandidate {
    id: string;
    site: string;
    title: string;
    link: string;
    price: number;
    listingId: string | null;
}

interface CandidateGroup {
    rows: number;
    titles: Set<string>;
    prices: Set<number>;
}

const groups = new Map<string, CandidateGroup>();
let scanned = 0;
let invalidIdentity = 0;
let alreadyLinked = 0;
let cursor: string | undefined;

try {
    while (true) {
        const rows: CacheCandidate[] = await prisma.bookCache.findMany({
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
            orderBy: { id: "asc" },
            take: BATCH_SIZE,
            select: { id: true, site: true, title: true, link: true, price: true, listingId: true },
        });

        if (rows.length === 0) break;
        scanned += rows.length;
        cursor = rows[rows.length - 1].id;

        for (const row of rows) {
            if (row.listingId) alreadyLinked += 1;
            const normalizedUrl = normalizeListingUrl(row.site, row.link);
            if (!normalizedUrl) {
                invalidIdentity += 1;
                continue;
            }

            const key = `${row.site}\u0000${normalizedUrl}`;
            const group = groups.get(key) ?? { rows: 0, titles: new Set<string>(), prices: new Set<number>() };
            group.rows += 1;
            group.titles.add(row.title.normalize("NFKC").trim().toLowerCase());
            group.prices.add(Number(row.price.toFixed(2)));
            groups.set(key, group);
        }

        if (rows.length < BATCH_SIZE) break;
    }

    let duplicateRows = 0;
    let conflictingGroups = 0;
    let multiPriceGroups = 0;
    for (const group of groups.values()) {
        duplicateRows += Math.max(0, group.rows - 1);
        if (group.titles.size > 1) conflictingGroups += 1;
        if (group.prices.size > 1) multiPriceGroups += 1;
    }

    const safeIdentityGroups = groups.size - conflictingGroups;
    console.log(JSON.stringify({
        mode: "dry-run; no database writes",
        scannedCacheRows: scanned,
        alreadyLinkedRows: alreadyLinked,
        validRetailerIdentityRows: scanned - invalidIdentity,
        invalidOrUnsupportedIdentityRows: invalidIdentity,
        uniqueRetailerListingCandidates: groups.size,
        duplicateCacheRowsAcrossQueries: duplicateRows,
        titleConflictGroups: conflictingGroups,
        groupsWithMultipleObservedPrices: multiPriceGroups,
        groupsForManualReview: conflictingGroups + multiPriceGroups,
        groupsWithoutTitleConflicts: safeIdentityGroups,
        batchSize: BATCH_SIZE,
    }, null, 2));
} catch (error) {
    console.error("Read-only listing backfill assessment failed.", error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}
