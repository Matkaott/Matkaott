BEGIN;
ALTER TABLE "LoginChallenge"
    ADD COLUMN "replacementDigest" TEXT UNIQUE,
    ADD COLUMN "replacementIds" UUID[] NOT NULL DEFAULT '{}';
GRANT INSERT ("replacementIds"), UPDATE ("attempts", "accountId", "replacementDigest", "replacementIds")
    ON "LoginChallenge" TO matka_app;
COMMIT;
