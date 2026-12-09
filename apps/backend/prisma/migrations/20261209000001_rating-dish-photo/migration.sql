-- Customer dish photos on ratings: a guest can attach one real photo of a
-- dish while rating their paid order; the photo shows on that dish to every
-- customer browsing the menu.
ALTER TABLE "order_ratings" ADD COLUMN "photoUrl" TEXT;
ALTER TABLE "order_ratings" ADD COLUMN "menuItemId" TEXT;
ALTER TABLE "order_ratings" ADD COLUMN "menuItemName" TEXT;
CREATE INDEX "order_ratings_photo_lookup" ON "order_ratings" ("branchId", "menuItemId") WHERE "photoUrl" IS NOT NULL;
