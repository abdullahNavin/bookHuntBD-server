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
