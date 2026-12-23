-- Prevent one user from creating duplicate alerts for the same retailer link or listing.
CREATE UNIQUE INDEX "PriceAlert_userId_site_link_key"
    ON "PriceAlert"("userId", "site", "link");

CREATE UNIQUE INDEX "PriceAlert_userId_site_listingId_key"
    ON "PriceAlert"("userId", "site", "listingId");
