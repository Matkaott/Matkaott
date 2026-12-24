import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

test("staff workspace protects home revisions, permissions and subscriber operations", async (t) => {
  const { base, cookie, staffId } = await staffServer(t);
  const env = process.env.MATKA_ENV;
  try {
    for (const path of ["/hero.png", "/posters.png"]) {
      process.env.MATKA_ENV = "development";
      assert.equal((await fetch(base + path)).status, 200);
      process.env.MATKA_ENV = "staging";
      assert.equal((await fetch(base + path)).status, 404);
    }
  } finally {
    process.env.MATKA_ENV = env;
  }
  const call = (path, body, auth = cookie) =>
    fetch(`${base}/api/v1/admin/${path}`, {
      headers: { cookie: auth, "Content-Type": "application/json" },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
  assert.equal((await call("home", undefined, "")).status, 403);
  const { sections, revision } = await (await call("home")).json();
  const edit = { revision, sections: sections.slice().reverse(), scheduledAt: null };
  assert.equal((await call("home", { ...edit, sections: [] })).status, 400);
  const writes = await Promise.all([call("home", edit), call("home", edit)]);
  assert.deepEqual(writes.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual((await (await call("home")).json()).sections, edit.sections);
  const draft = await (await call("home")).json();
  const token = randomBytes(32).toString("base64url");
  await fixtureDb.account.create({
    data: {
      phone: `+91988${Math.floor(1000000 + Math.random() * 9000000)}`,
      sessions: { create: {
        tokenDigest: createHash("sha256").update(token).digest("hex"),
        deviceLabel: "Viewer",
        expiresAt: new Date(Date.now() + 60000),
      } },
    },
  });
  const live = async () => {
    const response = await fetch(`${base}/api/v1/home`, { headers: { cookie: `__Host-matka=${token}` } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const content = await staffSession("content");
  assert.equal((await call("home", undefined, content.cookie)).status, 200);
  assert.equal((await call("home/publish", { revision: draft.revision }, content.cookie)).status, 403);
  const publish = revision => call("home/publish", { revision });
  assert.equal((await fetch(`${base}/api/v1/home`)).status, 403);
  assert.equal((await call("home/publish", { revision: draft.revision }, "")).status, 403);
  assert.equal((await publish(revision)).status, 409);
  const race = await Promise.all([publish(draft.revision), publish(draft.revision)]);
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  for (const response of race) assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await race.find(r => !r.ok).json(), { error: { code: "STALE_REVISION" } });
  const next = await race.find(r => r.ok).json();
  assert.equal(next.publishedRevision, draft.revision);
  assert.equal((await call("home", { ...edit, revision: draft.revision })).status, 409);
  const published = await live();
  assert.deepEqual(published, { revision: draft.revision, sections: draft.sections });
  assert.equal(await fixtureDb.staffAuditRecord.count({
    where: { actorStaffId: staffId, action: "home.publish", outcome: "SUCCESS" },
  }), 1);

  // Force a database error after the old live marker is cleared.
  const saved = await call("home", { revision: next.revision, sections, scheduledAt: "2099-01-01T00:00:00Z" });
  assert.equal(saved.status, 201);
  const pending = await saved.json();
  assert.deepEqual(await live(), published);
  await fixtureDb.$executeRaw`ALTER TABLE "HomeVersion" ADD CONSTRAINT "test_publish_failure"
    CHECK ("publishedAt" IS NULL OR "scheduledAt" IS DISTINCT FROM TIMESTAMPTZ '2099-01-01 00:00:00Z') NOT VALID`;
  try {
    assert.equal((await publish(pending.revision)).status, 503);
    assert.deepEqual(await live(), published);
  } finally {
    await fixtureDb.$executeRaw`ALTER TABLE "HomeVersion" DROP CONSTRAINT "test_publish_failure"`;
  }
  assert.equal((await publish(pending.revision)).status, 200);
  assert.equal((await live()).revision, pending.revision);
  assert.equal((await call("workspace", { theme: "dark" })).status, 200);
  assert.equal((await (await call("workspace")).json()).theme, "dark");
  const role = { operation: "role", name: "Guest editor", choices: [], reason: "Test setup" };
  assert.equal((await call("roles", role)).status, 200);
  const roles = await (await call("roles")).json();
  assert.ok(roles.roles.some((r) => r.name === role.name));
  assert.equal(
    (await call("roles", { ...role, id: roles.roles.find((r) => r.key === "super_admin").id })).status,
    403,
  );
  const editor = await fixtureDb.staffIdentity.create({
    data: { email: `${randomUUID()}@example.test`, displayName: "Editor", passwordDigest: "disabled" },
  });
  const assignment = {
    operation: "assign",
    id: editor.id,
    reason: "Test role assignment",
    choices: [roles.roles.find((r) => r.key === "publisher").id],
  };
  assert.equal((await call("roles", assignment)).status, 200);
  assert.equal((await call("roles", { ...assignment, choices: [] })).status, 200);
  assert.equal(await fixtureDb.staffRoleGrant.count({ where: { staffId: editor.id } }), 0);
  const person = await fixtureDb.account.create({
    data: { phone: `+91988${Math.floor(1000000 + Math.random() * 9000000)}` },
  });
  const query = `subscribers?q=${person.id}`;
  const list = await (await call(query)).json();
  assert.equal(list.items.length, 1);
  assert.ok(!JSON.stringify(list).includes(person.phone));
  const action = {
    accountId: person.id,
    action: "grant",
    days: 10,
    reason: "Pilot award",
    requestKey: randomUUID(),
  };
  assert.equal((await call("subscribers", { ...action, reason: "" })).status, 400);
  assert.equal((await call("subscribers", action)).status, 200);
  await call("subscribers", action);
  assert.equal(await fixtureDb.accessGrant.count({ where: { accountId: person.id } }), 1);
  for (const op of ["suspend", "reactivate"]) {
    assert.equal(
      (await call("subscribers", { accountId: person.id, action: op, reason: "Testing status" })).status,
      200,
    );
    const row = await fixtureDb.account.findUniqueOrThrow({ where: { id: person.id } });
    assert.equal(!!row.suspendedAt, op === "suspend");
  }
  assert.ok(
    (await fixtureDb.staffAuditRecord.count({ where: { actorStaffId: staffId, resourceId: person.id } })) >=
      3,
  );
});
