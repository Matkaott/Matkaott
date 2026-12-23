BEGIN;

CREATE TYPE "StaffAuditOutcome" AS ENUM ('SUCCESS', 'DENIED', 'FAILURE');

CREATE TABLE "StaffIdentity" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "passwordDigest" TEXT NOT NULL,
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT true,
    "mfaSecret" TEXT,
    "authzVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "disabledAt" TIMESTAMPTZ(3),
    CONSTRAINT "StaffIdentity_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffIdentity_email_key" ON "StaffIdentity"("email");
ALTER TABLE "StaffIdentity" ADD CONSTRAINT "StaffIdentity_email_check" CHECK ("email" = lower("email") AND length("email") BETWEEN 3 AND 320);

CREATE TABLE "StaffRole" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "builtIn" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffRole_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffRole_key_key" ON "StaffRole"("key");

CREATE TABLE "StaffPermission" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffPermission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StaffPermission_key_key" ON "StaffPermission"("key");

CREATE TABLE "StaffRoleGrant" (
    "staffId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffRoleGrant_pkey" PRIMARY KEY ("staffId", "roleId"),
    CONSTRAINT "StaffRoleGrant_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StaffRoleGrant_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "StaffRole"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "StaffRoleGrant_roleId_idx" ON "StaffRoleGrant"("roleId");

CREATE TABLE "StaffRolePermission" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffRolePermission_pkey" PRIMARY KEY ("roleId", "permissionId"),
    CONSTRAINT "StaffRolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "StaffRole"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StaffRolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "StaffPermission"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "StaffRolePermission_permissionId_idx" ON "StaffRolePermission"("permissionId");

CREATE TABLE "StaffPermissionGrant" (
    "staffId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffPermissionGrant_pkey" PRIMARY KEY ("staffId", "permissionId"),
    CONSTRAINT "StaffPermissionGrant_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StaffPermissionGrant_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "StaffPermission"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "StaffPermissionGrant_permissionId_idx" ON "StaffPermissionGrant"("permissionId");

CREATE TABLE "StaffSession" (
    "id" UUID NOT NULL,
    "staffId" UUID NOT NULL,
    "tokenDigest" TEXT NOT NULL,
    "authzVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),
    CONSTRAINT "StaffSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffSession_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StaffSession_tokenDigest_key" ON "StaffSession"("tokenDigest");
CREATE INDEX "StaffSession_staffId_revokedAt_expiresAt_idx" ON "StaffSession"("staffId", "revokedAt", "expiresAt");
ALTER TABLE "StaffSession" ADD CHECK ("expiresAt" > "createdAt");

CREATE TABLE "StaffMfaChallenge" (
    "id" UUID NOT NULL,
    "staffId" UUID NOT NULL,
    "authzVersion" INTEGER NOT NULL, "usedStep" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "consumedAt" TIMESTAMPTZ(3),
    CONSTRAINT "StaffMfaChallenge_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffMfaChallenge_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "StaffIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StaffMfaChallenge_staffId_usedStep_key" ON "StaffMfaChallenge" ("staffId", "usedStep");
CREATE INDEX "StaffMfaChallenge_staffId_createdAt_idx" ON "StaffMfaChallenge"("staffId", "createdAt");
ALTER TABLE "StaffMfaChallenge" ADD CHECK ("attempts" >= 0 AND "expiresAt" > "createdAt");

CREATE TABLE "StaffAuditRecord" (
    "id" UUID NOT NULL,
    "actorStaffId" UUID,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "reason" TEXT NOT NULL,
    "outcome" "StaffAuditOutcome" NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffAuditRecord_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffAuditRecord_actorStaffId_fkey" FOREIGN KEY ("actorStaffId") REFERENCES "StaffIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "StaffAuditRecord_actorStaffId_createdAt_idx" ON "StaffAuditRecord"("actorStaffId", "createdAt");
CREATE INDEX "StaffAuditRecord_resourceType_resourceId_createdAt_idx" ON "StaffAuditRecord"("resourceType", "resourceId", "createdAt");

-- Changing a role or grant revokes every existing session that could have relied on it.
CREATE FUNCTION invalidate_staff_access() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE affected uuid[];
BEGIN
  IF TG_TABLE_NAME = 'StaffRolePermission' THEN
    SELECT array_agg("staffId") INTO affected FROM "StaffRoleGrant"
      WHERE "roleId" IN (OLD."roleId", NEW."roleId");
  ELSE
    affected := ARRAY[OLD."staffId", NEW."staffId"];
  END IF;
  UPDATE "StaffIdentity" SET "authzVersion" = "authzVersion" + 1 WHERE id = ANY(affected);
  UPDATE "StaffSession" SET "revokedAt" = CURRENT_TIMESTAMP
    WHERE "staffId" = ANY(affected) AND "revokedAt" IS NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER staff_role_change AFTER INSERT OR UPDATE OR DELETE ON "StaffRoleGrant"
  FOR EACH ROW EXECUTE FUNCTION invalidate_staff_access();
CREATE TRIGGER staff_direct_change AFTER INSERT OR UPDATE OR DELETE ON "StaffPermissionGrant"
  FOR EACH ROW EXECUTE FUNCTION invalidate_staff_access();
CREATE TRIGGER staff_permission_change AFTER INSERT OR UPDATE OR DELETE ON "StaffRolePermission"
  FOR EACH ROW EXECUTE FUNCTION invalidate_staff_access();
-- Starter roles are intentionally narrow. Individual analytics is never implied by subscriber access.
INSERT INTO "StaffPermission" ("id", "key", "description") VALUES
  ('a0000000-0000-4000-8000-000000000001', 'catalogue.read', 'View catalogue records'),
  ('a0000000-0000-4000-8000-000000000002', 'catalogue.write', 'Create and edit catalogue records'),
  ('a0000000-0000-4000-8000-000000000003', 'media.upload', 'Request a media upload authorization'),
  ('a0000000-0000-4000-8000-000000000004', 'publish.write', 'Publish approved catalogue records'),
  ('a0000000-0000-4000-8000-000000000005', 'homepage.publish', 'Publish subscriber homepage versions'),
  ('a0000000-0000-4000-8000-000000000006', 'subscriber.read', 'View masked subscriber records'),
  ('a0000000-0000-4000-8000-000000000007', 'subscriber.sessions', 'Assist with subscriber device sessions'),
  ('a0000000-0000-4000-8000-000000000008', 'commerce.read', 'View commerce records'),
  ('a0000000-0000-4000-8000-000000000009', 'commerce.refund', 'Issue an approved refund'),
  ('a0000000-0000-4000-8000-00000000000a', 'staff.roles.manage', 'Manage staff roles and grants'),
  ('a0000000-0000-4000-8000-00000000000b', 'audit.read', 'Review staff audit records'),
  ('a0000000-0000-4000-8000-00000000000c', 'analytics.individual.read', 'View individual viewing analytics');
INSERT INTO "StaffRole" ("id", "key", "name", "description", "builtIn") VALUES
  ('b0000000-0000-4000-8000-000000000001', 'content', 'Content Editor', 'Create and edit catalogue records and request media uploads', true),
  ('b0000000-0000-4000-8000-000000000002', 'publisher', 'Publisher', 'Publish approved catalogue and homepage changes', true),
  ('b0000000-0000-4000-8000-000000000003', 'support', 'Support', 'Assist with subscriber access and sessions', true),
  ('b0000000-0000-4000-8000-000000000004', 'finance', 'Finance', 'View commerce records and issue approved refunds', true),
  ('b0000000-0000-4000-8000-000000000005', 'super_admin', 'Super Admin', 'Manage staff access and all explicitly listed operations', true);
INSERT INTO "StaffRolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM (VALUES
  ('content','catalogue.read'),('content','catalogue.write'),('content','media.upload'),
  ('publisher','catalogue.read'),('publisher','publish.write'),('publisher','homepage.publish'),
  ('support','subscriber.read'),('support','subscriber.sessions'),
  ('finance','commerce.read'),('finance','commerce.refund'),
  ('super_admin','catalogue.read'),('super_admin','catalogue.write'),('super_admin','media.upload'),
  ('super_admin','publish.write'),('super_admin','homepage.publish'),('super_admin','subscriber.read'),
  ('super_admin','subscriber.sessions'),('super_admin','commerce.read'),('super_admin','commerce.refund'),
  ('super_admin','staff.roles.manage'),('super_admin','audit.read')
) AS seeds(role_key, permission_key)
JOIN "StaffRole" r ON r."key" = seeds.role_key
JOIN "StaffPermission" p ON p."key" = seeds.permission_key;

GRANT SELECT ON "StaffIdentity", "StaffRole", "StaffPermission", "StaffRolePermission",
    "StaffRoleGrant", "StaffPermissionGrant" TO matka_app;
GRANT SELECT, INSERT ("id", "staffId", "tokenDigest", "authzVersion", "createdAt", "expiresAt", "lastSeenAt"),
    UPDATE ("revokedAt") ON "StaffSession" TO matka_app;
GRANT SELECT, INSERT ("id", "staffId", "authzVersion", "attempts", "createdAt", "expiresAt"),
    UPDATE ("attempts", "consumedAt", "usedStep") ON "StaffMfaChallenge" TO matka_app;
GRANT SELECT, INSERT ON "StaffAuditRecord" TO matka_app;
COMMIT;
