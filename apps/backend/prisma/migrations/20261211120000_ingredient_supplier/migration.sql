-- Default supplier on a stock item, picked from the Suppliers list on the item form.
-- Additive and nullable: existing items keep working, deleting a supplier only clears the link.
ALTER TABLE "ingredients" ADD COLUMN     "supplierId" TEXT;
CREATE INDEX "ingredients_supplierId_idx" ON "ingredients"("supplierId");
ALTER TABLE "ingredients" ADD CONSTRAINT "ingredients_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
