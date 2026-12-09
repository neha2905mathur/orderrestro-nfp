-- Tiffin subscriptions: monthly meal plans with per-day meal ticks.
CREATE TABLE "tiffin_subscriptions" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "phone" TEXT,
  "mealRate" DECIMAL(12,2) NOT NULL,
  "mealsPerDay" INTEGER NOT NULL DEFAULT 1,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "startDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tiffin_subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "tiffin_subscriptions_branchId_idx" ON "tiffin_subscriptions" ("branchId");

CREATE TABLE "tiffin_ticks" (
  "id" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "meals" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tiffin_ticks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tiffin_ticks_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "tiffin_subscriptions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tiffin_ticks_subscriptionId_date_key" ON "tiffin_ticks" ("subscriptionId", "date");
