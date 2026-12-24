import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

const hour = 3600000;
const window = (from, to) => ({
  territory: "IN",
  startsAt: new Date(Date.now() + from).toISOString(),
  endsAt: to === undefined ? null : new Date(Date.now() + to).toISOString(),
});
const complete = {
  rating: "U",
  descriptors: ["Gentle tones"],
  indiaAvailable: true,
  rights: [window(-hour)],
};

function client(base, cookie) {
  const send = (method) => (path, body) =>
    fetch(`${base}/api/v1/admin/${path}`, {
      method,
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify(body),
    });
  const [get, post, patch] = ["GET", "POST", "PATCH"].map(send);
  const read = async (id) => {
    const response = await get(`library/${id}`);
    assert.equal(response.status, 200);
    return response.json();
  };
  const act = async (id, action, extra) =>
    post(`library/${id}/${action}`, { revision: (await read(id)).revision, ...extra });
  return { get, post, patch, read, act };
}

// Only a verified provider callback can mark media ready, so fixtures stand in for it.
async function draft(t, staff, input = complete, format = "MOVIE") {
  const response = await staff.post("library", { name: "Publication test", format, ...input });
  assert.equal(response.status, 201);
  const { id } = await response.json();
  t.after(() => fixtureDb.title.delete({ where: { id } }));
  if (format !== "SERIES") {
    const asset = await staff.post(`library/${id}/assets`, {});
    assert.equal(asset.status, 201);
    await encoded((await asset.json()).id);
  }
  return id;
}
const encoded = (id) => fixtureDb.playableAsset.update({ where: { id }, data: { state: "READY" } });

async function rejects(response, status, error) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { error });
}

test("title publication", async (t) => {
  const { base, cookie } = await staffServer(t);
  const admin = client(base, cookie);
  const onSale = async (id) => (await (await admin.get("home")).json()).titles.some((title) => title.id === id);

  await t.test("reports every missing requirement and refuses to publish until all are met", async (t) => {
    const created = await admin.post("library", { name: "Empty draft", format: "MOVIE" });
    const { id } = await created.json();
    t.after(() => fixtureDb.title.delete({ where: { id } }));
    const missing = ["MEDIA", "RIGHTS", "RATING", "DESCRIPTORS", "INDIA_AVAILABILITY"];
    const empty = await admin.read(id);
    assert.deepEqual(empty.missing, missing);
    assert.deepEqual(empty.history.map(({ action, editor }) => [action, editor]), [["create", "Test editor"]]);
    await rejects(await admin.act(id, "publish"), 422, { code: "NOT_READY", missing });
    assert.equal((await admin.read(id)).state, "DRAFT");

    const ready = await draft(t, admin);
    assert.deepEqual((await admin.read(ready)).missing, []);
    assert.equal(await onSale(ready), false);
    assert.equal((await admin.act(ready, "publish")).status, 200);
    assert.equal((await admin.read(ready)).state, "PUBLISHED");
    assert.equal(await onSale(ready), true);
  });

  await t.test("blocks each unmet requirement on its own", async (t) => {
    const cases = [
      ["RATING", { rating: "A" }],
      ["RATING", { rating: "U/A 7+" }],
      ["RATING", { rating: null }],
      ["DESCRIPTORS", { descriptors: [] }],
      ["INDIA_AVAILABILITY", { indiaAvailable: false }],
      ["RIGHTS", { rights: [] }],
      ["RIGHTS", { rights: [window(-2 * hour, -hour)] }],
      ["RIGHTS", { rights: [window(hour)] }],
      ["RIGHTS", { rights: [{ ...window(-hour), territory: "US" }] }],
    ];
    for (const [item, change] of cases) {
      const id = await draft(t, admin, { ...complete, ...change });
      await rejects(await admin.act(id, "publish"), 422, { code: "NOT_READY", missing: [item] });
    }
  });

  await t.test("needs processed media, not a trailer, and a video for every episode", async (t) => {
    const notReady = { code: "NOT_READY", missing: ["MEDIA"] };
    const film = await admin.post("library", { name: "Trailer only", format: "MOVIE", ...complete });
    const { id } = await film.json();
    t.after(() => fixtureDb.title.delete({ where: { id } }));
    const trailer = await (await admin.post(`library/${id}/trailers`, {})).json();
    await encoded(trailer.asset.id);
    await rejects(await admin.act(id, "publish"), 422, notReady);
    const main = await (await admin.post(`library/${id}/assets`, {})).json();
    await rejects(await admin.act(id, "publish"), 422, notReady);
    await encoded(main.id);
    assert.equal((await admin.act(id, "publish")).status, 200);

    const series = await draft(t, admin, complete, "SERIES");
    await rejects(await admin.act(series, "publish"), 422, notReady);
    const season = await (await admin.post(`library/${series}/seasons`, { number: 1 })).json();
    await rejects(await admin.act(series, "publish"), 422, notReady);
    for (const number of [1, 2]) {
      const episode = await (await admin.post(`library/seasons/${season.id}/episodes`, { number })).json();
      const asset = await (await admin.post(`library/episodes/${episode.id}/assets`, {})).json();
      await rejects(await admin.act(series, "publish"), 422, notReady);
      await encoded(asset.id);
    }
    assert.equal((await admin.act(series, "publish")).status, 200);
    assert.equal(await onSale(series), true);
  });

  const { runTitlePublication, runTitleReconciliation } = await import("../worker/dist/title.js");
  const drain = async () => {
    while ((await runTitlePublication()) !== "idle");
  };
  // Moves a scheduled release into the past, which stands in for waiting.
  const makeDue = async (id) => {
    const past = new Date(Date.now() - 1000);
    const { revision } = await fixtureDb.title.update({ where: { id }, data: { publishAt: past } });
    await fixtureDb.job.update({
      where: { topic_key: { topic: "title.publish", key: `${id}:${revision}` } },
      data: { availableAt: past },
    });
  };
  const later = (ms = hour) => new Date(Date.now() + ms).toISOString();

  const contentStaff = await staffSession("content");
  const content = client(base, contentStaff.cookie);
  const publisherStaff = await staffSession("publisher");
  const publisher = client(base, publisherStaff.cookie);

  await t.test("editors submit, publishers review, and every step is recorded", async (t) => {
    const id = await draft(t, content);
    for (const action of ["approve", "publish", "return"]) {
      await rejects(await content.act(id, action), 403, { code: "FORBIDDEN" });
    }
    await rejects(await publisher.act(id, "submit"), 403, { code: "FORBIDDEN" });
    for (const action of ["approve", "return"]) {
      await rejects(await publisher.act(id, action), 400, { code: "INVALID_REQUEST" });
    }
    const steps = [
      [content, "submit", "REVIEW", "Ready for a look"],
      [publisher, "return", "DRAFT", "Fix the synopsis"],
      [content, "submit", "REVIEW"],
      [publisher, "approve", "READY"],
      [publisher, "publish", "PUBLISHED", "Launch day"],
    ];
    const before = (await content.read(id)).history.length;
    for (const [staff, action, state, note] of steps) {
      const { revision } = await staff.read(id);
      const response = await staff.act(id, action, { note });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { state, revision: revision + 1 });
    }
    const { history, revision } = await content.read(id);
    assert.equal(history[0].revision, revision);
    assert.equal(history[0].editor, "Test editor");
    assert.deepEqual(
      history.slice(0, history.length - before).map(({ action, note }) => [action, note]),
      steps.map(([, action, , note]) => [action, note ?? null]).reverse(),
    );

    const audits = await fixtureDb.staffAuditRecord.findMany({
      where: { resourceType: "title", resourceId: id, action: "admin.library.publish" },
    });
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actorStaffId, publisherStaff.staffId);
    assert.equal(audits[0].outcome, "SUCCESS");
    assert.deepEqual(audits[0].metadata, { revision });
    // Free text and title names stay out of the audit log.
    const log = JSON.stringify(await fixtureDb.staffAuditRecord.findMany({ where: { resourceId: id } }));
    assert.doesNotMatch(log, /Launch day|Publication test/);
  });

  await t.test("approval also needs a complete title, and refusals are audited", async (t) => {
    const id = await draft(t, content, { ...complete, rating: "A" });
    assert.equal((await content.act(id, "submit")).status, 200);
    const { revision } = await publisher.read(id);
    for (const action of ["approve", "publish"]) {
      await rejects(await publisher.act(id, action), 422, { code: "NOT_READY", missing: ["RATING"] });
      const audit = await fixtureDb.staffAuditRecord.findFirstOrThrow({
        where: { resourceId: id, action: `admin.library.${action}` },
      });
      assert.deepEqual([audit.outcome, audit.metadata], ["DENIED", { revision, missing: ["RATING"] }]);
    }
    assert.equal((await publisher.read(id)).state, "REVIEW");
  });

  await t.test("only one of two simultaneous publications succeeds", async (t) => {
    const id = await draft(t, admin);
    const { revision } = await admin.read(id);
    const race = await Promise.all([1, 2].map(() => admin.post(`library/${id}/publish`, { revision })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    await rejects(race.find((r) => !r.ok), 409, { code: "STALE_REVISION" });
    await rejects(await admin.post(`library/${id}/publish`, {}), 400, { code: "INVALID_REQUEST" });
    await rejects(await admin.post(`library/${id}/archive`, { revision }), 400, { code: "INVALID_REQUEST" });
  });

  await t.test("an edit during review makes the reviewer's copy stale and cancels approval", async (t) => {
    const id = await draft(t, content);
    assert.equal((await content.act(id, "submit")).status, 200);
    const { revision } = await publisher.read(id);
    assert.equal((await content.patch(`library/${id}`, { synopsis: "Changed" })).status, 200);
    const edited = await publisher.read(id);
    assert.deepEqual([edited.state, edited.revision], ["REVIEW", revision + 1]);
    assert.deepEqual([edited.history[0].action, edited.history[0].editor], ["update", "Test editor"]);
    await rejects(await publisher.post(`library/${id}/publish`, { revision }), 409, { code: "STALE_REVISION" });

    assert.equal((await publisher.act(id, "approve")).status, 200);
    assert.equal((await content.post(`library/${id}/assets`, {})).status, 201);
    assert.equal((await publisher.read(id)).state, "DRAFT");
  });

  await t.test("published titles change only with publishing permission", async (t) => {
    const id = await draft(t, content, complete, "SERIES");
    const season = await (await content.post(`library/${id}/seasons`, { number: 1 })).json();
    const episode = await (await content.post(`library/seasons/${season.id}/episodes`, { number: 1 })).json();
    const asset = await (await content.post(`library/episodes/${episode.id}/assets`, {})).json();
    await encoded(asset.id);
    const spare = await (await content.post(`library/episodes/${episode.id}/assets`, {})).json();
    assert.equal((await publisher.act(id, "publish")).status, 200);

    const live = await content.read(id);
    const attempts = [
      ["patch", `library/${id}`, { synopsis: "Unreviewed" }],
      ["post", `library/${id}/seasons`, { number: 2 }],
      ["patch", `library/seasons/${season.id}`, { name: "Unreviewed" }],
      ["post", `library/seasons/${season.id}/episodes`, { number: 2 }],
      ["patch", `library/episodes/${episode.id}`, { name: "Unreviewed" }],
      ["post", `library/episodes/${episode.id}/assets`, {}],
      ["post", "library/assets", { titleId: id }],
      ["patch", `library/assets/${spare.id}`, { captions: { en: "en.vtt" } }],
      ["post", `library/${id}/trailers`, {}],
    ];
    for (const [method, path, body] of attempts) {
      await rejects(await content[method](path, body), 403, { code: "FORBIDDEN" });
    }
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).png().toBuffer();
    const form = new FormData();
    form.set("altText", "Red square");
    form.set("file", new File([png], "red.png", { type: "image/png" }));
    const artwork = await fetch(`${base}/api/v1/admin/library/${id}/artwork`, {
      method: "POST", headers: { cookie: contentStaff.cookie }, body: form,
    });
    await rejects(artwork, 403, { code: "FORBIDDEN" });
    assert.deepEqual(await content.read(id), live);

    for (const [method, path, body] of attempts) {
      const response = await admin[method](path, body);
      assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
    }
    const edited = await admin.read(id);
    assert.deepEqual([edited.state, edited.revision], ["PUBLISHED", live.revision + attempts.length]);
    assert.equal(await onSale(id), true);
  });

  await t.test("a live title that loses a requirement goes back to draft", async (t) => {
    for (const change of [{ rating: "A" }, { descriptors: [] }, { indiaAvailable: false }, { rights: [] }]) {
      const id = await draft(t, admin);
      assert.equal((await admin.act(id, "publish")).status, 200);
      const response = await admin.patch(`library/${id}`, change);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).state, "DRAFT");
      assert.equal(await onSale(id), false);
    }
  });

  await t.test("a scheduled title goes on sale when the worker finds it due", async (t) => {
    const id = await draft(t, content);
    const publishAt = later();
    await rejects(await content.act(id, "schedule", { publishAt }), 403, { code: "FORBIDDEN" });
    for (const body of [{}, { publishAt: later(-hour) }, { publishAt: "2030-01-01T10:00" }]) {
      await rejects(await publisher.act(id, "schedule", body), 400, { code: "INVALID_REQUEST" });
    }
    assert.equal((await publisher.act(id, "schedule", { publishAt })).status, 200);
    const scheduled = await publisher.read(id);
    assert.deepEqual([scheduled.state, scheduled.publishAt], ["SCHEDULED", publishAt]);

    await drain();
    assert.equal((await publisher.read(id)).state, "SCHEDULED");
    assert.equal(await onSale(id), false);

    await makeDue(id);
    await drain();
    const live = await publisher.read(id);
    assert.deepEqual([live.state, live.publishAt, live.revision], ["PUBLISHED", null, scheduled.revision + 1]);
    assert.equal(await onSale(id), true);
  });

  await t.test("changing a scheduled title needs publishing permission", async (t) => {
    const id = await draft(t, content);
    assert.equal((await publisher.act(id, "schedule", { publishAt: later() })).status, 200);
    await rejects(await content.patch(`library/${id}`, { synopsis: "Changed" }), 403, { code: "FORBIDDEN" });
    assert.equal((await publisher.read(id)).state, "SCHEDULED");
  });

  await t.test("a trailer can still be approved while its title is scheduled", async (t) => {
    const id = await draft(t, admin);
    const trailer = await (await admin.post(`library/${id}/trailers`, {})).json();
    await fixtureDb.playableAsset.update({
      where: { id: trailer.asset.id },
      data: { state: "READY", providerLibraryId: "development", providerVideoId: trailer.asset.id },
    });
    assert.equal((await admin.act(id, "schedule", { publishAt: later() })).status, 200);
    const response = await admin.patch(`library/trailers/${trailer.id}`, { approvedForPreview: true });
    assert.equal(response.status, 200);
    assert.equal((await admin.read(id)).state, "SCHEDULED");
  });

  await t.test("rights that start at the release still count if the worker clock lags", async (t) => {
    const publishAt = later(5000);
    const starting = { territory: "IN", startsAt: publishAt, endsAt: null };
    const id = await draft(t, admin, { ...complete, rights: [starting] });
    assert.equal((await admin.act(id, "schedule", { publishAt })).status, 200);
    const { revision } = await admin.read(id);
    // The database already considers the job due, a few seconds before this process does.
    await fixtureDb.job.update({
      where: { topic_key: { topic: "title.publish", key: `${id}:${revision}` } },
      data: { availableAt: new Date(0) },
    });
    await drain();
    assert.equal((await admin.read(id)).state, "PUBLISHED");
  });

  await t.test("rights may start at the release time but must cover it", async (t) => {
    const embargoed = await draft(t, admin, { ...complete, rights: [window(hour)] });
    assert.equal((await admin.act(embargoed, "schedule", { publishAt: later(2 * hour) })).status, 200);
    const ending = await draft(t, admin, { ...complete, rights: [window(-hour, hour)] });
    await rejects(await admin.act(ending, "schedule", { publishAt: later(2 * hour) }), 422, {
      code: "NOT_READY",
      missing: ["RIGHTS"],
    });
  });

  await t.test("editing, returning or rescheduling supersedes the earlier schedule", async (t) => {
    for (const cancel of [
      (id) => admin.patch(`library/${id}`, { synopsis: "Changed" }),
      (id) => publisher.act(id, "return"),
    ]) {
      const id = await draft(t, content);
      assert.equal((await publisher.act(id, "schedule", { publishAt: later() })).status, 200);
      const { revision } = await publisher.read(id);
      assert.ok((await cancel(id)).ok);
      const cancelled = await publisher.read(id);
      assert.deepEqual([cancelled.state, cancelled.publishAt], ["DRAFT", null]);
      await fixtureDb.job.update({
        where: { topic_key: { topic: "title.publish", key: `${id}:${revision}` } },
        data: { availableAt: new Date(0) },
      });
      await drain();
      assert.equal((await publisher.read(id)).state, "DRAFT");
    }

    const id = await draft(t, admin);
    assert.equal((await admin.act(id, "schedule", { publishAt: later() })).status, 200);
    const first = await admin.read(id);
    assert.equal((await admin.act(id, "schedule", { publishAt: later(2 * hour) })).status, 200);
    await fixtureDb.job.update({
      where: { topic_key: { topic: "title.publish", key: `${id}:${first.revision}` } },
      data: { availableAt: new Date(0) },
    });
    await drain();
    assert.equal((await admin.read(id)).state, "SCHEDULED");
  });

  await t.test("the worker rechecks readiness and the scheduler's permission", async (t) => {
    const expired = await draft(t, admin);
    assert.equal((await admin.act(expired, "schedule", { publishAt: later() })).status, 200);
    await fixtureDb.titleRight.deleteMany({ where: { titleId: expired } });

    const revoked = await draft(t, admin);
    const leaver = await staffSession("publisher");
    const response = await client(base, leaver.cookie).act(revoked, "schedule", { publishAt: later() });
    assert.equal(response.status, 200);
    await fixtureDb.staffIdentity.update({ where: { id: leaver.staffId }, data: { disabledAt: new Date() } });

    for (const id of [expired, revoked]) await makeDue(id);
    await drain();
    for (const id of [expired, revoked]) {
      assert.equal((await admin.read(id)).state, "DRAFT");
      assert.equal(await onSale(id), false);
      const audit = await fixtureDb.staffAuditRecord.findFirstOrThrow({
        where: { resourceId: id, action: "admin.library.publish" },
      });
      assert.equal(audit.outcome, "DENIED");
    }
  });

  await t.test("publishers withdraw a live title and can publish it again", async (t) => {
    const id = await draft(t, content);
    await rejects(await publisher.act(id, "withdraw"), 400, { code: "INVALID_REQUEST" });
    assert.equal((await publisher.act(id, "publish")).status, 200);
    await rejects(await content.act(id, "withdraw"), 403, { code: "FORBIDDEN" });
    assert.equal((await publisher.act(id, "withdraw", { note: "Licence revoked" })).status, 200);
    assert.equal((await publisher.read(id)).state, "WITHDRAWN");
    assert.equal(await onSale(id), false);
    assert.equal((await publisher.act(id, "publish")).status, 200);
    assert.equal(await onSale(id), true);
  });

  await t.test("reconciliation withdraws expired titles and releases stuck schedules", async (t) => {
    const expired = await draft(t, admin);
    const renewing = await draft(t, admin, { ...complete, rights: [window(-hour), window(hour)] });
    for (const id of [expired, renewing]) assert.equal((await admin.act(id, "publish")).status, 200);
    await fixtureDb.titleRight.updateMany({ where: { titleId: expired }, data: { endsAt: new Date(Date.now() - 1) } });
    await fixtureDb.titleRight.updateMany({
      where: { titleId: renewing, startsAt: { lt: new Date() } },
      data: { endsAt: new Date(Date.now() - 1) },
    });

    const stuck = await draft(t, admin);
    const waiting = await draft(t, admin);
    for (const id of [stuck, waiting]) {
      assert.equal((await admin.act(id, "schedule", { publishAt: later() })).status, 200);
      await makeDue(id);
    }
    await fixtureDb.job.updateMany({ where: { key: { startsWith: stuck } }, data: { attempts: 5 } });

    await runTitleReconciliation();
    await runTitleReconciliation();
    const states = [];
    for (const id of [expired, renewing, stuck, waiting]) states.push((await admin.read(id)).state);
    assert.deepEqual(states, ["WITHDRAWN", "PUBLISHED", "DRAFT", "SCHEDULED"]);
    const { history } = await admin.read(expired);
    assert.deepEqual([history[0].action, history[0].editor], ["expire", "System"]);
    assert.equal(history.filter(({ action }) => action === "expire").length, 1);
  });
});
