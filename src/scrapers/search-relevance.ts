import type { BookResult } from "./base.scraper.js";

const STOP_WORDS = new Set(["ও", "এবং", "এর", "এ", "কে", "তে", "থেকে", "জন্য", "the", "and", "for", "of"]);

function queryTerms(query: string, minimumLength: number): string[] {
    return query
        .normalize("NFKC")
        .toLowerCase()
        .match(/[\p{L}\p{M}\p{N}]+/gu)
        ?.filter((term) => [...term].length >= minimumLength && !STOP_WORDS.has(term)) ?? [];
}

function searchableText(book: BookResult): string {
    return [book.title, book.author, book.publisher]
        .filter((value): value is string => Boolean(value))
        .join(" ")
        .normalize("NFKC")
        .toLowerCase();
}

export function filterBengaliQueryResults(query: string, books: BookResult[]): BookResult[] {
    if (!/\p{Script=Bengali}/u.test(query)) return books;
    const terms = queryTerms(query, 2);
    if (terms.length === 0) return books;

    const minimumMatches = terms.length === 1 ? 1 : Math.max(2, Math.ceil(terms.length * 0.7));
    return books.filter((book) => {
        const content = searchableText(book);
        const matches = terms.filter((term) => content.includes(term)).length;
        return matches >= minimumMatches;
    });
}

export function normalizeSearchText(value: string): string {
    return value
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
        .trim();
}

export function getTitleRelevance(query: string, book: BookResult): { tier: number; titleTokenCoverage: number } {
    const rawQuery = query.normalize("NFKC").toLowerCase().trim();
    const rawTitle = book.title.normalize("NFKC").toLowerCase().trim();

    if (!rawQuery) return { tier: 5, titleTokenCoverage: 0 };

    // Tier 0: exact title match (case/outer-whitespace insensitive)
    if (rawTitle === rawQuery) {
        return { tier: 0, titleTokenCoverage: 1 };
    }

    const queryNorm = normalizeSearchText(rawQuery);
    const titleNorm = normalizeSearchText(rawTitle);

    if (!queryNorm) return { tier: 5, titleTokenCoverage: 0 };

    // Tier 1: exact normalized title match (harmless punctuation/spacing/case differences)
    if (titleNorm === queryNorm) {
        return { tier: 1, titleTokenCoverage: 1 };
    }

    // Tier 2: strong title prefix or whole-phrase match
    const paddedTitle = ` ${titleNorm} `;
    const paddedQuery = ` ${queryNorm} `;
    if (titleNorm.startsWith(`${queryNorm} `) || paddedTitle.includes(paddedQuery)) {
        return { tier: 2, titleTokenCoverage: 1 };
    }

    // Tier 3 & 4: token overlap in title (do not let weak author/publisher matches outrank title matches)
    const tokens = queryTerms(queryNorm, 1);
    if (tokens.length > 0) {
        const titleTerms = new Set(queryTerms(titleNorm, 1));
        const matchedCount = tokens.filter((token) =>
            titleTerms.has(token) || titleNorm.includes(token)
        ).length;
        const coverage = matchedCount / tokens.length;

        if (matchedCount === tokens.length) {
            return { tier: 3, titleTokenCoverage: 1 };
        }
        if (matchedCount > 0) {
            return { tier: 4, titleTokenCoverage: coverage };
        }
    }

    // Tier 5: fuzzy/partial/non-title match (e.g., author or publisher match only)
    return { tier: 5, titleTokenCoverage: 0 };
}

export type OrganicSortOption = "price_asc" | "price_desc" | "discount_desc" | "site_asc";

export function sortResultsByRelevance(
    query: string,
    results: BookResult[],
    sort: OrganicSortOption = "price_asc"
): BookResult[] {
    const decorated = results.map((book) => ({
        book,
        relevance: getTitleRelevance(query, book),
    }));

    const stableTieBreak = (a: BookResult, b: BookResult) =>
        a.site.localeCompare(b.site) || (a.id ?? a.link).localeCompare(b.id ?? b.link);

    const compareBySort = (a: BookResult, b: BookResult) => {
        switch (sort) {
            case "price_desc":
                return (b.price - a.price) || stableTieBreak(a, b);
            case "discount_desc":
                return ((b.discount ?? 0) - (a.discount ?? 0)) || stableTieBreak(a, b);
            case "site_asc":
                return a.site.localeCompare(b.site) || stableTieBreak(a, b);
            default:
                return (a.price - b.price) || stableTieBreak(a, b);
        }
    };

    return decorated
        .sort((a, b) => {
            if (a.relevance.tier !== b.relevance.tier) {
                return a.relevance.tier - b.relevance.tier;
            }
            if (a.relevance.titleTokenCoverage !== b.relevance.titleTokenCoverage) {
                return b.relevance.titleTokenCoverage - a.relevance.titleTokenCoverage;
            }
            return compareBySort(a.book, b.book);
        })
        .map((entry) => entry.book);
}

export function hasMultiTermQueryMatch(query: string, books: BookResult[]): boolean {
    const terms = queryTerms(query, 2);

    // Do not reject single-term searches because a relevant title may be translated.
    if (terms.length < 2) return true;

    return books.some((book) => {
        const content = searchableText(book);
        const matches = terms.filter((term) => content.includes(term)).length;
        return matches >= Math.min(2, terms.length);
    });
}
