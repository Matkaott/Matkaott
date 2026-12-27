-- The runtime role already has table-level access to PlayableAsset.
ALTER TABLE "PlayableAsset"
    ADD COLUMN "providerEventAt" TIMESTAMPTZ(3),
    ADD COLUMN "providerCheckedAt" TIMESTAMPTZ(3);
