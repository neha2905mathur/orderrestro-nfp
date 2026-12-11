-- Tax and the bill photo on a stock purchase. Additive: existing rows keep
-- gstAmount 0 and no bill, and every total stays what it was.
ALTER TABLE "stock_purchases" ADD COLUMN     "gstRate" DECIMAL(5,2),
ADD COLUMN     "gstAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "billUrl" TEXT;
