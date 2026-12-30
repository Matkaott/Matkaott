-- The runtime role already has table-level access to PlayableAsset.
ALTER TABLE "PlayableAsset" ADD COLUMN "providerFileHash" TEXT;
