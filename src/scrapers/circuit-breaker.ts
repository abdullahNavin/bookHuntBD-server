export const SCRAPER_CIRCUIT_FAILURE_THRESHOLD = 3;
export const SCRAPER_CIRCUIT_OPEN_MS = 2 * 60 * 1000;

type CircuitState = { consecutiveFailures: number; openUntil: number };
const circuits = new Map<string, CircuitState>();

export class ScraperCircuitOpenError extends Error {
    constructor(site: string) {
        super(`Circuit open for ${site}`);
        this.name = "ScraperCircuitOpenError";
    }
}

export function isScraperCircuitOpen(site: string, now = Date.now()): boolean {
    const state = circuits.get(site);
    if (!state) return false;
    if (state.openUntil <= now) {
        circuits.delete(site);
        return false;
    }
    return state.openUntil > 0;
}

export function getScraperCircuitSnapshot(site: string, now = Date.now()) {
    const state = circuits.get(site);
    if (!state || state.openUntil <= now) {
        if (state) circuits.delete(site);
        return { open: false, consecutiveFailures: state?.consecutiveFailures ?? 0, retryAt: null as string | null };
    }
    return {
        open: state.openUntil > 0,
        consecutiveFailures: state.consecutiveFailures,
        retryAt: state.openUntil > now ? new Date(state.openUntil).toISOString() : null,
    };
}

export function recordScraperSuccess(site: string): void {
    circuits.delete(site);
}

export function recordScraperFailure(site: string, now = Date.now()): boolean {
    const state = circuits.get(site) ?? { consecutiveFailures: 0, openUntil: 0 };
    state.consecutiveFailures += 1;
    if (state.consecutiveFailures >= SCRAPER_CIRCUIT_FAILURE_THRESHOLD) {
        const newlyOpened = state.openUntil <= now;
        state.openUntil = now + SCRAPER_CIRCUIT_OPEN_MS;
        circuits.set(site, state);
        return newlyOpened;
    }
    circuits.set(site, state);
    return false;
}
