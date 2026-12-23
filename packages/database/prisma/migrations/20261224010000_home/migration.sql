BEGIN;
CREATE TABLE "HomeVersion" (
  revision INTEGER PRIMARY KEY CHECK (revision > 0),
  "authorId" UUID REFERENCES "StaffIdentity"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "scheduledAt" TIMESTAMPTZ(3),
  sections JSONB NOT NULL CHECK (jsonb_typeof(sections) = 'array' AND jsonb_array_length(sections) BETWEEN 1 AND 50),
  CHECK (revision = 1 OR "authorId" IS NOT NULL)
);
INSERT INTO "HomeVersion" (revision, sections) VALUES (1, '[
  {"name":"Featured","layout":"Hero carousel","source":"Manual","limit":5,"visible":true,"filter":""},
  {"name":"Continue watching","layout":"Landscape","source":"Continue watching","limit":12,"visible":true,"filter":""},
  {"name":"New releases","layout":"Portrait","source":"New releases","limit":12,"visible":true,"filter":""}
]');
GRANT SELECT, INSERT ON "HomeVersion" TO matka_app;

INSERT INTO "StaffPermission" (id,key,description) VALUES
  (gen_random_uuid(),'plans.manage','Manage plan versions and offers'),
  (gen_random_uuid(),'homepage.edit','Edit homepage drafts'),
  (gen_random_uuid(),'subscriber.edit','Edit subscriber details'),
  (gen_random_uuid(),'subscriber.suspend','Suspend or reactivate subscribers'),
  (gen_random_uuid(),'subscriber.grant','Grant complimentary access'),
  (gen_random_uuid(),'subscriber.extend','Extend paid-through time');
INSERT INTO "StaffRolePermission" ("roleId","permissionId")
SELECT r.id,p.id FROM "StaffRole" r CROSS JOIN "StaffPermission" p
WHERE p.key IN ('plans.manage','homepage.edit','subscriber.edit','subscriber.suspend','subscriber.grant','subscriber.extend')
AND (r.key = 'super_admin' OR (r.key = 'finance' AND p.key = 'plans.manage')
  OR (r.key IN ('publisher','content') AND p.key = 'homepage.edit'));
COMMIT;
