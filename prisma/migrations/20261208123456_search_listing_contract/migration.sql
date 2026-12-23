-- Stable retailer listing identity and exact price history.
-- Existing integer price values convert losslessly to DECIMAL(12,2).
-- New references remain nullable so older cache and user rows continue to work.

ALTER TABLE "Book"
    ADD COLUMN "edition" TEXT,
    ADD COLUMN "format" TEXT,
    ADD COLUMN "isbn10" TEXT,
    ADD COLUMN "publisher" TEXT;

ALTER TABLE "BookCache" ADD COLUMN "listingId" TEXT;

ALTER TABLE "Listing"
    ADD COLUMN "author" TEXT,
    ADD COLUMN "edition" TEXT,
    ADD COLUMN "externalId" TEXT,
    ADD COLUMN "format" TEXT,
    ADD COLUMN "isbn10" TEXT,
    ADD COLUMN "isbn13" TEXT,
    ADD COLUMN "lastCheckedAt" TIMESTAMP(3),
    ADD COLUMN "normalizedUrl" TEXT,
    ALTER COLUMN "price" TYPE DECIMAL(12,2) USING "price"::DECIMAL(12,2),
    ALTER COLUMN "previousPrice" TYPE DECIMAL(12,2) USING "previousPrice"::DECIMAL(12,2);

ALTER TABLE "PriceAlert" ADD COLUMN "listingId" TEXT;
ALTER TABLE "PriceSnapshot" ALTER COLUMN "price" TYPE DECIMAL(12,2) USING "price"::DECIMAL(12,2);
ALTER TABLE "Wishlist" ADD COLUMN "listingId" TEXT;

CREATE UNIQUE INDEX "Book_isbn10_key" ON "Book"("isbn10");
CREATE INDEX "BookCache_listingId_idx" ON "BookCache"("listingId");
CREATE INDEX "Listing_site_externalId_idx" ON "Listing"("site", "externalId");
CREATE INDEX "Listing_isbn13_idx" ON "Listing"("isbn13");
CREATE INDEX "Listing_lastCheckedAt_idx" ON "Listing"("lastCheckedAt");
CREATE UNIQUE INDEX "Listing_site_normalizedUrl_key" ON "Listing"("site", "normalizedUrl");
CREATE INDEX "PriceAlert_listingId_idx" ON "PriceAlert"("listingId");
CREATE INDEX "Wishlist_listingId_idx" ON "Wishlist"("listingId");

ALTER TABLE "BookCache"
    ADD CONSTRAINT "BookCache_listingId_fkey"
    FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PriceAlert"
    ADD CONSTRAINT "PriceAlert_listingId_fkey"
    FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Wishlist"
    ADD CONSTRAINT "Wishlist_listingId_fkey"
    FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE SET NULL ON UPDATE CASCADE;
