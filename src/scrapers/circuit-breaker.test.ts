import assert from "node:assert/strict";
import test from "node:test";
import {
    isScraperCircuitOpen,
    recordScraperFailure,
    recordScraperSuccess,
    SCRAPER_CIRCUIT_OPEN_MS,
} from "./circuit-breaker.js";

test("a retailer opens after three consecutive failures and recovers after the cooldown", () => {
    const site = `qa-${Date.now()}`;
    const now = 1_000_000;
    assert.equal(isScraperCircuitOpen(site, now), false);
    assert.equal(recordScraperFailure(site, now), false);
    assert.equal(recordScraperFailure(site, now + 1), false);
    assert.equal(recordScraperFailure(site, now + 2), true);
    assert.equal(isScraperCircuitOpen(site, now + 3), true);
    assert.equal(isScraperCircuitOpen(site, now + SCRAPER_CIRCUIT_OPEN_MS + 2), false);
});

test("a successful scrape closes a partially failing circuit", () => {
    const site = `qa-success-${Date.now()}`;
    recordScraperFailure(site, 10);
    recordScraperFailure(site, 11);
    recordScraperSuccess(site);
    assert.equal(isScraperCircuitOpen(site, 12), false);
});
