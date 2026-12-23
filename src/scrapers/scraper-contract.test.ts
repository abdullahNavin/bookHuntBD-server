import assert from "node:assert/strict";
import test from "node:test";
import { BookShoperScraper } from "./bookshoper.service.js";
import { DheeBooksScraper } from "./dheebooks.service.js";
import { BoiBazarScraper } from "./boibazar.service.js";
import { BaatigharScraper } from "./baatighar.service.js";
import { HarekRokomScraper } from "./harekrokom.service.js";
import { EboigharScraper } from "./eboighar.service.js";
import { RokomariScraper } from "./rokomari.service.js";
import { WafilifeScraper } from "./wafilife.service.js";
import { ProthomaScraper } from "./prothoma.service.js";
import type { Scraper } from "./base.scraper.js";

type Fixture = { search: string | unknown; details?: string };

async function runFixture(scraper: Scraper, fixture: Fixture) {
    const originalFetch = globalThis.fetch;
    let callCount = 0;
    globalThis.fetch = (async () => {
        const body = callCount++ === 0 ? fixture.search : fixture.details ?? "";
        return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    try {
        return await scraper.search("Atomic Habits");
    } finally {
        globalThis.fetch = originalFetch;
    }
}

const cases: Array<{ site: string; scraper: Scraper; fixture: Fixture; expectedPrice: number; expectedStock?: boolean }> = [
    {
        site: "bookshoper", scraper: new BookShoperScraper(), expectedPrice: 850,
        fixture: { search: '<div class="book-card"><b class="book_name">Atomic Habits</b><span class="text-success">James Clear</span><a class="a" href="/atomic-habits"><img src="https://bookshoper.com/cover.jpg"/></a><span><b>৳ 850</b><del>৳ 1000</del></span></div>' },
    },
    {
        site: "dheebooks", scraper: new DheeBooksScraper(), expectedPrice: 900,
        fixture: { search: { books: [{ title: "Atomic Habits", author: "James Clear", publication: "Avery", price: 900, bookId: "atomic-test", englishTitle: "atomic-habits", coverImageUrl: "https://dheebooks.com/cover.jpg", stockStatus: "In Stock" }] } }, expectedStock: true,
    },
    {
        site: "boibazar", scraper: new BoiBazarScraper(), expectedPrice: 920,
        fixture: { search: [{ name: "Atomic Habits", authorObj: { name: "James Clear" }, price: 920, previous_price: 1100, image: "/cover.jpg", click_url: "book", seo_url: "atomic-habits" }] },
    },
    {
        site: "baatighar", scraper: new BaatigharScraper(), expectedPrice: 830,
        fixture: { search: { result: { products: { results: [{ name: "<span>Atomic</span> Habits", author_names: "James Clear", publisher_names: "Avery", detail: "<span class=oe_currency_value>৮৩০</span>", detail_strike: "<span class=oe_currency_value>১০০০</span>", image_url: "/cover.jpg", website_url: "/product/atomic-habits" }] } } } },
    },
    {
        site: "harekrokom", scraper: new HarekRokomScraper(), expectedPrice: 800,
        fixture: { search: '<div class="docname"><a href="/book/atomic-test">Atomic</a><img src="/cover.jpg"/><p><b>Atomic Habits</b> - James Clear - Avery</p><span>৳ 850</span></div>', details: '<div class="pro-details-price"><span class="new-price">৳ 800</span><span class="old-price">৳ 1000</span><span class="offer-price">20% off</span></div>' },
    },
    {
        site: "eboighar", scraper: new EboigharScraper(), expectedPrice: 780,
        fixture: { search: '<ul class="s-result"><li><a class="clearfix" href="/book/atomic-test"><img class="s-img" src="https://eboighar.com/cover.jpg"/><span class="s-title">Atomic Habits</span><div class="bk-detail"><span class="s-author">James Clear</span></div><span class="s-amount">৳ 780</span></a></li></ul>', details: '<script id="page_json" type="application/json">[{"workExample":[{"publisher":{"name":"Avery"},"potentialAction":{"expectsAcceptanceOf":{"Price":780}}}]}]</script>' },
    },
    {
        site: "rokomari", scraper: new RokomariScraper(), expectedPrice: 760,
        fixture: { search: '<div class="productGridItem"><a href="/book/atomic-test"><div class="productTitle">Atomic Habits</div><div class="productAuthor">James Clear</div><div class="bookImage"><img src="https://rokomari.com/cover.jpg"/></div><div class="productPricePart"><del>৳ 1000</del><span class="productPrice">৳ 760</span></div><div class="commonBadages"><span>24% Off</span></div></a></div>' },
    },
    {
        site: "wafilife", scraper: new WafilifeScraper(), expectedPrice: 740,
        fixture: { search: { items: [{ id: "atomic-test", PID: "atomic-test", name: "Atomic Habits", slug: "atomic-habits", image: { thumbnail: "https://wafilife.com/cover.jpg" }, price: 1000, sale_price: [740], discount: 26, authors: ["James Clear"], publishers: ["Avery"], inStock: false }] } }, expectedStock: false,
    },
    {
        site: "prothoma", scraper: new ProthomaScraper(), expectedPrice: 720,
        fixture: { search: '<div class="oe_product"><a itemprop="name" content="Atomic Habits"/><a class="oe_product_image_link" href="/shop/atomic-test"/><span class="oe_product_image_img_wrapper"><img src="/cover.jpg"/></span><div class="product_price"><span itemprop="price">৳ 720</span><del><span class="oe_currency_value">900</span></del></div><span class="user-select-none">20% off</span></div>' },
    },
];

for (const { site, scraper, fixture, expectedPrice, expectedStock } of cases) {
    test(`${site} parses its representative retailer response`, async () => {
        const results = await runFixture(scraper, fixture);
        assert.equal(results.length, 1);
        assert.equal(results[0].site, site);
        assert.match(results[0].title, /Atomic Habits/i);
        assert.equal(results[0].price, expectedPrice);
        if (expectedStock !== undefined) assert.equal(results[0].inStock, expectedStock);
        assert.ok(new URL(results[0].link).hostname.endsWith(`${site}.com`), results[0].link);
    });
}

test("baatighar author parsing excludes embedded biography paragraphs", async () => {
    const results = await runFixture(new BaatigharScraper(), {
        search: {
            result: {
                products: {
                    results: [{
                        name: "তিনি ও সে",
                        author_names: "এ কে খন্দকার / A. K. Khandker (Air Vice Marshal (Retd.) Abdul Karim Khandker, Bir Uttom (born 1930) is a former planning minister of the government of Bangladesh.)",
                        detail: "<span class=oe_currency_value>৪৪০</span>",
                        website_url: "/shop/test-book",
                    }],
                },
            },
        },
    });

    assert.equal(results[0]?.author, "এ কে খন্দকার / A. K. Khandker");
});
