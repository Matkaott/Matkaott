BEGIN;

CREATE TABLE "ContinueWatchingDismissal" (
  "profileId" UUID NOT NULL REFERENCES "ViewerProfile"("accountId") ON DELETE CASCADE ON UPDATE CASCADE,
  "titleId" UUID NOT NULL REFERENCES "Title"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "hiddenAt" TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY ("profileId","titleId")
);
GRANT SELECT, INSERT, UPDATE ("hiddenAt") ON "ContinueWatchingDismissal" TO matka_app;

COMMIT;
