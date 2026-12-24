BEGIN;

ALTER TABLE "Title" ADD COLUMN "publishAt" TIMESTAMPTZ(3);
ALTER TABLE "Title" ADD CONSTRAINT "Title_publishAt_check"
    CHECK (("state" = 'SCHEDULED') = ("publishAt" IS NOT NULL));

COMMIT;
