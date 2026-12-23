-- Create persistent retailer listings and exact price history.
CREATE TABLE "Book" (
    "id" TEXT NOT NULL,
    "isbn13" TEXT,
    "title" TEXT NOT NULL,
    "titleNorm" TEXT NOT NULL,
    "author" TEXT,
    "authorNorm" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Book_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Listing" (
    "id" TEXT NOT NULL,
    "bookId" TEXT,
    "site" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publisher" TEXT,
    "image" TEXT,
    "price" INTEGER,
    "previousPrice" INTEGER,
    "inStock" BOOLEAN,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PriceSnapshot" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PriceSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Book_isbn13_key" ON "Book"("isbn13");
CREATE INDEX "Book_authorNorm_idx" ON "Book"("authorNorm");
CREATE INDEX "Book_titleNorm_idx" ON "Book"("titleNorm");
CREATE INDEX "Listing_bookId_idx" ON "Listing"("bookId");
CREATE INDEX "Listing_site_lastSeenAt_idx" ON "Listing"("site", "lastSeenAt");
CREATE UNIQUE INDEX "Listing_site_url_key" ON "Listing"("site", "url");
CREATE INDEX "PriceSnapshot_listingId_seenAt_idx" ON "PriceSnapshot"("listingId", "seenAt");

ALTER TABLE "Listing"
    ADD CONSTRAINT "Listing_bookId_fkey"
    FOREIGN KEY ("bookId") REFERENCES "Book"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PriceSnapshot"
    ADD CONSTRAINT "PriceSnapshot_listingId_fkey"
    FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;
