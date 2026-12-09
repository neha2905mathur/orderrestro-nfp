-- A status the staff set by hand wins over automatic status writes (order
-- created, bill paid, reservation, waitlist) until a new order starts the
-- normal lifecycle again.
ALTER TABLE "tables" ADD COLUMN "statusManual" BOOLEAN NOT NULL DEFAULT false;
