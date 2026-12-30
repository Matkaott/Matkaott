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
  // Empty rows are not sent, so give the New releases row a title to hold.
  const watchable = await fixtureDb.title.create({
    data: {
      name: "Workspace release", format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
      rights: { create: { territory: "IN", startsAt: new Date(Date.now() - 3600000) } },
      assets: { create: { state: "READY" } },
    },
  });
  t.after(() => fixtureDb.title.delete({ where: { id: watchable.id } }));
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
  const liveLayout = async () => {
    const { revision, sections } = await live();
    // Rows filled from the catalogue also carry item IDs. Compare the saved rules.
    return { revision, sections: sections.map(({ items, ...rules }) => rules) };
  };
  const published = await liveLayout();
  assert.equal(published.revision, draft.revision);
  assert.deepEqual(published.sections, draft.sections);
  assert.equal(await fixtureDb.staffAuditRecord.count({
    where: { actorStaffId: staffId, action: "home.publish", outcome: "SUCCESS" },
  }), 1);

  // Force a database error after the old live marker is cleared.
  const saved = await call("home", { revision: next.revision, sections, scheduledAt: "2099-01-01T00:00:00Z" });
  assert.equal(saved.status, 201);
  const pending = await saved.json();
  assert.deepEqual(await liveLayout(), published);
  await fixtureDb.$executeRaw`ALTER TABLE "HomeVersion" ADD CONSTRAINT "test_publish_failure"
    CHECK ("publishedAt" IS NULL OR "scheduledAt" IS DISTINCT FROM TIMESTAMPTZ '2099-01-01 00:00:00Z') NOT VALID`;
  try {
    assert.equal((await publish(pending.revision)).status, 503);
    assert.deepEqual(await liveLayout(), published);
  } finally {
    await fixtureDb.$executeRaw`ALTER TABLE "HomeVersion" DROP CONSTRAINT "test_publish_failure"`;
  }
  assert.equal((await publish(pending.revision)).status, 200);
  assert.equal((await live()).revision, pending.revision);
  const latest = async () => (await call("home")).json();
  const schedule = revision => call("home/schedule", { revision });
  const restore = (revision, sourceRevision) => call("home/restore", { revision, sourceRevision });
  const current = await latest();
  assert.ok(current.history.some(item => item.revision === draft.revision && item.editor === "Test editor"));
  assert.equal(current.scheduledAt, null);
  assert.equal((await schedule(current.revision)).status, 400);
  assert.equal((await restore(current.revision, next.revision)).status, 400);
  assert.equal((await restore(draft.revision, draft.revision)).status, 409);
  for (const action of ["schedule", "restore"]) {
    assert.equal((await call(`home/${action}`, { revision: current.revision }, content.cookie)).status, 403);
  }
  const restored = await restore(current.revision, draft.revision);
  assert.equal(restored.status, 201);
  const copy = await restored.json();
  assert.deepEqual(copy.sections, draft.sections);
  assert.equal(copy.scheduledAt, null);
  assert.equal((await live()).revision, pending.revision);
  const due = new Date(Date.now() + 3000);
  const planned = await (await call("home", { ...edit, revision: copy.revision, scheduledAt: due })).json();
  assert.equal((await schedule(planned.revision)).status, 201);
  assert.equal((await schedule(planned.revision)).status, 409);
  assert.equal((await latest()).scheduled, true);
  const { runHomePublication } = await import("../worker/dist/home.js");
  assert.equal(await runHomePublication(), "idle");
  assert.equal((await live()).revision, pending.revision);
  await new Promise(resolve => setTimeout(resolve, due.getTime() - Date.now() + 100));
  assert.equal(await runHomePublication(), "completed");
  assert.equal(await runHomePublication(), "idle");
  assert.equal((await live()).revision, planned.revision);
  assert.equal((await latest()).scheduled, false);
  // Restore a curated row after its title has lost its rights.
  const title = await fixtureDb.title.create({
    data: {
      name: "Curated film", format: "MOVIE", state: "PUBLISHED", indiaAvailable: true, rating: "U",
      assets: { create: { state: "READY" } },
      rights: { create: { territory: "IN", startsAt: new Date(Date.now() - 60000) } },
    },
  });
  const curated = [{ ...sections[0], source: "Manual", filter: title.id }];
  const save = async (rows, scheduledAt = null) => {
    const response = await call("home", { revision: (await latest()).revision, sections: rows, scheduledAt });
    assert.equal(response.status, 201);
    return response.json();
  };
  const original = await save(curated);
  assert.equal((await call("home?previewAt=invalid")).status, 400);
  const beforeRights = await (await call("home?previewAt=2000-01-01T00:00:00Z")).json();
  assert.ok(!beforeRights.titles.some(t => t.id === title.id));
  assert.ok((await latest()).titles.some(t => t.id === title.id));
  assert.equal((await publish(original.revision)).status, 200);
  assert.ok((await live()).titles.some(t => t.id === title.id));
  const newer = await save(sections);
  assert.equal((await publish(newer.revision)).status, 200);
  await fixtureDb.titleRight.updateMany({ where: { titleId: title.id }, data: { endsAt: new Date() } });
  const restoredDraft = await (await restore((await latest()).revision, original.revision)).json();
  assert.equal((await publish(restoredDraft.revision)).status, 200);
  assert.deepEqual((await live()).sections, []);
  assert.ok(!(await latest()).titles.some(t => t.id === title.id));
  assert.ok(!JSON.stringify(await live()).includes(title.id));
  await fixtureDb.titleRight.updateMany({ where: { titleId: title.id }, data: { endsAt: null } });
  assert.ok((await live()).titles.some(t => t.id === title.id));
  await fixtureDb.title.update({ where: { id: title.id }, data: { state: "WITHDRAWN" } });
  assert.ok(!JSON.stringify(await live()).includes(title.id));

  const publisher = await staffSession("publisher");
  const cancelled = await save(sections, new Date(Date.now() + 60000));
  assert.equal((await call("home/schedule", { revision: cancelled.revision }, publisher.cookie)).status, 201);
  await fixtureDb.staffIdentity.update({ where: { id: publisher.staffId }, data: { disabledAt: new Date() } });
  await fixtureDb.job.updateMany({
    where: { topic: "home.publish", key: String(cancelled.revision) }, data: { availableAt: new Date(0) },
  });
  assert.equal(await runHomePublication(), "completed");
  assert.equal((await live()).revision, restoredDraft.revision);

  const obsolete = await save(sections, new Date(Date.now() + 60000));
  assert.equal((await schedule(obsolete.revision)).status, 201);
  await save(sections);
  await fixtureDb.job.updateMany({
    where: { topic: "home.publish", key: String(obsolete.revision) }, data: { availableAt: new Date(0) },
  });
  assert.equal(await runHomePublication(), "completed");
  assert.equal((await live()).revision, restoredDraft.revision);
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
  const found = async (status) =>
    (await (await call(`subscribers?q=${person.id}&status=${status}`)).json()).items.length;
  assert.equal(await found("Complimentary"), 1);
  assert.equal(await found("Paid"), 0);
  assert.equal(await found("Inactive"), 0);
  assert.equal((await call("subscribers?status=Other")).status, 400);

  // The overview returns only the blocks each account may see.
  assert.equal((await call("overview", undefined, "")).status, 403);
  const full = await call("overview");
  assert.equal(full.headers.get("cache-control"), "no-store");
  const overview = await full.json();
  assert.ok(overview.accounts.complimentary >= 1);
  assert.ok(overview.money && overview.catalogue && overview.activity);
  const limited = await (await call("overview", undefined, content.cookie)).json();
  assert.ok(limited.catalogue);
  for (const hidden of ["accounts", "money", "activity"]) assert.equal(limited[hidden], undefined);
  assert.ok(
    (await fixtureDb.staffAuditRecord.count({ where: { actorStaffId: staffId, resourceId: person.id } })) >=
      3,
  );
});
