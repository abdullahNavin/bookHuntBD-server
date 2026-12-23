import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";

type DuplicateGroupCount = {
    identityKind: "listing" | "link";
    duplicateGroups: number;
    duplicateRows: number;
};

try {
    const groups = await prisma.$queryRaw<DuplicateGroupCount[]>`
        WITH duplicate_groups AS (
            SELECT 'listing'::text AS "identityKind", COUNT(*)::int AS row_count
            FROM "PriceAlert"
            WHERE "listingId" IS NOT NULL
            GROUP BY "userId", site, "listingId"
            HAVING COUNT(*) > 1
            UNION ALL
            SELECT 'link'::text AS "identityKind", COUNT(*)::int AS row_count
            FROM "PriceAlert"
            GROUP BY "userId", site, link
            HAVING COUNT(*) > 1
        )
        SELECT
            "identityKind",
            COUNT(*)::int AS "duplicateGroups",
            COALESCE(SUM(row_count), 0)::int AS "duplicateRows"
        FROM duplicate_groups
        GROUP BY "identityKind"
    `;

    const [linkSize] = await prisma.$queryRaw<Array<{ maxLinkBytes: number | null }>>`
        SELECT MAX(octet_length(link))::int AS "maxLinkBytes" FROM "PriceAlert"
    `;
    const result = {
        duplicateGroups: groups.reduce((total, group) => total + group.duplicateGroups, 0),
        duplicateRows: groups.reduce((total, group) => total + group.duplicateRows, 0),
        maxLinkBytes: linkSize.maxLinkBytes ?? 0,
        byIdentity: groups,
    };
    console.log(JSON.stringify(result, null, 2));
} catch (error) {
    console.error(error instanceof Error ? error.message : "Alert duplicate audit failed.");
    process.exitCode = 1;
} finally {
    await prisma.$disconnect();
}
