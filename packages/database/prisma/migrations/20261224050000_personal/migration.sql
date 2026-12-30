BEGIN;
CREATE TABLE "WatchlistEntry" (
  "profileId" UUID NOT NULL REFERENCES "ViewerProfile"("accountId") ON DELETE CASCADE ON UPDATE CASCADE,
  "titleId" UUID NOT NULL REFERENCES "Title"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("profileId","titleId")
);
CREATE TABLE "ViewingProgress" (
  "profileId" UUID NOT NULL REFERENCES "ViewerProfile"("accountId") ON DELETE CASCADE ON UPDATE CASCADE,
  "assetId" UUID NOT NULL REFERENCES "PlayableAsset"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  seconds INTEGER NOT NULL CHECK (seconds >= 0),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY ("profileId","assetId")
);
GRANT SELECT, INSERT, DELETE ON "WatchlistEntry" TO matka_app;
-- Writes require a current playback lease (#46).
GRANT SELECT ON "ViewingProgress" TO matka_app;
COMMIT;
