-- Neutral name for a served order that is voided without a bill: the reason
-- (test order, staff mistake, guest left) is what says why.
ALTER TYPE "CancelSource" ADD VALUE IF NOT EXISTS 'VOID';
