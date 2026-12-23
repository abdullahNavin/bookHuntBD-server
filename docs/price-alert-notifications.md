# Price alert checks and email delivery

**Status:** Implementation and database migrations are deployed to the confirmed non-production database. Core authenticated alert and email-preference flows are verified with the dedicated account. Valid-token unsubscribe and real provider-delivery checks remain pending; no alert email has been sent as part of QA.

## Alert check lifecycle

An alert is active until paused or it reaches its target. The worker searches the selected retailer using the saved title and only accepts a result whose normalized product URL matches the saved product URL. Current scrapers expose search rather than a direct-product fetch operation, so an alert can report `NO_MATCH` when a product is absent from that retailer's bounded search results.

`PriceAlert.checkStatus` is one of the current runtime values:

| Value | Meaning |
| --- | --- |
| `PENDING` | Newly created or re-armed; no successful check has been recorded yet. |
| `CHECKED` | The tracked product matched and its price is above the target. |
| `OUT_OF_STOCK` | The tracked product matched but was explicitly out of stock. Its observed price is retained. |
| `NO_MATCH` | The latest retailer search did not return the saved product URL. |
| `UNAVAILABLE` | The selected retailer has no registered scraper. |
| `FAILED` | A scraper or check operation failed. The stored user-facing reason is generic. |
| `TRIGGERED` | A matching product reached the target and a notification was created or suppressed. |

Every completed attempt records `lastCheckedAt`. A match records `lastKnownPrice`. A new alert has `PENDING` status and no check timestamp, so the UI does not suggest that the price was already checked.

Pausing stops checks. Resuming starts them again. Re-arming a triggered alert clears its previous trigger state and increments `triggerGeneration`. Each generation can have at most one outbox row. Database unique indexes enforce one alert per user, retailer, and exact product link, and one per persistent listing ID. The read-only pre-migration audit found no duplicate groups or duplicate rows.

## Durable email outbox

When a price target is reached, the worker updates the alert and creates its `NotificationOutbox` row in one database transaction. The `(alertId, generation)` constraint makes that creation idempotent across repeated alert jobs. The outbox stores the recipient and a small immutable message payload so a retry does not rebuild content from newer listing data.

Email delivery uses a deterministic provider key, `price-alert/{alertId}/{generation}`. Resend currently retains idempotency keys for 24 hours ([Resend idempotency-key policy](https://resend.com/changelog/idempotency-keys)). The worker retries transient failures after 2, 10, 30, and 120 minutes, with a maximum of five send attempts. Definitive provider 4xx responses (except HTTP 409) and exhausted attempts move the record to `DEAD`.

A process can send successfully and fail before storing the provider response. Retries within Resend's retention window reuse the same key. Once that window expires, the worker moves unresolved deliveries to `NEEDS_REVIEW` instead of automatically risking a duplicate message. Operators may retry with:

```sh
pnpm alert:retry-outbox -- <outbox-id>
```

Only `DEAD` and `NEEDS_REVIEW` entries are eligible. If the provider retention window has expired, the operator must confirm in the Resend event log that no message was delivered before using `--confirmed-not-sent`; this rotates the provider key for the manual attempt. The outbox ID must be obtained through a secured operational database workflow. The read-only `/admin` operations dashboard now shows aggregate queue/outbox state to `VIEWER` and safe failure categories plus delivery references to `ADMIN`; it does not perform retries or mutations. Role-based dashboard access and provider delivery still need authenticated test-account verification.

Queue retries accelerate delivery; the durable outbox is the source of truth. A scheduled alert sweep also finds due `PENDING`, `RETRY`, or expired `PROCESSING` leases after a process or Redis interruption. Local development has background workers disabled by default; do not enable them during a test that could produce a real email.

## Email preferences and unsubscribe

`GET/PATCH /api/users/me/email-preferences` reads or changes the authenticated user's `emailAlertsPaused` preference. Pausing email does not delete alerts or stop price checks. When an alert reaches its target while email is paused, that generation is marked `SUPPRESSED` and no message is queued.

Every alert email contains a random, single-use account token linking to `/email-preferences/unsubscribe`. A GET only renders a confirmation screen, so email-link scanners do not change preferences. The user must confirm, which sends a rate-limited POST to `/api/users/email-preferences/unsubscribe`. Pausing invalidates the token; a later email send creates a new one. Failed or reused tokens return a generic error.

The email identifies `BookHuntBD · Bangladesh` and explains why the recipient received the transactional alert. The repository does not contain verified legal-entity or postal-contact details; add those before a public production launch if required by the operating entity or delivery provider.

## Current verification and release limits

- Prisma schema validation and generation pass; the backend TypeScript build and frontend lint/typecheck pass.
- The alert-state/outbox and uniqueness migrations are applied; migration status is up to date and the Prisma schema diff is empty.
- A read-only uniqueness audit returned zero duplicate alert groups and zero duplicate rows.
- Three unit tests pass for deterministic provider keys, bounded retry delays, dead-lettering, and the 24-hour retry window.
- A database smoke check with a synthetic `.invalid` account passed concurrent alert creation, pause/resume, re-arm generation, outbox uniqueness, and single-use unsubscribe-token behavior. Its synthetic rows were removed; the script made no provider call and sent no email.
- A dedicated non-production account verified alert create/edit/pause/resume/delete and email-preference pause/resume in the UI. The alert was deleted with user approval, the original unpaused email preference was restored, and no email was sent.
- The front-end production webpack build passes and includes the alert email-preference and unsubscribe routes.
- The unsubscribe page rejected a deliberately invalid local test token with the expected UI error; the account email preference remained unchanged. A valid-token browser flow and real provider delivery/retry/duplicate-send handling remain unverified. Do not trigger a real notification unless the test recipient and mail-provider sink are verified.
