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
    await rejects(await admin.post(`library/${id}/withdraw`, { revision }), 400, { code: "INVALID_REQUEST" });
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
});
