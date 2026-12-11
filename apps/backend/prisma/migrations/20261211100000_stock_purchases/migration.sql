-- Money spent on stock, one row per purchase line. Additive: a new table only,
-- nothing existing is altered. Deleting an ingredient leaves its purchase rows alone.
CREATE TABLE "stock_purchases" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "ingredientId" TEXT,
    "itemName" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit" TEXT NOT NULL,
    "rate" DECIMAL(12,2) NOT NULL,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "spentOn" DATE NOT NULL,
    "supplier" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_purchases_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stock_purchases_branchId_spentOn_idx" ON "stock_purchases"("branchId", "spentOn");
