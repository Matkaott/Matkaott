BEGIN;

ALTER TABLE "Title" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Title" ADD CONSTRAINT "Title_revision_check" CHECK ("revision" > 0);

CREATE TABLE "TitleRevision" (
    "titleId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "staffId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TitleRevision_pkey" PRIMARY KEY ("titleId", "revision"),
    CONSTRAINT "TitleRevision_titleId_fkey" FOREIGN KEY ("titleId") REFERENCES "Title"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TitleRevision_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- History is append-only for the running application.
GRANT SELECT, INSERT ON "TitleRevision" TO matka_app;

COMMIT;
