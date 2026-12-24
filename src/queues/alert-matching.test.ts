import assert from "node:assert/strict";
import test from "node:test";
import {
    buildBookKey,
    doesListingMatchAlert,
    evaluateBookAlertAcrossSites,
    twoYearAlertCutoff,
} from "./alert-matching.js";

test("buildBookKey prefers canonical bookId and otherwise normalizes title+author", () => {
    assert.equal(buildBookKey("atomic habits", "james clear", "uuid-123"), "book:uuid-123");
    assert.equal(buildBookKey("atomic habits", "james clear"), "title:atomic habits|author:james clear");
    assert.equal(buildBookKey("atomic habits", null), "title:atomic habits|author:");
});

test("doesListingMatchAlert matches normalized title and author", () => {
    const alert = { titleNorm: "atomic habits", authorNorm: "james clear" };
    assert.equal(doesListingMatchAlert(alert, { title: "Atomic - Habits!", author: "James Clear" }), true);
    assert.equal(doesListingMatchAlert(alert, { title: "Atomic Habits Workbook", author: "James Clear" }), false);
    assert.equal(doesListingMatchAlert(alert, { title: "Atomic Habits", author: "Different Author" }), false);
});

test("one qualifying enabled retailer triggers alert even if another retailer fails or is above target", () => {
    const evaluation = evaluateBookAlertAcrossSites(
        { titleNorm: "atomic habits", authorNorm: "james clear", targetPrice: 500 },
        [
            { site: "wafilife", ok: false, results: [] },
            {
                site: "baatighar",
                ok: true,
                results: [{ title: "Atomic Habits", author: "James Clear", price: 550, link: "https://baatighar.com/1", site: "baatighar" }],
            },
            {
                site: "prothoma",
                ok: true,
                results: [{ title: "Atomic Habits", author: "James Clear", price: 490, link: "https://prothoma.com/2", site: "prothoma" }],
            },
        ]
    );

    assert.deepEqual(evaluation, {
        status: "QUALIFIED",
        bestPrice: 490,
        bestSite: "prothoma",
        bestLink: "https://prothoma.com/2",
    });
});

test("price equal to target qualifies; price above target does not", () => {
    const equalEval = evaluateBookAlertAcrossSites(
        { titleNorm: "dune", authorNorm: "frank herbert", targetPrice: 500 },
        [{ site: "baatighar", ok: true, results: [{ title: "Dune", author: "Frank Herbert", price: 500, link: "https://baatighar.com/dune", site: "baatighar" }] }]
    );
    assert.equal(equalEval.status, "QUALIFIED");

    const aboveEval = evaluateBookAlertAcrossSites(
        { titleNorm: "dune", authorNorm: "frank herbert", targetPrice: 500 },
        [{ site: "baatighar", ok: true, results: [{ title: "Dune", author: "Frank Herbert", price: 501, link: "https://baatighar.com/dune", site: "baatighar" }] }]
    );
    assert.equal(aboveEval.status, "ABOVE_TARGET");
});

test("out-of-stock qualifying listing does not trigger notification", () => {
    const evaluation = evaluateBookAlertAcrossSites(
        { titleNorm: "dune", authorNorm: "frank herbert", targetPrice: 500 },
        [{ site: "baatighar", ok: true, results: [{ title: "Dune", author: "Frank Herbert", price: 300, inStock: false, link: "https://baatighar.com/dune", site: "baatighar" }] }]
    );
    assert.equal(evaluation.status, "OUT_OF_STOCK");
});

test("twoYearAlertCutoff subtracts exactly two UTC years", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const cutoff = twoYearAlertCutoff(now);
    assert.equal(cutoff.toISOString(), "2024-12-23T12:00:00.000Z");
});
