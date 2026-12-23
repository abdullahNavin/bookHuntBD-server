-- Bring the cache and saved-book columns in line with the current API contract.
ALTER TABLE "BookCache" ADD COLUMN "affiliateLink" TEXT;
ALTER TABLE "Wishlist" ADD COLUMN "author" TEXT;
