-- A served order whose guest left without paying is voided, not billed.
-- Adding the enum value lets the record say so.
ALTER TYPE "CancelSource" ADD VALUE IF NOT EXISTS 'WALKOUT';
