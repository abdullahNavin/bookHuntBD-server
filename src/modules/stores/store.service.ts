import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { allScrapers, type Scraper } from "../../scrapers/index.js";
import { logEvent } from "../../lib/logger.js";

export interface StoreMeta {
    site: string;
    label: string;
    color: string;
    enabled: boolean;
    timeoutMs: number;
    priority: number;
}

const STORE_DEFAULTS: Record<string, Omit<StoreMeta, "site">> = {
    bookshoper: { label: "Bookshoper", color: "#2563eb", enabled: true, timeoutMs: 8000, priority: 1 },
    dheebooks: { label: "Dhee Books", color: "#059669", enabled: true, timeoutMs: 8000, priority: 2 },
    boibazar: { label: "Boibazar", color: "#d97706", enabled: false, timeoutMs: 8000, priority: 3 },
    harekrokom: { label: "Harekrokom", color: "#7c3aed", enabled: true, timeoutMs: 8000, priority: 4 },
    eboighar: { label: "Eboighar", color: "#0d9488", enabled: true, timeoutMs: 8000, priority: 5 },
    baatighar: { label: "Baatighar", color: "#b45309", enabled: true, timeoutMs: 8000, priority: 6 },
    rokomari: { label: "Rokomari", color: "#dc2626", enabled: false, timeoutMs: 8000, priority: 7 },
    wafilife: { label: "Wafilife", color: "#16a34a", enabled: true, timeoutMs: 8000, priority: 8 },
    prothoma: { label: "Prothoma", color: "#e11d48", enabled: true, timeoutMs: 8000, priority: 9 },
};

const STORE_CACHE_TTL_MS = 5000;
let cachedStores: { items: StoreMeta[]; expiresAt: number } | null = null;
let seededDefaults = false;

export function invalidateStoreCache() {
    cachedStores = null;
}

export async function ensureDefaultStores(): Promise<void> {
    if (seededDefaults) return;
    try {
        const now = new Date();
        await Promise.all(
            allScrapers.map((scraper) => {
                const defaults = STORE_DEFAULTS[scraper.site] ?? {
                    label: scraper.site,
                    color: "#235b43",
                    enabled: false,
                    timeoutMs: 8000,
                    priority: 99,
                };
                return prisma.store.upsert({
                    where: { site: scraper.site },
                    create: {
                        site: scraper.site,
                        label: defaults.label,
                        color: defaults.color,
                        enabled: defaults.enabled,
                        timeoutMs: defaults.timeoutMs,
                        priority: defaults.priority,
                        updatedAt: now,
                    },
                    update: {},
                });
            })
        );
        seededDefaults = true;
    } catch (error) {
        logEvent("warn", "stores.seed_failed", { errorType: error instanceof Error ? error.name : "UnknownError" });
    }
}

export async function getStoreStates(): Promise<StoreMeta[]> {
    const now = Date.now();
    if (cachedStores && cachedStores.expiresAt > now) {
        return cachedStores.items;
    }

    try {
        await ensureDefaultStores();
        const rows = await prisma.store.findMany({
            orderBy: [{ priority: "asc" }, { site: "asc" }],
            select: {
                site: true,
                label: true,
                color: true,
                enabled: true,
                timeoutMs: true,
                priority: true,
            },
        });
        const bySite = new Map(rows.map((row) => [row.site, row]));
        const items: StoreMeta[] = allScrapers.map((scraper) => {
            const row = bySite.get(scraper.site);
            if (row) return row;
            const defaults = STORE_DEFAULTS[scraper.site] ?? {
                label: scraper.site,
                color: "#235b43",
                enabled: false,
                timeoutMs: 8000,
                priority: 99,
            };
            return { site: scraper.site, ...defaults };
        });
        cachedStores = { items, expiresAt: now + STORE_CACHE_TTL_MS };
        return items;
    } catch {
        return allScrapers.map((scraper) => {
            const defaults = STORE_DEFAULTS[scraper.site] ?? {
                label: scraper.site,
                color: "#235b43",
                enabled: false,
                timeoutMs: 8000,
                priority: 99,
            };
            return { site: scraper.site, ...defaults };
        });
    }
}

export async function getActiveScrapers(): Promise<{
    enabled: Scraper[];
    disabled: Scraper[];
    stores: StoreMeta[];
}> {
    const stores = await getStoreStates();
    const enabledSet = new Set(stores.filter((store) => store.enabled).map((store) => store.site));
    return {
        enabled: allScrapers.filter((scraper) => enabledSet.has(scraper.site)),
        disabled: allScrapers.filter((scraper) => !enabledSet.has(scraper.site)),
        stores,
    };
}

export async function setStoreEnabled(
    site: string,
    enabled: boolean,
    actorId: string,
    requestId?: string
): Promise<StoreMeta | null> {
    const scraper = allScrapers.find((candidate) => candidate.site === site);
    if (!scraper) return null;

    await ensureDefaultStores();
    const now = new Date();
    const defaults = STORE_DEFAULTS[site] ?? {
        label: site,
        color: "#235b43",
        enabled: false,
        timeoutMs: 8000,
        priority: 99,
    };

    const updated = await prisma.$transaction(async (tx) => {
        const store = await tx.store.upsert({
            where: { site },
            create: {
                site,
                label: defaults.label,
                color: defaults.color,
                enabled,
                timeoutMs: defaults.timeoutMs,
                priority: defaults.priority,
                updatedAt: now,
            },
            update: {
                enabled,
                updatedAt: now,
            },
            select: {
                site: true,
                label: true,
                color: true,
                enabled: true,
                timeoutMs: true,
                priority: true,
            },
        });

        await tx.auditLog.create({
            data: {
                id: randomUUID(),
                actorId,
                action: enabled ? "STORE_ENABLED" : "STORE_DISABLED",
                target: `store:${site}`,
                summary: `${enabled ? "Enabled" : "Disabled"} retailer integration ${site}`,
                requestId: requestId ?? null,
            },
        });

        return store;
    });

    invalidateStoreCache();
    return updated;
}
