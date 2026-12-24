import { normalizeSearchText } from "../scrapers/search-relevance.js";
import type { BookResult } from "../scrapers/base.scraper.js";

export function buildBookKey(
    titleNorm: string,
    authorNorm: string | null | undefined,
    bookId?: string | null
): string {
    if (bookId) return `book:${bookId}`;
    return `title:${titleNorm}|author:${authorNorm ?? ""}`;
}

export function doesListingMatchAlert(
    alert: { titleNorm: string; authorNorm: string | null },
    listing: Pick<BookResult, "title" | "author">
): boolean {
    const listingTitleNorm = normalizeSearchText(listing.title);
    if (!listingTitleNorm || listingTitleNorm !== alert.titleNorm) {
        return false;
    }

    if (alert.authorNorm && listing.author) {
        const listingAuthorNorm = normalizeSearchText(listing.author);
        if (
            listingAuthorNorm &&
            listingAuthorNorm !== alert.authorNorm &&
            !listingAuthorNorm.includes(alert.authorNorm) &&
            !alert.authorNorm.includes(listingAuthorNorm)
        ) {
            return false;
        }
    }

    return true;
}

export interface SiteSearchOutcome {
    site: string;
    ok: boolean;
    results: BookResult[];
}

export interface AlertMatchEvaluation {
    status: "QUALIFIED" | "ABOVE_TARGET" | "OUT_OF_STOCK" | "NO_MATCH";
    bestPrice?: number;
    bestSite?: string;
    bestLink?: string;
}

function toPaisa(amount: number): number {
    return Math.round(amount * 100);
}

export function evaluateBookAlertAcrossSites(
    alert: { titleNorm: string; authorNorm: string | null; targetPrice: number },
    outcomes: SiteSearchOutcome[]
): AlertMatchEvaluation {
    const targetPaisa = toPaisa(alert.targetPrice);
    let bestInStock: BookResult | null = null;
    let bestOutOfStock: BookResult | null = null;

    for (const outcome of outcomes) {
        if (!outcome.ok) continue;

        for (const result of outcome.results) {
            if (!Number.isFinite(result.price) || result.price <= 0) continue;
            if (!result.link || typeof result.link !== "string") continue;
            if (!doesListingMatchAlert(alert, result)) continue;

            if (result.inStock === false) {
                if (!bestOutOfStock || result.price < bestOutOfStock.price) {
                    bestOutOfStock = result;
                }
            } else {
                if (!bestInStock || result.price < bestInStock.price) {
                    bestInStock = result;
                }
            }
        }
    }

    if (bestInStock) {
        const qualified = toPaisa(bestInStock.price) <= targetPaisa;
        return {
            status: qualified ? "QUALIFIED" : "ABOVE_TARGET",
            bestPrice: bestInStock.price,
            bestSite: bestInStock.site,
            bestLink: bestInStock.link,
        };
    }

    if (bestOutOfStock) {
        return {
            status: "OUT_OF_STOCK",
            bestPrice: bestOutOfStock.price,
            bestSite: bestOutOfStock.site,
            bestLink: bestOutOfStock.link,
        };
    }

    return { status: "NO_MATCH" };
}

export function twoYearAlertCutoff(now = new Date()): Date {
    const cutoff = new Date(now);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
    return cutoff;
}
