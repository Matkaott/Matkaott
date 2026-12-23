BEGIN;

CREATE TYPE "TitleFormat" AS ENUM ('SERIES', 'MOVIE', 'SHORT_FILM');
CREATE TYPE "TitleState" AS ENUM ('DRAFT', 'REVIEW', 'READY', 'SCHEDULED', 'PUBLISHED', 'WITHDRAWN');
CREATE TYPE "AssetState" AS ENUM ('PENDING', 'UPLOADING', 'PROCESSING', 'READY', 'FAILED', 'WITHDRAWN');

CREATE TABLE "Title" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "format" "TitleFormat" NOT NULL,
    "synopsis" TEXT,
    "rating" TEXT,
    "ratingAdvice" TEXT,
    "artwork" JSONB,
    "state" "TitleState" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Title_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Season" (
    "id" UUID NOT NULL,
    "titleId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Season_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Episode" (
    "id" UUID NOT NULL,
    "seasonId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT,
    "synopsis" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Episode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PlayableAsset" (
    "id" UUID NOT NULL,
    "titleId" UUID,
    "episodeId" UUID,
    "providerLibraryId" TEXT,
    "providerVideoId" TEXT,
    "state" "AssetState" NOT NULL DEFAULT 'PENDING',
    "captions" JSONB,
    "artwork" JSONB,
    "durationSeconds" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlayableAsset_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Trailer" (
    "id" UUID NOT NULL,
    "titleId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "approvedForPreview" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Trailer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TitleRight" (
    "id" UUID NOT NULL,
    "titleId" UUID NOT NULL,
    "territory" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TitleRight_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Season_titleId_number_key" ON "Season"("titleId", "number");
CREATE UNIQUE INDEX "Episode_seasonId_number_key" ON "Episode"("seasonId", "number");
CREATE INDEX "PlayableAsset_titleId_state_idx" ON "PlayableAsset"("titleId", "state");
CREATE INDEX "PlayableAsset_episodeId_state_idx" ON "PlayableAsset"("episodeId", "state");
CREATE UNIQUE INDEX "PlayableAsset_id_titleId_key" ON "PlayableAsset"("id", "titleId");
CREATE UNIQUE INDEX "PlayableAsset_providerLibraryId_providerVideoId_key"
    ON "PlayableAsset"("providerLibraryId", "providerVideoId");
CREATE UNIQUE INDEX "Trailer_assetId_key" ON "Trailer"("assetId");
CREATE INDEX "Trailer_titleId_approvedForPreview_idx" ON "Trailer"("titleId", "approvedForPreview");
CREATE UNIQUE INDEX "TitleRight_titleId_territory_startsAt_key"
    ON "TitleRight"("titleId", "territory", "startsAt");
CREATE INDEX "TitleRight_titleId_territory_startsAt_endsAt_idx"
    ON "TitleRight"("titleId", "territory", "startsAt", "endsAt");
CREATE INDEX "Title_state_createdAt_idx" ON "Title"("state", "createdAt");

ALTER TABLE "Season"
    ADD CONSTRAINT "Season_titleId_fkey"
    FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Episode"
    ADD CONSTRAINT "Episode_seasonId_fkey"
    FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlayableAsset"
    ADD CONSTRAINT "PlayableAsset_titleId_fkey"
    FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "PlayableAsset_episodeId_fkey"
    FOREIGN KEY ("episodeId") REFERENCES "Episode"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Trailer"
    ADD CONSTRAINT "Trailer_titleId_fkey"
    FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "Trailer_assetId_titleId_fkey"
    FOREIGN KEY ("assetId", "titleId") REFERENCES "PlayableAsset"("id", "titleId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TitleRight"
    ADD CONSTRAINT "TitleRight_titleId_fkey"
    FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Season" ADD CONSTRAINT "Season_number_check" CHECK ("number" > 0);
ALTER TABLE "Episode" ADD CONSTRAINT "Episode_number_check" CHECK ("number" > 0);
ALTER TABLE "PlayableAsset" ADD CHECK (num_nonnulls("titleId", "episodeId") = 1);
ALTER TABLE "PlayableAsset" ADD CONSTRAINT "PlayableAsset_durationSeconds_check"
    CHECK ("durationSeconds" IS NULL OR "durationSeconds" > 0);
ALTER TABLE "TitleRight" ADD CONSTRAINT "TitleRight_window_check"
    CHECK ("endsAt" IS NULL OR "startsAt" < "endsAt");

GRANT SELECT, INSERT, UPDATE, DELETE
    ON "Title", "Season", "Episode", "PlayableAsset", "Trailer", "TitleRight"
    TO matka_app;

COMMIT;
