-- AlterTable: Convert PriceAlert from retailer-specific to book-level alerts
-- Backward-compatible migration preserving any existing rows.

-- Drop old retailer-specific unique indexes if they exist
DROP INDEX IF EXISTS "PriceAlert_userId_site_link_key";
DROP INDEX IF EXISTS "PriceAlert_userId_site_listingId_key";

-- Add new book-level columns
ALTER TABLE "PriceAlert" ADD COLUMN IF NOT EXISTS "bookId" TEXT;
ALTER TABLE "PriceAlert" ADD COLUMN IF NOT EXISTS "bookKey" TEXT;
ALTER TABLE "PriceAlert" ADD COLUMN IF NOT EXISTS "author" TEXT;
ALTER TABLE "PriceAlert" ADD COLUMN IF NOT EXISTS "titleNorm" TEXT;
ALTER TABLE "PriceAlert" ADD COLUMN IF NOT EXISTS "authorNorm" TEXT;

-- Backfill titleNorm and bookKey for any existing rows
UPDATE "PriceAlert"
SET "titleNorm" = COALESCE(NULLIF(TRIM(LOWER("title")), ''), "id"),
    "bookKey" = COALESCE("bookId", 'legacy:' || "id")
WHERE "titleNorm" IS NULL OR "bookKey" IS NULL;

-- Enforce NOT NULL after backfill
ALTER TABLE "PriceAlert" ALTER COLUMN "titleNorm" SET NOT NULL;
ALTER TABLE "PriceAlert" ALTER COLUMN "bookKey" SET NOT NULL;

-- Convert targetPrice to exact Decimal(12, 2) and make site/link optional
ALTER TABLE "PriceAlert" ALTER COLUMN "targetPrice" TYPE DECIMAL(12,2) USING ROUND("targetPrice"::numeric, 2);
ALTER TABLE "PriceAlert" ALTER COLUMN "link" DROP NOT NULL;
ALTER TABLE "PriceAlert" ALTER COLUMN "site" DROP NOT NULL;

-- Add foreign key and indexes
ALTER TABLE "PriceAlert"
    ADD CONSTRAINT "PriceAlert_bookId_fkey"
    FOREIGN KEY ("bookId") REFERENCES "Book"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "PriceAlert_userId_bookKey_key" ON "PriceAlert"("userId", "bookKey");
CREATE INDEX "PriceAlert_bookId_idx" ON "PriceAlert"("bookId");
CREATE INDEX "PriceAlert_createdAt_idx" ON "PriceAlert"("createdAt");
