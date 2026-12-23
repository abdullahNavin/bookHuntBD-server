import assert from "node:assert/strict";
import test from "node:test";
import { filterBengaliQueryResults, hasMultiTermQueryMatch } from "./search-relevance.js";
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
