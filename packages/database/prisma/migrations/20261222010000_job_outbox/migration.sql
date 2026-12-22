CREATE TABLE "Job" (
    "topic" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    PRIMARY KEY ("topic", "key")
);

CREATE INDEX "Job_topic_completedAt_availableAt_idx"
    ON "Job" ("topic", "completedAt", "availableAt");

GRANT SELECT, INSERT ("topic", "key", "payload"),
    UPDATE ("attempts", "availableAt", "completedAt") ON "Job" TO matka_app;
