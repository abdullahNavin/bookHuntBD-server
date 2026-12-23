import assert from "node:assert/strict";
import test from "node:test";
import {
    alertNotificationIdempotencyKey,
    automaticRetryWindowExpired,
    NOTIFICATION_RETRY_DELAYS_MS,
    PROVIDER_IDEMPOTENCY_WINDOW_MS,
    retryPlanAfterFailure,
} from "./alert-notification-policy.js";

test("the provider key stays stable for an alert generation", () => {
    assert.equal(alertNotificationIdempotencyKey("alert-1", 2), "price-alert/alert-1/2");
});

test("retry delays are bounded and the fifth failed send is dead-lettered", () => {
    for (let attempt = 1; attempt < 5; attempt += 1) {
        assert.deepEqual(retryPlanAfterFailure(attempt), {
            status: "RETRY",
            delayMs: NOTIFICATION_RETRY_DELAYS_MS[attempt - 1],
        });
    }
    assert.deepEqual(retryPlanAfterFailure(5), { status: "DEAD", delayMs: null });
    assert.throws(() => retryPlanAfterFailure(0), RangeError);
});

test("automatic retry stops at provider idempotency expiry", () => {
    const now = new Date("2026-12-08T12:00:00.000Z");
    assert.equal(automaticRetryWindowExpired(null, now), false);
    assert.equal(automaticRetryWindowExpired(new Date(now.getTime() - PROVIDER_IDEMPOTENCY_WINDOW_MS + 1), now), false);
    assert.equal(automaticRetryWindowExpired(new Date(now.getTime() - PROVIDER_IDEMPOTENCY_WINDOW_MS), now), true);
});
