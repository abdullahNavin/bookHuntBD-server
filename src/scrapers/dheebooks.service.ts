import type { Scraper, BookResult } from "./base.scraper.js";
import {
    USER_AGENT,
    MAX_RESULTS_PER_SCRAPER,
    fetchWithNetworkRetry,
    jitter,
    parseStockStatus,
} from "./base.scraper.js";

interface DheeBook {
    title?: string;
    author?: string;
    publication?: string;
    retailDiscount?: number;
    price?: number;
    bookId?: string;
    englishTitle?: string;
    coverImageUrl?: string;
    stockStatus?: string;
}

export class DheeBooksScraper implements Scraper {
    readonly site = "dheebooks";

    async search(query: string, signal?: AbortSignal): Promise<BookResult[]> {
        await jitter(200, 800, signal);

        const searchUrl = `https://server.dheebooks.com/search-books?name=${encodeURIComponent(query)}&editPage=false`;
        const response = await fetchWithNetworkRetry(searchUrl, {
            headers: {
                "User-Agent": USER_AGENT,
                Accept: "application/json",
                Origin: "https://dheebooks.com",
                Referer: "https://dheebooks.com/",
            },
            signal,
        });
        if (!response.ok) throw new Error(`[dheebooks] HTTP ${response.status}`);
        const data = await response.json();

        if (!Array.isArray(data?.books)) throw new Error("[dheebooks] Invalid response shape");

        return (data.books as DheeBook[])
            .slice(0, MAX_RESULTS_PER_SCRAPER)
            .map((book) => ({
                title: book.title || "Unknown",
                author: book.author || undefined,
                publisher: book.publication || undefined,
                discount: book.retailDiscount || undefined,
                price: book.price || 0,
                inStock: parseStockStatus(book.stockStatus),
                link: book.bookId
                    ? `https://www.dheebooks.com/book-details/${book.bookId}/${book.englishTitle ?? ""}`
                    : "",
                image: book.coverImageUrl || undefined,
                site: this.site,
            }));
    }
}
