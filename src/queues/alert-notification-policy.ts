export const MAX_NOTIFICATION_ATTEMPTS = 5;
export const PROVIDER_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PROCESSING_LEASE_MS = 5 * 60 * 1000;
export const NOTIFICATION_RETRY_DELAYS_MS = [
    2 * 60 * 1000,
    10 * 60 * 1000,
    30 * 60 * 1000,
    120 * 60 * 1000,
] as const;

export function alertNotificationIdempotencyKey(alertId: string, generation: number): string {
    return `price-alert/${alertId}/${generation}`;
}

export function automaticRetryWindowExpired(firstAttemptAt: Date | null, now = new Date()): boolean {
    return firstAttemptAt !== null && now.getTime() - firstAttemptAt.getTime() >= PROVIDER_IDEMPOTENCY_WINDOW_MS;
}

export function retryPlanAfterFailure(attemptsAfterFailure: number):
    | { status: "RETRY"; delayMs: number }
    | { status: "DEAD"; delayMs: null } {
    if (!Number.isInteger(attemptsAfterFailure) || attemptsAfterFailure < 1) {
        throw new RangeError("Failed attempt count must be a positive integer.");
    }
    if (attemptsAfterFailure >= MAX_NOTIFICATION_ATTEMPTS) return { status: "DEAD", delayMs: null };

    const delayIndex = Math.min(attemptsAfterFailure - 1, NOTIFICATION_RETRY_DELAYS_MS.length - 1);
    return { status: "RETRY", delayMs: NOTIFICATION_RETRY_DELAYS_MS[delayIndex] };
}
