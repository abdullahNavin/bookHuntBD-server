# Search and listing API contract

**Status:** Compatibility baseline, persistent listing identity, server filters, facets, and gated click-through are implemented and migrated to the confirmed non-production database.
**Compatibility policy:** Existing clients may continue reading the current fields while new optional fields are rolled out.

## Search endpoint

`GET /api/books/search`

| Parameter | Type | Rules | Default |
| --- | --- | --- | --- |
| `query` | string | Trimmed, 1–200 characters | Required |
| `page` | integer | At least 1 | `1` |
| `limit` | integer | 1–50 | `10` |
| `site` | comma-separated site keys | Exact registered scraper keys; empty entries ignored | All enabled sites |
| `sort` | enum | `price_asc`, `price_desc`, `discount_desc`, `site_asc` | `price_asc` |
| `minPrice` | non-negative decimal | Inclusive lower bound in BDT; must not exceed `maxPrice` | None |
| `maxPrice` | non-negative decimal | Inclusive upper bound in BDT | None |
| `minDiscount` | integer 0–100 | Listings with unknown discount are excluded | None |
| `stock` | enum | `in_stock`, `out_of_stock`, `unknown`; `in_stock` retains unknown stock and labels it unconfirmed | Any |

Unknown query parameters are ignored by the current validator. Invalid known parameters return HTTP 400 with the existing validation error envelope. Invalid retailer keys return HTTP 400.

## Current response

```json
{
  "results": [
    {
      "title": "Atomic Habits",
      "author": "James Clear",
      "publisher": "Avery",
      "site": "rokomari",
      "price": 1798,
      "oldPrice": 1998,
      "discount": 10,
      "inStock": null,
      "image": "https://baatighar.com/example-cover.jpg",
      "link": "https://www.rokomari.com/book/example",
      "affiliateLink": "https://www.rokomari.com/book/example?affId=…",
      "id": "listing_uuid"
    }
  ],
  "cached": true,
  "failed": ["wafilife"],
  "errors": [{ "site": "wafilife", "code": "UPSTREAM_UNAVAILABLE", "message": "This bookshop could not be checked." }],
  "cachedAt": "2026-12-08T12:33:00.000Z",
  "page": 1,
  "total": 1,
  "facets": {
    "sites": { "rokomari": 1 },
    "price": { "min": 1798, "max": 1798 },
    "stock": { "inStock": 0, "outOfStock": 0, "unknown": 1 }
  },
  "query": "atomic habits",
  "limit": 10,
  "totalPages": 1,
  "fetchedAt": "2026-12-08T12:33:00.000Z"
}
```

## Semantics

- `results` contains **retailer listings**, not canonical book groups. One edition listed by three shops is three results. The API does not currently claim that separate listings represent the same edition.
- `total` is the number of listings after all supplied filters and before page slicing. `totalPages` is `ceil(total / limit)`; for zero listings it is `0`.
- Filtering, ordering, total/facet calculation, then pagination is the required order. Filtering `site` is a comma-separated OR over exact registered site keys. Price bounds are inclusive. Minimum discount requires known discount data. `stock=in_stock` excludes known out-of-stock listings but retains unknown stock; `stock=out_of_stock` matches only known false values; `stock=unknown` matches only null/absent stock.
- `facets` is computed from the filtered result set before pagination. `sites` counts listings per retailer, `price` gives its inclusive observed min/max (or null when empty), and `stock` counts each known/unknown state. These are facets of the current retailer-capped search sample, not the whole catalogue.
- All current scrapers return at most five listings per shop for a query. The endpoint therefore returns a bounded search sample, not a complete catalogue. `total` counts that returned sample only.
- `price_asc` sorts by numeric price ascending; `price_desc` descending; `discount_desc` by discount descending with missing discounts treated as zero; `site_asc` sorts by site key ascending. Equal values use site key then stable listing ID (or direct link while identity is unavailable).
- `failed` contains retailer keys whose current scrape failed or whose non-empty scrape returned no safe listings. It remains for backwards compatibility. New clients should prefer the additive `errors` field once released.
- `fetchedAt` is the timestamp for the cached search result set: the newest `BookCache.createdAt` among returned rows, or the empty-search cache timestamp. It is not the age of every individual listing. `cachedAt` repeats the result-set timestamp when the response is cached and is null for a live scrape; per-listing price freshness belongs to the persistent listing contract.
- `cached` is true when a result came from PostgreSQL `BookCache` or the Redis empty-search backoff; false when the request performed a live scrape.
- `link` is the validated retailer product URL. `affiliateLink` is optional and currently generated for Rokomari only. The direct `link` stays stable and must be used for identity; affiliate query parameters are not identity.
- `image`, `author`, `publisher`, `oldPrice`, `discount`, `inStock`, ISBNs, format, and edition are optional retailer observations. `inStock` is tri-state: true, false, or null/omitted. Prices are Bangladeshi Taka numeric values. Canonical grouping is not included.

## Additive compatibility fields

The response currently includes these additive fields where available:

```json
{
  "errors": [{ "site": "wafilife", "code": "UPSTREAM_TIMEOUT", "message": "This bookshop could not be checked." }],
  "cachedAt": "2026-12-08T12:33:00.000Z",
  "facets": { "sites": { "rokomari": 1 }, "price": { "min": 1798, "max": 1798 }, "stock": { "inStock": 0, "outOfStock": 0, "unknown": 1 } },
  "results": [{ "id": "listing_uuid", "isbn13": null, "isbn10": null, "inStock": null }]
}
```

`failed` will remain populated while clients adopt `errors`. Do not remove or rename `failed` before the compatibility window closes. The compatibility window begins only after the additive fields have shipped and usage can be measured; removal requires a separately reviewed release and evidence that supported clients no longer depend on `failed`.

Canonical book groups are not included in the initial additive release. If introduced, `groups` must be explicitly separated from `results`, and all totals/facets must state whether they describe listings or groups. The default search remains retailer listings until a reviewed grouping contract exists.

## Search failures

| HTTP status | Meaning |
| --- | --- |
| `200` | Search completed; individual shops may still be listed in `failed`/`errors`. |
| `400` | Invalid known query parameter. |
| `429` | Search rate limit reached. |
| `500` | Search orchestration or persistence failed before a response could be assembled. |

An empty successful result returns `200` with `results: []`, zero totals, an empty `failed` list when every shop was checked successfully, and a freshness timestamp. A zero-result response with upstream failures is a partial or unavailable search, not proof that the book does not exist.

## Capabilities and click-through

`GET /api/meta` is public and returns deployment capabilities. At launch, `stableListingIds` and `clickOuts` default to false; `serverFilters` lists the filters supported by this API version. The frontend uses direct safe retailer links when click-through is unavailable.

`GET /api/out/:listingId` returns `302` only when both listing identity and click-through are enabled. It resolves the ID to a stored listing and redirects only to that listing’s registered retailer host. An optional `destination` can preserve a validated affiliate URL only when its normalized retailer product URL matches the stored listing. Unknown IDs return `404`; temporary data-store errors return `503`. Click logs store listing ID, retailer key, and timestamp; the request does not attach the user ID or IP address. Records expire after 90 days.

## Persistent identity and rollout

- The canonical schema uses `Book`, `Listing`, and `PriceSnapshot`; the repaired migration chain creates them once and then adds stable identity fields and cache/user references.
- `Listing.id` is the stable listing ID. Its retailer-scoped product identity is the registered site key plus `normalizedUrl` when present, otherwise the canonical `url`. A retailer product ID may be stored in `externalId` when a scraper exposes one.
- Search query, affiliate URL parameters, display title, and image URL are not listing identity. `BookCache`, wishlist, and alert rows gain optional `listingId` references; link-only rows remain valid during rollout.
- `Book` represents a possible canonical edition. ISBN-13 is validated with its checksum; ISBN-10 is normalized to ISBN-13 only when the checksum and conversion validate. ISBN helps identify an edition but does not replace retailer product identity.
- `Listing.price` and `PriceSnapshot.price` use decimal precision. The live database currently stores these as integers; converting existing integer values to `DECIMAL(12,2)` is lossless. Stock remains tri-state via nullable `inStock`: true, false, or unknown/null.
- Existing `BookCache` rows are query-scoped observations. Backfill starts with a dry run, validates retailer hosts and URLs, groups by retailer-scoped normalized URL, reports conflicting prices/metadata, and writes no canonical `Book` match. Recommendation-only or otherwise ambiguous rows are quarantined. Do not change cache reads until the backfill and a live-search canary agree.
- Canonical book matching is a separate, confidence-scored relation. Exact validated ISBN can be high-confidence; title/author similarity alone is only a candidate and must not silently merge distinct editions or formats.

## Database migration history note

The configured non-production database was confirmed empty by read-only introspection on 2026-12-08: no application tables or applied migration records were present. The local chain now includes the missing reconciliation/admin migration files, a canonical-listing table migration, and the search/listing extension. The schema diff was generated from the checked-in pre-change schema and reviewed against the final Prisma schema; the target contains no existing data to backfill. Only this confirmed empty database may be initialized from the repaired chain. Do not apply it to another environment whose migration history differs; restore that environment’s original migration files and inspect its schema first.

Persistent listing writes and click-throughs are disabled by default with `ENABLE_LISTING_IDENTITY=false` and `ENABLE_CLICK_OUTS=false`. Enable both only after migrations are deployed and the schema has been verified. `/api/meta` advertises capabilities; the frontend uses direct retailer links when click-through support is unavailable. Click-through rows exclude user identity and are deleted after 90 days.

## Version compatibility

This API is currently versioned by compatibility rather than URL. Additive optional fields are safe; changes to required fields, identity, filtering order, sort semantics, or total semantics require a staged rollout. Keep the current endpoint and old response fields available while the frontend and workers migrate.
