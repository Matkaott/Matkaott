BEGIN;

ALTER TABLE "HomeVersion" ADD COLUMN "publishedAt" TIMESTAMPTZ(3);

-- The seeded homepage is the initial live version. Later rows remain drafts until
-- an authorized staff action publishes them.
UPDATE "HomeVersion"
SET "publishedAt" = CURRENT_TIMESTAMP
WHERE revision = (SELECT MIN(revision) FROM "HomeVersion");

CREATE UNIQUE INDEX "HomeVersion_one_published_idx"
  ON "HomeVersion" ((1))
  WHERE "publishedAt" IS NOT NULL;

GRANT UPDATE("publishedAt") ON "HomeVersion" TO matka_app;
COMMIT;
