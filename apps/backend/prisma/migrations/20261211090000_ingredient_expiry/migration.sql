-- Shelf life for a stock item, shown on the stock list and set on the new-item form.
-- Additive and nullable: every existing ingredient keeps behaving exactly as before.
ALTER TABLE "ingredients" ADD COLUMN     "expiryDate" DATE;
