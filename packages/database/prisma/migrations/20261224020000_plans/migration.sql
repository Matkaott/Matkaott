BEGIN;

-- Catalogue presentation state is deliberately kept on Plan.  A pricing edit
-- creates a new PlanVersion and Offer rows; old rows remain addressable by an
-- order and are never rewritten.
ALTER TABLE "Plan"
  ADD COLUMN "displayOrder" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "hot" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "archivedAt" TIMESTAMPTZ(3);
ALTER TABLE "Offer"
  ADD COLUMN "originalMinor" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "discountBps" INTEGER NOT NULL DEFAULT 0;
UPDATE "Offer" SET "originalMinor" = "amountMinor" WHERE "originalMinor" = 0;

CREATE INDEX "Plan_displayOrder_archivedAt_idx" ON "Plan" ("displayOrder", "archivedAt");
ALTER TABLE "Plan" ADD CONSTRAINT "Plan_displayOrder_check" CHECK ("displayOrder" >= 0);
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_originalMinor_check" CHECK ("originalMinor" >= 0 AND "discountBps" BETWEEN 0 AND 9999);

-- The runtime role can only change presentation state and retire an offer.
-- Version terms and offer prices are append-only from the application role.
GRANT SELECT, INSERT ON "PlanVersion" TO matka_app;
GRANT UPDATE ("displayOrder", "hot", "archivedAt") ON "Plan" TO matka_app;
GRANT INSERT ON "Plan" TO matka_app;
GRANT INSERT ON "Offer" TO matka_app;
GRANT UPDATE ("retiredAt") ON "Offer" TO matka_app;

COMMIT;
