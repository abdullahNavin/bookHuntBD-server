# BookHuntBD Server

Backend API and background worker service for **BookHuntBD**, a book price comparison and price-alert platform for Bangladeshi online bookshops.

## Tech Stack

- **Runtime & Language:** Node.js (ESM), TypeScript 5.7
- **Web Framework:** Express 5
- **Database:** PostgreSQL with Prisma ORM 7 (`@prisma/adapter-pg`)
- **Cache & Queues:** Redis (`ioredis`) and BullMQ
- **Authentication:** Better Auth (session-based auth + Google OAuth)
- **Email Delivery:** Resend
- **Scraping:** Cheerio
- **Validation & Security:** Zod, Helmet, CORS, rate limiting, same-origin write checks

## Architecture

```text
src/
├── index.ts                # Entry point (DB connect, optional workers, Express listen)
├── app.ts                  # Express app, security middleware, Better Auth, routes, health checks
├── config.ts               # Zod-validated environment configuration
├── lib/                    # Prisma client, Redis, Better Auth, logger, utilities
├── middleware/             # Request context, rate limiter, role checks, same-origin, validation
├── modules/
│   ├── admin/              # Admin dashboard APIs, retailer/sponsor/modal management, promotions
│   ├── alerts/             # Book-level price alerts CRUD & service logic
│   ├── books/              # Search, caching, canonical book/listing identity, ISBN utils
│   ├── clickouts/          # Outbound retailer/affiliate click tracking
│   ├── contact/            # Public contact & retailer partnership inquiry endpoint
│   ├── discovery/          # Discover / popular books endpoints
│   ├── stores/             # Retailer store configuration & status
│   ├── users/              # User profile & email preferences (pause/unsubscribe)
│   ├── wishlist/           # User wishlist management
│   └── meta.controller.ts  # App metadata & public config
├── queues/
│   ├── queue.ts            # BullMQ queues & cron schedulers
│   ├── alert.worker.ts     # Periodic price-alert monitoring & outbox email delivery
│   ├── alert-matching.ts   # Book-level alert matching logic
│   ├── alert-notification-policy.ts # Idempotency & notification policy
│   └── cleanup.worker.ts   # Stale cache & expired alert cleanup
└── scrapers/               # Retailer scraper implementations & circuit breaker
```

### Supported Retailers

Scrapers are implemented in `src/scrapers/` for:
- BookShoper (`bookshoper`)
- DheeBooks (`dheebooks`)
- HarekRokom (`harekrokom`)
- Eboighar (`eboighar`)
- Baatighar (`baatighar`)
- Wafilife (`wafilife`)
- Prothoma (`prothoma`)
- BoiBazar (`boibazar`) — gated by `ENABLE_BOIBAZAR_SCRAPER`
- Rokomari (`rokomari`) — gated by `ENABLE_ROKOMARI_SCRAPER`

Policy-restricted retailers (`boibazar`, `rokomari`) remain disabled until the corresponding environment flag is explicitly enabled after permission is confirmed.

## Database Schema Overview

Defined in [prisma/schema.prisma](prisma/schema.prisma). Key models include:

- **Auth & Users:** `User` (with `Role`: `USER`, `VIEWER`, `ADMIN`, `emailAlertsPaused`), `Account`, `Session`, `Verification`
- **Catalog & Pricing:** `Book` (canonical record with `isbn13`, `isbn10`, normalized title/author), `Listing` (retailer-specific product page & price), `PriceSnapshot`, `BookCache`, `Store`
- **Price Alerts & Delivery:** `PriceAlert` (book-level target price, `userId` + `bookKey` uniqueness, `triggerGeneration`, 2-year lifecycle), `NotificationOutbox` (idempotent email delivery outbox with retry/lease tracking)
- **User Features:** `Wishlist`, `ContactInquiry`, `NewsletterSubscriber`
- **Operations & Analytics:** `ScraperRun`, `SearchLog`, `ClickOut`, `FeaturedItem`, `Setting`, `AuditLog`

## API Routes

| Prefix | Description |
| --- | --- |
| `/api/auth/*` | Better Auth endpoints (OAuth, login, logout, session) |
| `/api/books` | Book search, filtering, pagination, and cached listings |
| `/api/discovery` | Discovery / popular books |
| `/api/alerts` | Create, list, update, and delete book-level price alerts |
| `/api/wishlist` | Manage saved wishlist items |
| `/api/users` | User profile and email notification preferences |
| `/api/contact` | Public contact & retailer partnership inquiry submission |
| `/api/out` | Outbound click tracking (gated by `ENABLE_CLICK_OUTS`) |
| `/api/meta` | Public store list, maintenance status, and promotions |
| `/api/admin` | Admin-only management (retailers, sponsors, modal, analytics, inquiries, alerts) |
| `/healthz` | Liveness check |
| `/readyz` | Readiness check (PostgreSQL & Redis) |

## Background Jobs

When `ENABLE_BACKGROUND_WORKERS=true` (defaults to `false` in dev/test and `true` in production), BullMQ registers repeatable jobs:

- **`check-alerts`** (`0 */6 * * *`): Runs every 6 hours to check enabled retailers against active book-level price alerts and enqueue emails via `NotificationOutbox`.
- **`cleanup-stale-cache`** (`0 3 * * *`): Runs daily at 3:00 AM to clean up stale cache rows and expired alerts.

## Getting Started

### Prerequisites

- Node.js 20+
- PostgreSQL
- Redis

### Environment Variables

Copy `.env.example` to `.env` and fill in the required values:

- `DATABASE_URL` — PostgreSQL connection string
- `REDIS_URL` — Redis connection string
- `BETTER_AUTH_SECRET` — Secret key (minimum 32 characters)
- `BETTER_AUTH_URL` — Public base URL of this server
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — Google OAuth credentials
- `RESEND_API_KEY` — Resend API key (starts with `re_`)
- `ALERT_FROM_EMAIL` — Sender email address for alerts
- `FRONTEND_URL` — Allowed CORS origin (e.g. `http://localhost:3000`)
- `PORT` — Server port (default `5000` in `.env.example`, fallback `3000` in `config.ts`)
- Feature flags: `ENABLE_BACKGROUND_WORKERS`, `ENABLE_LISTING_IDENTITY`, `ENABLE_CLICK_OUTS`, `ENABLE_BOIBAZAR_SCRAPER`, `ENABLE_ROKOMARI_SCRAPER`, `MAINTENANCE_MODE`, `MAINTENANCE_MESSAGE`, `TRUST_PROXY_HOPS`
- Optional: `ROKOMARI_AFFILIATE_TOKEN`

### Commands

```bash
# Install dependencies
pnpm install

# Generate Prisma client
pnpm db:generate

# Run migrations in development
pnpm db:migrate

# Start development server with watch mode
pnpm dev

# Build for production
pnpm build

# Start production server
pnpm start
```

### Tests & Maintenance Scripts

```bash
# Run scraper tests
pnpm test:scrapers

# Run alert notification policy tests
pnpm test:alert-policy

# Bootstrap an admin user
pnpm admin:bootstrap

# Audit duplicate alerts
pnpm db:audit-alert-duplicates

# Dry-run cache-to-listing backfill
pnpm db:backfill-dry-run

# Smoke test alert idempotency
pnpm db:smoke-alert-idempotency

# Retry failed alert outbox notifications
pnpm alert:retry-outbox
```

## Additional Documentation

See the `docs/` directory for detailed operational guides:

- [docs/operations-and-release.md](docs/operations-and-release.md)
- [docs/price-alert-notifications.md](docs/price-alert-notifications.md)
- [docs/retailer-access-review.md](docs/retailer-access-review.md)
- [docs/search-api-contract.md](docs/search-api-contract.md)
