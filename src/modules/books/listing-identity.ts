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

const TRACKING_PARAMETER = /^(?:utm_.+|aff(?:id|s)?|cma|ref|source|tag|fbclid|gclid|mc_[a-z]+|tracking|clickid)$/i;

/** Build a retailer-scoped product URL suitable for a stable listing key. */
export function normalizeListingUrl(site: string, rawUrl: string): string | null {
    const expectedDomain = SITE_DOMAINS[site];
    if (!expectedDomain) return null;

    try {
        const url = new URL(rawUrl);
        const host = url.hostname.toLowerCase().replace(/^www\./, "");
        if (
            (url.protocol !== "https:" && url.protocol !== "http:") ||
            (host !== expectedDomain && !host.endsWith(`.${expectedDomain}`)) ||
            url.pathname === "/"
        ) return null;

        url.protocol = "https:";
        url.hostname = host;
        url.hash = "";
        for (const key of [...url.searchParams.keys()]) {
            if (TRACKING_PARAMETER.test(key)) url.searchParams.delete(key);
        }
        url.searchParams.sort();
        if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
        return url.toString();
    } catch {
        return null;
    }
}
