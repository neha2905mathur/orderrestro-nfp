-- Public delivery storefront pause switch (owner-controlled, default off so
-- existing behaviour is unchanged).
ALTER TABLE "Branch" ADD COLUMN "deliveryOrdersPaused" BOOLEAN NOT NULL DEFAULT false;
