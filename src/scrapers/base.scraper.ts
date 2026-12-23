// ─── Scraper Interface & Helpers ────────────────────────────────────

export interface BookResult {
    /** Stable retailer-listing ID, present after a listing has been persisted. */
    id?: string;
    title: string;
    author?: string;
    publisher?: string;
    price: number;
    oldPrice?: number;
    discount?: number;
    inStock?: boolean | null;
    isbn13?: string;
    isbn10?: string;
    edition?: string;
    format?: string;
    image?: string;
    link: string;
    site: string;
    affiliateLink?: string;
}

export interface Scraper {
    readonly site: string;
    search(query: string, signal?: AbortSignal): Promise<BookResult[]>;
}

// ─── Timeout wrapper ────────────────────────────────────────────────

export function withTimeout<T>(
    operation: Promise<T> | ((signal: AbortSignal) => Promise<T>),
    ms: number
): Promise<T> {
    const controller = new AbortController();
    const task = typeof operation === "function"
        ? Promise.resolve().then(() => operation(controller.signal))
        : operation;

    return new Promise((resolve, reject) => {
        const timer = setTimeout(
            () => {
                controller.abort();
                reject(new Error(`Timeout after ${ms}ms`));
            },
            ms
        );
        task
            .then((val) => {
                clearTimeout(timer);
                resolve(val);
            })
            .catch((err) => {
                clearTimeout(timer);
                reject(err);
            });
    });
}

// ─── Jitter delay ───────────────────────────────────────────────────

export function jitter(minMs = 200, maxMs = 800, signal?: AbortSignal): Promise<void> {
    const delay = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error("Scrape aborted"));
            return;
        }

        const finish = () => {
            signal?.removeEventListener("abort", abort);
            resolve();
        };
        const abort = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            reject(new Error("Scrape aborted"));
        };
        const timer = setTimeout(finish, delay);
        signal?.addEventListener("abort", abort, { once: true });
    });
}

// ─── Shared User-Agent ──────────────────────────────────────────────

export const USER_AGENT =
    "BookHuntBD/2.0 (book price comparison; contact@bookhuntbd.com)";

// ─── Result cap ─────────────────────────────────────────────────────

export const MAX_RESULTS_PER_SCRAPER = 5;

function isRetryableNetworkError(error: unknown): boolean {
    if (error instanceof TypeError) return true;
    if (!error || typeof error !== "object" || !("code" in error)) return false;
    return ["ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENETUNREACH", "ETIMEDOUT"].includes(String(error.code));
}

export async function fetchWithNetworkRetry(
    input: string | URL,
    init?: RequestInit,
    fetcher: typeof fetch = fetch
): Promise<Response> {
    const signal = init?.signal ?? undefined;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            return await fetcher(input, init);
        } catch (error) {
            if (attempt === 2 || signal?.aborted || !isRetryableNetworkError(error)) throw error;
            await jitter(250, 600, signal);
        }
    }
    throw new Error("Network retry exhausted");
}

// ─── Price parser helper ────────────────────────────────────────────

export function parsePrice(text: string): number {
    const normalized = text
        .replace(/[০-৯]/g, (digit) => String("০১২৩৪৫৬৭৮৯".indexOf(digit)))
        .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
    const cleaned = normalized.replace(/[^\d.]/g, "");
    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : num;
}

export function parseStockStatus(value: string | boolean | null | undefined): boolean | null {
    if (typeof value === "boolean") return value;
    if (typeof value !== "string") return null;
    const normalized = value.normalize("NFKC").toLowerCase().replace(/[\s_-]+/g, " ").trim();
    if (!normalized) return null;
    if (/^(?:false|0|no|unavailable|not available|out of stock|stock out|sold out|স্টক নেই|স্টকে নেই)$/.test(normalized)) return false;
    if (/^(?:true|1|yes|available|in stock|instock|stock available|স্টকে আছে|মজুদ আছে)$/.test(normalized)) return true;
    return null;
}

export function calcDiscount(
    oldPrice: number,
    newPrice: number
): number | undefined {
    if (oldPrice > 0 && newPrice > 0 && oldPrice > newPrice) {
        return Math.round(((oldPrice - newPrice) / oldPrice) * 100);
    }
    return undefined;
}
