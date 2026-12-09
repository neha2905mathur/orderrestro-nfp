-- QR guests: how many times this customer scanned a table QR (visits).
ALTER TABLE "customers" ADD COLUMN "scanCount" INTEGER NOT NULL DEFAULT 0;
