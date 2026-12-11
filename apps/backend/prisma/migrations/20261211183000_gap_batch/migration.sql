-- One batch of additive changes: GST HSN on menu items, supplier credit days,
-- an item-level discount on a bill line, guest cancel requests, and a guest's
-- own phone subscribing to its order. Every column is nullable and every new
-- table is new, so existing rows and bills keep working untouched.

ALTER TABLE "menu_items" ADD COLUMN "hsnCode" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "creditDays" INTEGER;
ALTER TABLE "order_items" ADD COLUMN "discountPercent" DECIMAL(5,2);
ALTER TABLE "order_items" ADD COLUMN "discountAmount" DECIMAL(12,2);
ALTER TABLE "order_items" ADD COLUMN "hsnCodeSnapshot" TEXT;

CREATE TABLE "order_cancel_requests" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decisionNote" TEXT,
    CONSTRAINT "order_cancel_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "order_cancel_requests_orderId_idx" ON "order_cancel_requests"("orderId");
CREATE INDEX "order_cancel_requests_branchId_status_idx" ON "order_cancel_requests"("branchId", "status");
ALTER TABLE "order_cancel_requests" ADD CONSTRAINT "order_cancel_requests_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "guest_push_subscriptions" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "pagePath" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "guest_push_subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "guest_push_subscriptions_endpoint_key" ON "guest_push_subscriptions"("endpoint");
CREATE INDEX "guest_push_subscriptions_orderId_idx" ON "guest_push_subscriptions"("orderId");
ALTER TABLE "guest_push_subscriptions" ADD CONSTRAINT "guest_push_subscriptions_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
