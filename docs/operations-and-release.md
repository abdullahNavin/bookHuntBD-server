# Operations and release guide

## Local development

1. Install the backend and frontend dependencies from their respective workspaces with `pnpm install`.
2. Copy `bookHuntBD-server/.env.example` to an untracked `.env` and fill in local service credentials. Never commit `.env` or print its values in logs.
3. Keep `ENABLE_BACKGROUND_WORKERS=false` for the API process while manually testing alerts. Run the API with `pnpm dev` from `bookHuntBD-server` and the frontend with `pnpm dev` from `BookHuntBD-Frontend`.
4. The API listens on port 5000 and the frontend on port 3000 in the checked-in example configuration. The browser origin must match `FRONTEND_URL` exactly for cookie-authenticated writes.
5. Use a non-production database and a test account for wishlist and alert lifecycle checks. Do not use a real mail recipient for delivery tests; worker execution can send real messages if Resend is configured.

## Schema rollout

Before a deployment:

```sh
pnpm exec prisma validate
pnpm db:generate
pnpm exec prisma migrate status
pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

Review and back up the target environment before applying additive migrations with `pnpm exec prisma migrate deploy`. The local `db:migrate` script uses `migrate dev` and is for development only. Run the read-only listing backfill report with `pnpm db:backfill-dry-run` before enabling persistent listing identity. Review its duplicate, title-conflict, unsupported-link, and price-variance results.

Keep new tables and columns during an application rollback. Disable `ENABLE_LISTING_IDENTITY` and `ENABLE_CLICK_OUTS` to return search to cache-only identities and direct retailer links. Do not drop new data during an emergency rollback. No destructive down migration is provided; use a reviewed forward migration if a schema correction is needed.

## Feature flags

| Flag | Default | Purpose |
| --- | --- | --- |
| `ENABLE_BACKGROUND_WORKERS` | Off in development/test, on in production unless explicitly set | Starts the alert and cleanup workers and schedules repeatable jobs. Keep off in the API process when a separate worker deployment is used. |
| `ENABLE_LISTING_IDENTITY` | Off | Persists canonical listings and observed price snapshots. |
| `ENABLE_CLICK_OUTS` | Off | Records privacy-minimized click-outs and redirects through stable listing IDs. Requires listing identity. |
| `ENABLE_BOIBAZAR_SCRAPER` | Off | Must remain off until written access or an official feed/API basis is recorded. |
| `ENABLE_ROKOMARI_SCRAPER` | Off | Must remain off until written access or an approved feed/API basis is recorded. |
| `MAINTENANCE_MODE` | Off | Shows the configured public maintenance notice. It does not disable API routes. |
| `TRUST_PROXY_HOPS` | `0` | Set to the exact trusted proxy hop count in a deployment; do not trust arbitrary forwarded headers. |

The seven remaining scraper integrations have not been granted or verified permission in this repository. Their public policy review is documented in `retailer-access-review.md`; that review does not establish legal permission. Production access and retailer-specific request limits remain release gates.

## Controlled administrator setup

The first administrator is promoted through the verified-account CLI only. Confirm that the target account has verified its email and that the production database has no administrator. Set `ADMIN_BOOTSTRAP_EMAIL` in the secure process environment, then run `pnpm admin:bootstrap` once. The transaction refuses an unverified account or an environment that already has an administrator and writes an audit record. Do not add a public role-grant route or place the email in application logs.

The operations dashboard is read-only. `VIEWER` receives aggregate service health; `ADMIN` also receives paginated safe failure categories and delivery references. Raw provider errors, recipient addresses, search queries, and secrets are not returned. Any future admin mutation must add an audit record and last-administrator protection before it ships.

## Canary and monitoring

1. Apply the reviewed migration to a staging database with a recent backup and verify migration status plus schema parity.
2. Start with restricted retailer flags and workers disabled. Confirm `/healthz`, `/readyz`, `/api/meta`, and a cached search. Check request IDs, partial-store messages, and disabled-store labels.
3. Validate the operator dashboard as `VIEWER` and `ADMIN`, and confirm signed-out or ordinary `USER` requests to `/api/admin/*` return 401/403 without data.
4. Enable stable listing identity in staging and inspect a search result, its matching listing row, and its price snapshot. Enable click-outs only after redirect allow-list checks pass.
5. Keep email workers disabled until a mail sink/test recipient is verified. Use `pnpm alert:retry-outbox` only for an operator-reviewed record.
6. Monitor `/readyz`, the private `/api/admin/overview` dashboard, Redis queue counts, scraper run/valid-result rates, circuit-open status, and alert outbox state. Search queries are not stored in scraper metrics.

Before production, the operator must also confirm provider backup/PITR settings and complete a restore rehearsal. No backup-restore evidence or retailer permission records are present in the current workspace.

## Retention and incident handling

- Expired `BookCache` rows are removed by the cleanup worker.
- Click-out records are removed after 90 days.
- Scraper operational runs are removed after 90 days. Their query field is always null.
- Price snapshots are retained for price-history features; a long-term retention horizon still needs an owner decision before the dataset grows materially.
- `SearchLog` and newsletter tables are not currently written by the application. Popular-search analytics and newsletter enrollment remain disabled in `/api/meta` until privacy/consent controls are implemented.
- The project maintainer is the operational owner until a named on-call rotation is established. Record retailer contacts, email-provider escalation details, backup ownership, and legal notice details in the deployment runbook before public launch; none are verified here.

## Verification commands

```sh
pnpm build
pnpm test:alert-policy
pnpm test:scrapers
pnpm exec tsx --test src/middleware/role.middleware.test.ts
```

In the frontend workspace:

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm exec next build --webpack
```

The webpack production build is the current verified path; the regular Turbopack build has previously failed in the local environment while starting a CSS worker.
