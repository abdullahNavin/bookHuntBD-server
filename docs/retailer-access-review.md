# Retailer access and scraping review

**Reviewed:** 2026-12-09  
**Purpose:** Engineering controls for search integrations. Public availability and robots instructions are not treated as proof of permission.

## Findings

| Retailer | Public policy evidence checked | Engineering status |
| --- | --- | --- |
| BoiBazar | [Terms of Use](https://www.boibazar.com/index.php/policy/terms-of-use) prohibits using automated agents or scripts to generate automated searches, requests, or queries. | Scraper disabled by default. Keep off unless the retailer gives written approval or an official feed/API license. |
| Rokomari | [Terms & Conditions](https://www.rokomari.com/terms) prohibit wholesale reproduction/copying; even limited reproduction is described as requiring source attribution and prior written permission. BookHuntBD currently copies product title, price, image, and link into search/cache records. | Scraper disabled by default pending written permission, an approved affiliate/feed integration, or a revised data contract. Existing cache rows from this retailer are excluded from search responses. |
| Baatighar | [Terms of Use](https://baatighar.com/terms-conditions) and [Privacy Policy](https://baatighar.com/privacy-policy) were found. The reviewed text does not state a crawler allowance or request quota. | Permission and acceptable request rate remain unverified; production review required. |
| BookShoper | [Terms and Conditions](https://bookshoper.com/terms-and-conditions) were found. The reviewed summary does not establish automated-access permission or a request quota. | Permission and acceptable request rate remain unverified; production review required. |
| DheeBooks | [Terms and Conditions](https://dheebooks.com/terms-%26-conditions) and a privacy page were found. No scraper-specific permission or quota was established in this review. | Permission and acceptable request rate remain unverified; production review required. |
| eBoighar | [Terms and Conditions](https://eboighar.com/en/terms-conditions/3) state product text, images, data compilations, and other site content belong to eBoighar or content suppliers. No automated-access permission or quota was established. | Permission and acceptable request rate remain unverified; production review required. |
| HarekRokom | A clear general terms page or crawler policy was not located in the public search performed. | Policy, permission, feeds, and request quota are unresolved; production review required. |
| Wafilife | A general automated-access policy was not located; the public results surfaced offer-specific terms only. | Policy, permission, feeds, and request quota are unresolved; production review required. |
| Prothoma | The official site links to terms of use, privacy policy, and terms of sale; the reviewed pages did not establish automated-access permission or a quota. | Permission and acceptable request rate remain unverified; production review required. |

This is a conservative engineering read of public pages, not a legal determination. No written permission, API contract, or feed agreement was found in the repository. Do not represent an integration as approved just because its pages are public or its robots file is silent.

## Runtime controls

- BoiBazar and Rokomari integrations are controlled by `ENABLE_BOIBAZAR_SCRAPER` and `ENABLE_ROKOMARI_SCRAPER`; both default to `false`. Enabling either requires a recorded owner decision backed by written retailer permission or an official data source.
- `/api/meta` lists enabled bookshops. Search marks disabled shops `STORE_DISABLED`, and the frontend disables their filter checkboxes with a visible availability label.
- Search cache reads are limited to enabled scraper sites. Old cache rows for a disabled integration are retained for possible audit but are not returned to users.
- Remaining active scrapers return at most five results each, use 200–800 ms jitter, send the `BookHuntBD/2.0` user agent, and have an 8-second request timeout. Transient network errors receive bounded retries, HTTP 429 is not retried, and per-store circuit breakers are implemented. The API search limiter currently allows up to ten search requests per minute per IP; because stores are queried concurrently, this can still fan out across multiple retailers. Per-retailer request caps are not implemented and remain required before production.
- No CAPTCHA, authentication, or access-control bypass is implemented. Respect explicit denials, `429` responses, and upstream blocks; do not rotate identities or retry around them.

## Release gate and next actions

Before any public production launch, obtain a written answer from each retailer covering allowed product fields, image use, attribution, update cadence, caching, request rates, affiliate links, and takedown/contact handling. Prefer retailer APIs, affiliate feeds, or product catalogs with explicit redistribution terms. Keep unverified stores disabled in production until the owner records a permission basis. Re-review terms before changing volume or data use.
