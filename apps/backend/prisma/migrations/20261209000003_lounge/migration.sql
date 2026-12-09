-- Social Lounge: per-branch toggle, guest sessions and chat messages.
ALTER TABLE "branches" ADD COLUMN "loungeEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "lounge_sessions" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "tableId" TEXT NOT NULL,
  "tableLabel" TEXT NOT NULL,
  "nick" TEXT NOT NULL,
  "muted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lounge_sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "lounge_sessions_branchId_idx" ON "lounge_sessions" ("branchId");

CREATE TABLE "lounge_messages" (
  "id" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "tableId" TEXT NOT NULL,
  "tableLabel" TEXT NOT NULL,
  "nick" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lounge_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "lounge_messages_branchId_createdAt_idx" ON "lounge_messages" ("branchId", "createdAt");
