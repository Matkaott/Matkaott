BEGIN;

CREATE TABLE "TitleEmbedding" (
    "titleId" UUID NOT NULL,
    "model" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "vector" REAL[] NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TitleEmbedding_pkey" PRIMARY KEY ("titleId"),
    CONSTRAINT "TitleEmbedding_titleId_fkey" FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TitleEmbedding_vector_check" CHECK (cardinality("vector") = 384 AND array_position("vector", NULL) IS NULL)
);

GRANT SELECT, INSERT, UPDATE ON "TitleEmbedding" TO matka_app;

COMMIT;
