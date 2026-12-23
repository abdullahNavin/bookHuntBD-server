import assert from "node:assert/strict";
import test from "node:test";
import { fetchWithNetworkRetry, parseStockStatus } from "./base.scraper.js";

test("a transient network failure gets one bounded retry", async () => {
    let calls = 0;
    const response = new Response("ok", { status: 200 });
    const result = await fetchWithNetworkRetry("https://books.example/search", {}, async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("fetch failed");
        return response;
    });
    assert.equal(calls, 2);
    assert.equal(result.status, 200);
});

test("an aborted scrape does not retry", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    await assert.rejects(
        fetchWithNetworkRetry("https://books.example/search", { signal: controller.signal }, async () => {
            calls += 1;
            throw new TypeError("fetch failed");
        })
    );
    assert.equal(calls, 1);
});

test("HTTP rate-limit responses are returned without a retry", async () => {
    let calls = 0;
    const response = new Response("limited", { status: 429 });
    const result = await fetchWithNetworkRetry("https://books.example/search", {}, async () => {
        calls += 1;
        return response;
    });
    assert.equal(result.status, 429);
    assert.equal(calls, 1);
});

test("stock parsing preserves affirmative, negative, and unknown states", () => {
    assert.equal(parseStockStatus(true), true);
    assert.equal(parseStockStatus("In Stock"), true);
    assert.equal(parseStockStatus("স্টকে আছে"), true);
    assert.equal(parseStockStatus("Out of stock"), false);
    assert.equal(parseStockStatus("not available"), false);
    assert.equal(parseStockStatus("Ships in 3 days"), null);
    assert.equal(parseStockStatus(undefined), null);
});
