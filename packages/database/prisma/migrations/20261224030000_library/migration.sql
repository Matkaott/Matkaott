BEGIN;

CREATE TYPE "ArtworkCropKind" AS ENUM ('POSTER', 'LANDSCAPE', 'HERO_MOBILE', 'SQUARE');

ALTER TABLE "Title"
    ADD COLUMN "genres" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "languages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "descriptors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "credits" JSONB,
    ADD COLUMN "indiaAvailable" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Artwork" (
    "id" UUID NOT NULL,
    "titleId" UUID NOT NULL,
    "altText" TEXT NOT NULL,
    "original" BYTEA NOT NULL,
    "originalMime" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Artwork_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Artwork_titleId_fkey" FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Artwork_dimensions_check" CHECK ("width" > 0 AND "height" > 0)
);
CREATE INDEX "Artwork_titleId_createdAt_idx" ON "Artwork"("titleId", "createdAt");

CREATE TABLE "ArtworkCrop" (
    "id" UUID NOT NULL,
    "artworkId" UUID NOT NULL,
    "kind" "ArtworkCropKind" NOT NULL,
    "altText" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "mime" TEXT NOT NULL DEFAULT 'image/webp',
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ArtworkCrop_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ArtworkCrop_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "Artwork"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ArtworkCrop_dimensions_check" CHECK ("width" > 0 AND "height" > 0)
);
CREATE UNIQUE INDEX "ArtworkCrop_artworkId_kind_key" ON "ArtworkCrop"("artworkId", "kind");

GRANT SELECT, INSERT, UPDATE, DELETE ON "Artwork", "ArtworkCrop" TO matka_app;

COMMIT;
