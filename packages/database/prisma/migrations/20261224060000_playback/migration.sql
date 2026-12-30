CREATE TABLE "PlaybackLease" (
  "accountId" UUID PRIMARY KEY REFERENCES "Account"("id") ON DELETE CASCADE,
  "sessionId" UUID NOT NULL REFERENCES "DeviceSession"("id") ON DELETE CASCADE,
  "assetId" UUID NOT NULL REFERENCES "PlayableAsset"("id") ON DELETE CASCADE,
  "generation" UUID NOT NULL,
  "tokenDigest" TEXT NOT NULL,
  "heartbeatAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "PlaybackLease" TO matka_app;
