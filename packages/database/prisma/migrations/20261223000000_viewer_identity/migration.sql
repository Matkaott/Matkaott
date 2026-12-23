BEGIN;
ALTER TABLE "Account" ADD COLUMN     "phone" TEXT;

CREATE TABLE "ViewerProfile" (
    "accountId" UUID NOT NULL,
    "personalizationPaused" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ViewerProfile_pkey" PRIMARY KEY ("accountId")
);

CREATE TABLE "LoginChallenge" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "accountId" UUID,
    "codeDigest" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retryAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),

    CONSTRAINT "LoginChallenge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeviceSession" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "tokenDigest" TEXT NOT NULL,
    "deviceLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DeviceSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LoginChallenge_phone_createdAt_idx" ON "LoginChallenge"("phone", "createdAt");

CREATE INDEX "LoginChallenge_accountId_idx" ON "LoginChallenge"("accountId");

CREATE UNIQUE INDEX "DeviceSession_tokenDigest_key" ON "DeviceSession"("tokenDigest");

CREATE INDEX "DeviceSession_accountId_revokedAt_expiresAt_idx" ON "DeviceSession"("accountId", "revokedAt", "expiresAt");

CREATE UNIQUE INDEX "Account_phone_key" ON "Account"("phone");

ALTER TABLE "ViewerProfile" ADD CONSTRAINT "ViewerProfile_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LoginChallenge" ADD CONSTRAINT "LoginChallenge_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DeviceSession" ADD CONSTRAINT "DeviceSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Account" ADD CHECK ("phone" ~ '^[+][1-9][0-9]{1,14}$');
ALTER TABLE "LoginChallenge"
    ADD CHECK ("phone" ~ '^[+][1-9][0-9]{1,14}$'),
    ADD CHECK ("attempts" >= 0),
    ADD CHECK ("createdAt" < "retryAt" AND "retryAt" <= "expiresAt");
ALTER TABLE "DeviceSession" ADD CHECK ("expiresAt" > "createdAt");

-- The runtime may edit preferences but cannot remove or reassign a profile.
INSERT INTO "ViewerProfile" ("accountId") SELECT id FROM "Account";
CREATE FUNCTION create_viewer_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO public."ViewerProfile" ("accountId") VALUES (NEW.id);
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION create_viewer_profile() FROM PUBLIC;
CREATE TRIGGER account_profile AFTER INSERT ON "Account"
    FOR EACH ROW EXECUTE FUNCTION create_viewer_profile();

GRANT SELECT, UPDATE ("personalizationPaused") ON "ViewerProfile" TO matka_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "LoginChallenge", "DeviceSession" TO matka_app;
COMMIT;
