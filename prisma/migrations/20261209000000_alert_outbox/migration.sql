-- Persist alert check state and one retry-safe notification per alert generation.
ALTER TABLE "PriceAlert"
    ADD COLUMN "lastCheckedAt" TIMESTAMP(3),
    ADD COLUMN "lastKnownPrice" DECIMAL(12,2),
    ADD COLUMN "checkStatus" TEXT NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "lastError" TEXT,
    ADD COLUMN "triggerGeneration" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "notificationStatus" TEXT NOT NULL DEFAULT 'NOT_REQUIRED';

ALTER TABLE "User"
    ADD COLUMN "emailAlertsPaused" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "emailPauseToken" TEXT;

CREATE TABLE "NotificationOutbox" (
    "id" TEXT NOT NULL,
    "alertId" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "firstAttemptAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "processingLeaseUntil" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "providerEmailId" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationOutbox_idempotencyKey_key" ON "NotificationOutbox"("idempotencyKey");
CREATE UNIQUE INDEX "NotificationOutbox_alertId_generation_key" ON "NotificationOutbox"("alertId", "generation");
CREATE UNIQUE INDEX "User_emailPauseToken_key" ON "User"("emailPauseToken");
CREATE INDEX "NotificationOutbox_status_nextAttemptAt_idx" ON "NotificationOutbox"("status", "nextAttemptAt");
CREATE INDEX "NotificationOutbox_processingLeaseUntil_idx" ON "NotificationOutbox"("processingLeaseUntil");

ALTER TABLE "NotificationOutbox"
    ADD CONSTRAINT "NotificationOutbox_alertId_fkey"
    FOREIGN KEY ("alertId") REFERENCES "PriceAlert"("id") ON DELETE CASCADE ON UPDATE CASCADE;
