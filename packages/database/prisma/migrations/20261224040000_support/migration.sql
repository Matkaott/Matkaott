BEGIN;
ALTER TABLE "DeviceSession" ADD COLUMN "lastSeenAt" TIMESTAMPTZ(3);
GRANT UPDATE("lastSeenAt") ON "DeviceSession" TO matka_app;
ALTER TABLE "Account" ADD COLUMN "supportName" TEXT, ADD COLUMN "suspendedAt" TIMESTAMPTZ(3);
ALTER TABLE "StaffIdentity" ADD COLUMN theme TEXT NOT NULL DEFAULT 'light' CHECK(theme IN ('light','dark'));
GRANT UPDATE(theme, "updatedAt") ON "StaffIdentity" TO matka_app;

-- The grant trigger must resolve its tables even under the restricted caller search path.
ALTER FUNCTION public.invalidate_staff_access() SET search_path = pg_catalog, public, pg_temp;

-- Keep direct writes to grants unavailable to the application role.
CREATE FUNCTION change_staff_access(session_hash text, operation text, target uuid, label text, choices uuid[], why text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid;
BEGIN
  SELECT s."staffId" INTO actor FROM public."StaffSession" s
  JOIN public."StaffIdentity" i ON i.id=s."staffId"
  JOIN public."StaffRoleGrant" g ON g."staffId"=i.id
  JOIN public."StaffRole" r ON r.id=g."roleId"
  WHERE s."tokenDigest"=session_hash AND s."revokedAt" IS NULL AND s."expiresAt">clock_timestamp()
    AND i."disabledAt" IS NULL AND i."authzVersion"=s."authzVersion" AND r.key='super_admin'
  FOR UPDATE OF i;
  IF actor IS NULL OR length(trim(why)) < 3 OR why IS NULL THEN RAISE EXCEPTION 'Denied'; END IF;
  IF operation='role' THEN
    IF EXISTS (SELECT FROM public."StaffRole" WHERE id=target AND key='super_admin')
      OR EXISTS (SELECT FROM public."StaffPermission" WHERE id=ANY(choices) AND key='staff.roles.manage')
      THEN RAISE EXCEPTION 'Reserved authority'; END IF;
    INSERT INTO public."StaffRole" (id,key,name,description)
      VALUES (target,'custom-' || target,label,'Custom staff role')
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name;
    DELETE FROM public."StaffRolePermission" WHERE "roleId"=target;
    INSERT INTO public."StaffRolePermission" ("roleId","permissionId") SELECT target,unnest(choices);
  ELSIF operation='assign' AND target<>actor THEN
    PERFORM 1 FROM public."StaffIdentity" WHERE id=target FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown staff'; END IF;
    DELETE FROM public."StaffRoleGrant" WHERE "staffId"=target;
    INSERT INTO public."StaffRoleGrant" ("staffId","roleId") SELECT target,unnest(choices);
  ELSIF operation='revoke' THEN
    UPDATE public."StaffSession" SET "revokedAt"=now() WHERE "staffId"=target AND "revokedAt" IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'No active sessions'; END IF;
  ELSE RAISE EXCEPTION 'Unknown operation';
  END IF;
  INSERT INTO public."StaffAuditRecord" (id,"actorStaffId",action,"resourceType","resourceId",reason,outcome,metadata)
  VALUES (gen_random_uuid(),actor,'staff.' || operation,'access',target::text,why,'SUCCESS',jsonb_build_object('selected',choices));
END;
$$;
REVOKE ALL ON FUNCTION change_staff_access(text,text,uuid,text,uuid[],text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION change_staff_access(text,text,uuid,text,uuid[],text) TO matka_app;
COMMIT;
