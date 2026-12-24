import assert from "node:assert/strict";
import test from "node:test";
import {
    filterBengaliQueryResults,
    getTitleRelevance,
    hasMultiTermQueryMatch,
    normalizeSearchText,
    sortResultsByRelevance,
} from "./search-relevance.js";
import type { BookResult } from "./base.scraper.js";

const books: BookResult[] = [
    { title: "তিনি ও সে অনন্যা", author: "হুমায়ূন আহমেদ", price: 220, link: "https://eboighar.com/books/1", site: "eboighar" },
    { title: "সে", author: "ইমদাদুল হক মিলন", price: 150, link: "https://eboighar.com/books/2", site: "eboighar" },
    { title: "১০০ ছড়া ভাষাচিত্র", author: "খালেদ হোসেন", price: 108, link: "https://baatighar.com/books/3", site: "baatighar" },
];

test("Bengali relevance retains complete multi-term matches and drops partial noise", () => {
    assert.deepEqual(filterBengaliQueryResults("তিনি ও সে", books).map((book) => book.title), ["তিনি ও সে অনন্যা"]);
});

test("non-Bengali searches keep retailer translations available", () => {
    assert.equal(filterBengaliQueryResults("Atomic Habits", books), books);
});

test("multi-term relevance must occur in one listing", () => {
    assert.equal(hasMultiTermQueryMatch("Atomic Habits", [
        { ...books[0], title: "Atomic", link: "https://eboighar.com/books/4" },
        { ...books[1], title: "Habits", link: "https://eboighar.com/books/5" },
    ]), false);
});

test("normalizeSearchText strips punctuation and collapses whitespace", () => {
    assert.equal(normalizeSearchText("  Atomic - Habits!!  "), "atomic habits");
    assert.equal(normalizeSearchText("তিনি ও সে।"), "তিনি ও সে");
});

test("exact title match ranks above normalized exact, phrase, partial, and author-only matches", () => {
    const candidates: BookResult[] = [
        { title: "Completely Different Book", author: "Atomic Habits Fan", price: 90, link: "https://wafilife.com/b/1", site: "wafilife" },
        { title: "Habits of Successful People", author: "Someone", price: 120, link: "https://wafilife.com/b/2", site: "wafilife" },
        { title: "Atomic Habits Workbook", author: "James Clear", price: 150, link: "https://wafilife.com/b/3", site: "wafilife" },
        { title: "Atomic - Habits!", author: "James Clear", price: 250, link: "https://wafilife.com/b/4", site: "wafilife" },
        { title: "Atomic Habits", author: "James Clear", price: 450, link: "https://prothoma.com/b/5", site: "prothoma" },
        { title: "Atomic Habits", author: "James Clear", price: 380, link: "https://wafilife.com/b/6", site: "wafilife" },
    ];

    const ranked = sortResultsByRelevance("atomic habits", candidates, "price_asc");
    assert.deepEqual(
        ranked.map((book) => ({ title: book.title, price: book.price })),
        [
            { title: "Atomic Habits", price: 380 },
            { title: "Atomic Habits", price: 450 },
            { title: "Atomic - Habits!", price: 250 },
            { title: "Atomic Habits Workbook", price: 150 },
            { title: "Habits of Successful People", price: 120 },
            { title: "Completely Different Book", price: 90 },
        ]
    );
});

test("organic ranking is unaffected by affiliate links or extra paid-style metadata", () => {
    const plain: BookResult = { title: "Dune", author: "Frank Herbert", price: 500, link: "https://baatighar.com/dune", site: "baatighar" };
    const withAffiliate: BookResult & { sponsored?: boolean } = {
        title: "Dune Companion Guide",
        author: "Other Author",
        price: 100,
        link: "https://rokomari.com/dune-guide",
        affiliateLink: "https://rokomari.com/dune-guide?affId=123",
        site: "rokomari",
        sponsored: true,
    };

    const ranked = sortResultsByRelevance("dune", [withAffiliate, plain], "price_asc");
    assert.equal(ranked[0].title, "Dune");
    assert.equal(getTitleRelevance("dune", plain).tier, 0);
    assert.equal(getTitleRelevance("dune", withAffiliate).tier, 2);
});
