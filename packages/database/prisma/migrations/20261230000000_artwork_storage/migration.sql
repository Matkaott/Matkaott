BEGIN;

-- An artwork's files are either all in the database or all in storage since "storedAt".
-- The runtime role already has table-level access to both tables.
ALTER TABLE "Artwork"
    ADD COLUMN "storedAt" TIMESTAMPTZ(3),
    ALTER COLUMN "original" DROP NOT NULL,
    ADD CONSTRAINT "Artwork_stored_check" CHECK (("original" IS NULL) = ("storedAt" IS NOT NULL));
ALTER TABLE "ArtworkCrop" ALTER COLUMN "bytes" DROP NOT NULL;

-- The worker looks for artwork that still has to move.
CREATE INDEX "Artwork_unstored_idx" ON "Artwork"("createdAt", "id") WHERE "storedAt" IS NULL;

COMMIT;
