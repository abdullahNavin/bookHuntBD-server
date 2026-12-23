import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { disabledScrapers, scrapers, withTimeout } from "../../scrapers/index.js";
import { filterBengaliQueryResults, hasMultiTermQueryMatch } from "../../scrapers/search-relevance.js";
import { config } from "../../config.js";
import { normalizeListingUrl } from "./listing-identity.js";
import { normalizeIsbn } from "./isbn.js";
import type { BookResult } from "../../scrapers/index.js";
import type { SearchQuery } from "./books.schema.js";
import { isScraperCircuitOpen, recordScraperFailure, recordScraperSuccess, ScraperCircuitOpenError } from "../../scrapers/circuit-breaker.js";
import { logEvent } from "../../lib/logger.js";

const AFFILIATE_PARAMS = {
    affId: "44ARrOo1928OIAR",
    affs: "30062",
    cma: "604800",
};

const SITE_DOMAINS: Record<string, string> = {
    bookshoper: "bookshoper.com",
    dheebooks: "dheebooks.com",
    boibazar: "boibazar.com",
    harekrokom: "harekrokom.com",
    eboighar: "eboighar.com",
    baatighar: "baatighar.com",
    rokomari: "rokomari.com",
    wafilife: "wafilife.com",
    prothoma: "prothoma.com",
};

interface SearchResponse {
    results: BookResult[];
    cached: boolean;
    failed: string[];
    errors: SearchStoreError[];
    cachedAt: string | null;
    page: number;
    total: number;
    facets: SearchFacets;
    query: string;
    limit: number;
    totalPages: number;
    fetchedAt: string;
}

type SearchFilters = Pick<SearchQuery, "site" | "sort" | "minPrice" | "maxPrice" | "minDiscount" | "stock">;

interface SearchFacets {
    sites: Record<string, number>;
    price: { min: number | null; max: number | null };
    stock: { inStock: number; outOfStock: number; unknown: number };
}

interface SearchStoreError {
    site: string;
    code: "UPSTREAM_TIMEOUT" | "UPSTREAM_ERROR" | "UNSAFE_LISTING" | "UPSTREAM_UNAVAILABLE" | "STORE_DISABLED" | "UPSTREAM_RATE_LIMITED" | "ACCESS_DENIED" | "CIRCUIT_OPEN";
    message: string;
}

function errorsForFailedSites(failedSites: string[]): SearchStoreError[] {
    const disabledSites = new Set(disabledScrapers.map((scraper) => scraper.site));
    return failedSites.map((site) => disabledSites.has(site)
        ? { site, code: "STORE_DISABLED", message: "This bookshop is temporarily unavailable." }
        : { site, code: "UPSTREAM_UNAVAILABLE", message: "This bookshop could not be checked." }
    );
}

interface ListingReference {
    id: string;
    inStock: boolean | null;
}

interface EmptySearchCache {
    failed: string[];
    fetchedAt: string;
}

function isSafeListing(book: BookResult): boolean {
    if (!book || typeof book.title !== "string" || !book.title.trim()) return false;
    if (!Number.isFinite(book.price) || book.price <= 0) return false;
    if (typeof book.link !== "string" || !book.link.trim()) return false;

    const expectedDomain = SITE_DOMAINS[book.site];
    if (!expectedDomain) return false;

    try {
        const url = new URL(book.link);
        const host = url.hostname.toLowerCase();
        const hostMatches = host === expectedDomain || host.endsWith(`.${expectedDomain}`);
        return (url.protocol === "https:" || url.protocol === "http:") && hostMatches && url.pathname !== "/";
    } catch {
        return false;
    }
}

function addAffiliateLinks(results: BookResult[]): BookResult[] {
    return results.map((book) => {
        if (book.site !== "rokomari" || book.affiliateLink) return book;
        const url = new URL(book.link);
        for (const [key, value] of Object.entries(AFFILIATE_PARAMS)) {
            url.searchParams.set(key, value);
        }
        return { ...book, affiliateLink: url.toString() };
    });
}

function createResponse(
    results: BookResult[],
    cached: boolean,
    failed: string[],
    fetchedAt: Date,
    normalizedQuery: string,
    page: number,
    limit: number,
    filters: SearchFilters,
    errors: SearchStoreError[] = failed.map((failedSite) => ({
        site: failedSite,
        code: "UPSTREAM_UNAVAILABLE",
        message: "This bookshop could not be checked.",
    }))
): SearchResponse {
    const { results: filteredResults, facets } = applySearchOptions(addAffiliateLinks(results), filters);
    const total = filteredResults.length;
    const start = (page - 1) * limit;

    return {
        results: filteredResults.slice(start, start + limit),
        cached,
        failed,
        errors,
        cachedAt: cached ? fetchedAt.toISOString() : null,
        page,
        total,
        facets,
        query: normalizedQuery,
        limit,
        totalPages: Math.ceil(total / limit),
        fetchedAt: fetchedAt.toISOString(),
    };
}

function listingKey(site: string, normalizedUrl: string): string {
    return `${site}\u0000${normalizedUrl}`;
}

function normalizeBookText(value: string): string {
    return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

async function getCanonicalBookId(book: BookResult, isbn13: string, isbn10: string | null): Promise<string> {
    const canonicalBook = await prisma.book.upsert({
        where: { isbn13 },
        create: {
            isbn13,
            isbn10,
            title: book.title,
            titleNorm: normalizeBookText(book.title),
            author: book.author,
            authorNorm: book.author ? normalizeBookText(book.author) : null,
            publisher: book.publisher,
            edition: book.edition,
            format: book.format,
            updatedAt: new Date(),
        },
        update: {},
        select: { id: true },
    });
    return canonicalBook.id;
}

async function attachListingIds(results: BookResult[]): Promise<BookResult[]> {
    if (!config.ENABLE_LISTING_IDENTITY) return results;
    const unresolved = results.flatMap((book) => {
        const normalizedUrl = normalizeListingUrl(book.site, book.link);
        return normalizedUrl ? [{ book, normalizedUrl }] : [];
    });
    if (unresolved.length === 0) return results;

    const clauses = unresolved.flatMap(({ book, normalizedUrl }) => [
        { site: book.site, normalizedUrl },
        { site: book.site, url: normalizedUrl },
        { site: book.site, url: book.link },
    ]);

    try {
        const listings = await prisma.listing.findMany({
            where: { OR: clauses },
            select: { id: true, site: true, url: true, normalizedUrl: true, inStock: true },
        });
        const listingsByKey = new Map<string, ListingReference>();
        for (const listing of listings) {
            const normalizedUrl = listing.normalizedUrl ?? normalizeListingUrl(listing.site, listing.url);
            if (normalizedUrl) listingsByKey.set(listingKey(listing.site, normalizedUrl), { id: listing.id, inStock: listing.inStock });
        }

        return results.map((book) => {
            const normalizedUrl = normalizeListingUrl(book.site, book.link);
            const listing = normalizedUrl ? listingsByKey.get(listingKey(book.site, normalizedUrl)) : undefined;
            if (!listing) return book;
            return {
                ...book,
                id: book.id ?? listing.id,
                ...(book.inStock === undefined ? { inStock: listing.inStock } : {}),
            };
        });
    } catch (error) {
        logEvent("warn", "listing.identity_lookup_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
        return results;
    }
}

async function persistListings(results: BookResult[], observedAt: Date): Promise<Map<string, ListingReference>> {
    const uniqueResults = new Map<string, { book: BookResult; normalizedUrl: string }>();
    for (const book of results) {
        const normalizedUrl = normalizeListingUrl(book.site, book.link);
        if (!normalizedUrl) continue;
        uniqueResults.set(listingKey(book.site, normalizedUrl), { book, normalizedUrl });
    }
    if (uniqueResults.size === 0) return new Map();

    const existingRows = await prisma.listing.findMany({
        where: {
            OR: [...uniqueResults.values()].map(({ book, normalizedUrl }) => ({
                site: book.site,
                normalizedUrl,
            })),
        },
        select: { id: true, site: true, normalizedUrl: true, price: true },
    });
    const existingByKey = new Map(
        existingRows.flatMap((row) => row.normalizedUrl
            ? [[listingKey(row.site, row.normalizedUrl), row] as const]
            : [])
    );
    const snapshots: Prisma.PriceSnapshotCreateManyInput[] = [];
    const listingByKey = new Map<string, ListingReference>();

    await Promise.all([...uniqueResults.entries()].map(async ([key, { book, normalizedUrl }]) => {
        const currentPrice = new Prisma.Decimal(book.price.toFixed(2));
        const previousPrice = book.oldPrice !== undefined && Number.isFinite(book.oldPrice)
            ? new Prisma.Decimal(book.oldPrice.toFixed(2))
            : null;
        const existing = existingByKey.get(key);
        const isbn = normalizeIsbn(book.isbn13) ?? normalizeIsbn(book.isbn10);
        const bookId = isbn?.isbn13
            ? await getCanonicalBookId(book, isbn.isbn13, isbn.isbn10)
            : undefined;
        const listing = await prisma.listing.upsert({
            where: { site_normalizedUrl: { site: book.site, normalizedUrl } },
            create: {
                site: book.site,
                url: book.link,
                normalizedUrl,
                title: book.title,
                author: book.author,
                publisher: book.publisher,
                isbn13: isbn?.isbn13 ?? undefined,
                isbn10: isbn?.isbn10 ?? undefined,
                edition: book.edition,
                format: book.format,
                image: book.image,
                price: currentPrice,
                previousPrice,
                inStock: book.inStock,
                bookId,
                lastSeenAt: observedAt,
                lastCheckedAt: observedAt,
            },
            update: {
                url: book.link,
                title: book.title,
                ...(book.author ? { author: book.author } : {}),
                ...(book.publisher ? { publisher: book.publisher } : {}),
                ...(isbn ? { isbn13: isbn.isbn13, isbn10: isbn.isbn10 } : {}),
                ...(book.edition ? { edition: book.edition } : {}),
                ...(book.format ? { format: book.format } : {}),
                ...(book.image ? { image: book.image } : {}),
                ...(book.inStock !== undefined ? { inStock: book.inStock } : {}),
                ...(bookId ? { bookId } : {}),
                price: currentPrice,
                previousPrice,
                lastSeenAt: observedAt,
                lastCheckedAt: observedAt,
            },
            select: { id: true, inStock: true },
        });

        listingByKey.set(key, { id: listing.id, inStock: listing.inStock });
        if (!existing || existing.price?.toFixed(2) !== currentPrice.toFixed(2)) {
            snapshots.push({
                id: randomUUID(),
                listingId: listing.id,
                price: currentPrice,
                seenAt: observedAt,
            });
        }
    }));

    if (snapshots.length > 0) {
        await prisma.priceSnapshot.createMany({ data: snapshots });
    }

    return listingByKey;
}

export async function searchBooks(params: SearchQuery): Promise<SearchResponse> {
    const { query, page, limit } = params;
    const filters: SearchFilters = {
        site: params.site,
        sort: params.sort,
        minPrice: params.minPrice,
        maxPrice: params.maxPrice,
        minDiscount: params.minDiscount,
        stock: params.stock,
    };
    const normalizedQuery = query.toLowerCase().trim();

    // Step 1: use cached retailer listings while they are within their freshness window.
    const cachedResults = await prisma.bookCache.findMany({
        where: {
            query: normalizedQuery,
            expiresAt: { gt: new Date() },
            site: { in: scrapers.map((scraper) => scraper.site) },
        },
        select: {
            id: true,
            query: true,
            site: true,
            title: true,
            author: true,
            publisher: true,
            price: true,
            oldPrice: true,
            discount: true,
            image: true,
            link: true,
            createdAt: true,
            failedSites: true,
        },
    });

    if (cachedResults.length > 0) {
        const mapped: BookResult[] = cachedResults.map((row) => ({
            title: row.title,
            author: row.author ?? undefined,
            publisher: row.publisher ?? undefined,
            price: row.price,
            oldPrice: row.oldPrice ?? undefined,
            discount: row.discount ?? undefined,
            image: row.image ?? undefined,
            link: row.link,
            site: row.site,
        })).filter(isSafeListing);
        const relevantCached = filterBengaliQueryResults(normalizedQuery, mapped);
        const cachedRokomari = relevantCached.filter((book) => book.site === "rokomari");
        // Apply the same guard before cache expiry so older recommendation rows are hidden.
        const cacheSafeResults = cachedRokomari.length > 0 && !hasMultiTermQueryMatch(normalizedQuery, cachedRokomari)
            ? relevantCached.filter((book) => book.site !== "rokomari")
            : relevantCached;
        if (cacheSafeResults.length > 0) {
            const identifiedResults = await attachListingIds(cacheSafeResults);
            const failed = [...new Set([
                ...cachedResults.flatMap((row) => row.failedSites),
                ...disabledScrapers.map((scraper) => scraper.site),
            ])];
            const fetchedAt = cachedResults.reduce(
                (latest, row) => row.createdAt > latest ? row.createdAt : latest,
                cachedResults[0].createdAt
            );

            return createResponse(identifiedResults, true, failed, fetchedAt, normalizedQuery, page, limit, filters, errorsForFailedSites(failed));
        }
    }

    // Empty searches use a short Redis backoff so repeated no-match queries do not fan out again.
    const emptyCacheKey = `book-search:empty:${encodeURIComponent(normalizedQuery)}`;
    try {
        const cachedEmpty = await redis.get(emptyCacheKey);
        if (cachedEmpty) {
            const emptyResult = JSON.parse(cachedEmpty) as EmptySearchCache;
            if (Array.isArray(emptyResult.failed) && emptyResult.fetchedAt) {
                const failed = [...new Set([
                    ...emptyResult.failed,
                    ...disabledScrapers.map((scraper) => scraper.site),
                ])];
                return createResponse([], true, failed, new Date(emptyResult.fetchedAt), normalizedQuery, page, limit, filters, errorsForFailedSites(failed));
            }
        }
    } catch (error) {
        logEvent("warn", "search.empty_cache_read_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
    }

    // Step 2: scrape enabled stores concurrently, skipping retailers whose circuit is open.
    const scraperStartedAt = new Map<string, number>();
    const settled = await Promise.allSettled(scrapers.map((scraper) => {
        if (isScraperCircuitOpen(scraper.site)) {
            return Promise.reject(new ScraperCircuitOpenError(scraper.site));
        }
        scraperStartedAt.set(scraper.site, Date.now());
        return withTimeout((signal) => scraper.search(query, signal), 8000);
    }));

    const results: BookResult[] = [];
    const failed = new Set(disabledScrapers.map((scraper) => scraper.site));
    const storeErrors = new Map<string, SearchStoreError>(
        errorsForFailedSites([...failed]).map((error) => [error.site, error])
    );
    const scraperRuns: Prisma.ScraperRunCreateManyInput[] = [];

    settled.forEach((outcome, index) => {
        const scraper = scrapers[index];
        if (outcome.status === "rejected") {
            failed.add(scraper.site);
            const reason = outcome.reason;
            if (reason instanceof ScraperCircuitOpenError) {
                storeErrors.set(scraper.site, {
                    site: scraper.site,
                    code: "CIRCUIT_OPEN",
                    message: "This bookshop is temporarily unavailable after repeated failures.",
                });
                return;
            }

            const durationMs = Date.now() - (scraperStartedAt.get(scraper.site) ?? Date.now());
            const failure = classifyScraperFailure(reason);
            recordScraperFailure(scraper.site);
            scraperRuns.push({
                id: randomUUID(), site: scraper.site, ok: false, durationMs,
                errorType: failure.errorType, errorMessage: failure.errorType,
                resultCount: 0, validResultCount: 0, query: null,
            });
            storeErrors.set(scraper.site, {
                site: scraper.site,
                code: failure.code,
                message: failure.message,
            });
            return;
        }

        const valid = outcome.value.filter(isSafeListing);
        const relevant = filterBengaliQueryResults(normalizedQuery, valid);
        const durationMs = Date.now() - (scraperStartedAt.get(scraper.site) ?? Date.now());
        const unsafeOnly = outcome.value.length > 0 && valid.length === 0;
        if (unsafeOnly) {
            recordScraperFailure(scraper.site);
            scraperRuns.push({
                id: randomUUID(), site: scraper.site, ok: false, durationMs,
                errorType: "UNSAFE_LISTING", errorMessage: "UNSAFE_LISTING",
                resultCount: outcome.value.length, validResultCount: 0, query: null,
            });
        } else {
            recordScraperSuccess(scraper.site);
            scraperRuns.push({
                id: randomUUID(), site: scraper.site, ok: true, durationMs,
                resultCount: outcome.value.length, validResultCount: relevant.length, query: null,
            });
        }
        results.push(...relevant);
        if (unsafeOnly) {
            failed.add(scraper.site);
            storeErrors.set(scraper.site, {
                site: scraper.site,
                code: "UNSAFE_LISTING",
                message: "This bookshop returned listings that could not be safely verified.",
            });
        }
    });

    if (scraperRuns.length > 0) {
        try {
            await prisma.scraperRun.createMany({ data: scraperRuns });
        } catch {
            logEvent("warn", "scraper.metrics_write_failed", { runCount: scraperRuns.length });
        }
    }

    const failedSites = [...failed];
    const fetchedAt = new Date();
    const listingReferences = config.ENABLE_LISTING_IDENTITY && results.length > 0 ? await persistListings(results, fetchedAt).catch((error) => {
        logEvent("error", "listing.persist_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
        return new Map<string, ListingReference>();
    }) : new Map<string, ListingReference>();
    const identifiedResults = results.map((book) => {
        const normalizedUrl = normalizeListingUrl(book.site, book.link);
        const listing = normalizedUrl ? listingReferences.get(listingKey(book.site, normalizedUrl)) : undefined;
        return listing
            ? { ...book, id: listing.id, ...(book.inStock === undefined ? { inStock: listing.inStock } : {}) }
            : book;
    });

    // Step 3: persist good rows. Partial results expire sooner so failed stores can recover.
    await prisma.bookCache.deleteMany({
        where: {
            query: normalizedQuery,
            expiresAt: { lte: fetchedAt },
        },
    });

    if (identifiedResults.length > 0) {
        const cacheTtlMs = failedSites.length > 0 ? 30 * 60 * 1000 : 24 * 60 * 60 * 1000;
        const expiresAt = new Date(fetchedAt.getTime() + cacheTtlMs);

        await prisma.bookCache.createMany({
            data: identifiedResults.map((book) => ({
                query: normalizedQuery,
                site: book.site,
                title: book.title,
                author: book.author,
                publisher: book.publisher,
                price: book.price,
                oldPrice: book.oldPrice,
                discount: book.discount,
                image: book.image,
                link: book.link,
                ...(config.ENABLE_LISTING_IDENTITY ? { listingId: book.id ?? null } : {}),
                failedSites,
                expiresAt,
            })),
            skipDuplicates: true,
        });
    } else {
        try {
            const backoffSeconds = failedSites.length > 0 ? 90 : 300;
            const cacheEntry: EmptySearchCache = { failed: failedSites, fetchedAt: fetchedAt.toISOString() };
            await redis.set(emptyCacheKey, JSON.stringify(cacheEntry), "EX", backoffSeconds);
        } catch (error) {
            logEvent("warn", "search.empty_cache_write_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
        }
    }

    return createResponse(identifiedResults, false, failedSites, fetchedAt, normalizedQuery, page, limit, filters, [...storeErrors.values()]);
}

export async function suggestBooks(rawQuery: string) {
    const normalizedQuery = normalizeBookText(rawQuery);
    if (normalizedQuery.length < 2) return [];
    const searchableQuery = rawQuery.normalize("NFKC").trim();

    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const rows = await prisma.listing.findMany({
        where: {
            site: { in: scrapers.map((scraper) => scraper.site) },
            lastSeenAt: { gte: cutoff },
            OR: [
                { title: { contains: searchableQuery, mode: "insensitive" } },
                { author: { contains: searchableQuery, mode: "insensitive" } },
            ],
        },
        select: { title: true, author: true, lastSeenAt: true },
        orderBy: { lastSeenAt: "desc" },
        take: 40,
    });

    const unique = new Map<string, { title: string; author: string | null; titleNorm: string; authorNorm: string | null; lastSeenAt: Date }>();
    for (const row of rows) {
        const titleNorm = normalizeBookText(row.title);
        const authorNorm = row.author ? normalizeBookText(row.author) : null;
        const key = `${titleNorm}\u0000${authorNorm ?? ""}`;
        const current = unique.get(key);
        if (!current || row.lastSeenAt > current.lastSeenAt) unique.set(key, { ...row, titleNorm, authorNorm });
    }

    return [...unique.values()]
        .sort((a, b) => {
            const aStarts = a.titleNorm.startsWith(normalizedQuery) || Boolean(a.authorNorm?.startsWith(normalizedQuery));
            const bStarts = b.titleNorm.startsWith(normalizedQuery) || Boolean(b.authorNorm?.startsWith(normalizedQuery));
            return Number(bStarts) - Number(aStarts) || b.lastSeenAt.getTime() - a.lastSeenAt.getTime() || a.title.localeCompare(b.title);
        })
        .slice(0, 8)
        .map(({ title, author }) => ({ title, author }));
}

function classifyScraperFailure(error: unknown): { errorType: string; code: SearchStoreError["code"]; message: string } {
    const message = error instanceof Error ? error.message : "";
    if (/timeout/i.test(message) || (error instanceof Error && error.name === "AbortError")) {
        return { errorType: "TIMEOUT", code: "UPSTREAM_TIMEOUT", message: "This bookshop could not be checked in time." };
    }

    const status = /HTTP\s+(\d{3})/i.exec(message)?.[1];
    if (status === "429") {
        return { errorType: "RATE_LIMITED", code: "UPSTREAM_RATE_LIMITED", message: "This bookshop is temporarily limiting requests." };
    }
    if (status === "401" || status === "403") {
        return { errorType: "ACCESS_DENIED", code: "ACCESS_DENIED", message: "This bookshop refused the request." };
    }
    if (status && Number(status) >= 500) {
        return { errorType: "UPSTREAM_5XX", code: "UPSTREAM_ERROR", message: "This bookshop is temporarily unavailable." };
    }
    return { errorType: "NETWORK_ERROR", code: "UPSTREAM_ERROR", message: "This bookshop could not be checked." };
}

type SortOption = "price_asc" | "price_desc" | "discount_desc" | "site_asc";

function applySearchOptions(
    results: BookResult[],
    filters: SearchFilters
): { results: BookResult[]; facets: SearchFacets } {
    const sites = filters.site
        ? filters.site.split(",").map((value) => value.trim()).filter((value) => value.length > 0)
        : undefined;

    const bySite = sites
        ? results.filter((book) => sites.includes(book.site))
        : results;
    const filtered = bySite.filter((book) => {
        if (filters.minPrice !== undefined && book.price < filters.minPrice) return false;
        if (filters.maxPrice !== undefined && book.price > filters.maxPrice) return false;
        if (filters.minDiscount !== undefined && (book.discount === undefined || book.discount < filters.minDiscount)) return false;
        if (filters.stock === "in_stock" && book.inStock === false) return false;
        if (filters.stock === "out_of_stock" && book.inStock !== false) return false;
        if (filters.stock === "unknown" && book.inStock !== null && book.inStock !== undefined) return false;
        return true;
    });

    const stableTieBreak = (a: BookResult, b: BookResult) =>
        a.site.localeCompare(b.site) || (a.id ?? a.link).localeCompare(b.id ?? b.link);

    const sorted = [...filtered].sort((a, b) => {
        switch (filters.sort as SortOption) {
            case "price_desc":
                return (b.price - a.price) || stableTieBreak(a, b);
            case "discount_desc":
                return ((b.discount ?? 0) - (a.discount ?? 0)) || stableTieBreak(a, b);
            case "site_asc":
                return a.site.localeCompare(b.site) || stableTieBreak(a, b);
            default:
                return (a.price - b.price) || stableTieBreak(a, b);
        }
    });

    const prices = filtered.map((book) => book.price);
    const facets: SearchFacets = {
        sites: {},
        price: { min: prices.length > 0 ? Math.min(...prices) : null, max: prices.length > 0 ? Math.max(...prices) : null },
        stock: { inStock: 0, outOfStock: 0, unknown: 0 },
    };
    for (const book of filtered) {
        facets.sites[book.site] = (facets.sites[book.site] ?? 0) + 1;
        if (book.inStock === true) facets.stock.inStock += 1;
        else if (book.inStock === false) facets.stock.outOfStock += 1;
        else facets.stock.unknown += 1;
    }

    return { results: sorted, facets };
}
