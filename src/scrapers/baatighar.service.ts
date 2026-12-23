import * as cheerio from "cheerio";
import type { Scraper, BookResult } from "./base.scraper.js";
import {
    USER_AGENT,
    MAX_RESULTS_PER_SCRAPER,
    fetchWithNetworkRetry,
    parsePrice,
    calcDiscount,
    jitter,
} from "./base.scraper.js";

interface BaatigharProduct {
    name?: string;
    author_names?: string;
    publisher_names?: string;
    detail?: string;
    detail_strike?: string;
    image_url?: string;
    website_url?: string;
}

function cleanAuthor(value: string | undefined): string | undefined {
    if (!value) return undefined;
    const text = cheerio.load(`<span>${value}</span>`).text().replace(/\s+/g, " ").trim();
    const biographyStart = text.indexOf("(");
    if (biographyStart > 0 && text.length - biographyStart > 100) {
        return text.slice(0, biographyStart).trim() || undefined;
    }
    return text || undefined;
}

export class BaatigharScraper implements Scraper {
    readonly site = "baatighar";

    async search(query: string, signal?: AbortSignal): Promise<BookResult[]> {
        await jitter(200, 800, signal);

        const url = "https://baatighar.com/website/dr_search";
        const payload = {
            jsonrpc: "2.0",
            method: "call",
            params: { term: query, max_nb_chars: 84, options: {} },
            id: 12,
        };

        const response = await fetchWithNetworkRetry(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "User-Agent": USER_AGENT,
            },
            body: JSON.stringify(payload),
            signal,
        });
        if (!response.ok) throw new Error(`[baatighar] HTTP ${response.status}`);
        const data = await response.json();
        const results: BaatigharProduct[] = data?.result?.products?.results;
        if (!Array.isArray(results)) throw new Error("[baatighar] Invalid response shape");

        return results.slice(0, MAX_RESULTS_PER_SCRAPER).map((item) => {
            // Extract new price from HTML snippet
            const $ = cheerio.load(item.detail || "");
            const newPriceText = $("span.oe_currency_value").first().text().trim();
            const price = parsePrice(newPriceText);

            // Extract old price from HTML snippet
            const old$ = cheerio.load(item.detail_strike || "");
            const oldPriceText = old$("span.oe_currency_value")
                .first()
                .text()
                .trim();
            const oldPrice = parsePrice(oldPriceText) || undefined;

            const discount = oldPrice ? calcDiscount(oldPrice, price) : undefined;

            // Strip HTML tags from title (name field contains <span> elements)
            const title$ = cheerio.load(item.name || "");
            const cleanTitle = title$.text().trim() || "Unknown";

            return {
                title: cleanTitle,
                author: cleanAuthor(item.author_names),
                publisher: item.publisher_names || undefined,
                price,
                oldPrice,
                discount,
                image: item.image_url
                    ? `https://baatighar.com${item.image_url}`
                    : undefined,
                link: item.website_url
                    ? `https://baatighar.com${item.website_url}`
                    : "",
                site: this.site,
            };
        });
    }
}
