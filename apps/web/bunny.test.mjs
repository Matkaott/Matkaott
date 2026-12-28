import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";

import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { fakeBunny } from "./fake-bunny.mjs";
import { webServer } from "./test-server.mjs";

const secret = randomUUID();
assert.equal(process.env.MATKA_ENV, "development");
process.env.MATKA_TEST_BUNNY_SECRET = secret;

const sign = (body, key = secret) => ({
  "Content-Type": "application/json",
  "X-BunnyStream-Signature-Version": "v1",
  "X-BunnyStream-Signature-Algorithm": "hmac-sha256",
  "X-BunnyStream-Signature": createHmac("sha256", key).update(body).digest("hex"),
});
const newAsset = async (library, video, data = {}) => {
  const title = await fixtureDb.title.create({ data: { name: "Bunny callback test", format: "MOVIE" } });
  return fixtureDb.playableAsset.create({
    data: { titleId: title.id, providerLibraryId: library, providerVideoId: video, ...data },
  });
};
const read = (id) => fixtureDb.playableAsset.findUniqueOrThrow({ where: { id }, include: { title: true } });

test("verified Bunny callbacks reconcile encoding without publishing", async (t) => {
  const base = await webServer(t);
  const post = (body, headers = sign(body)) =>
    fetch(`${base}/api/v1/bunny/callbacks`, { method: "POST", headers, body });
  // The body Bunny documents, with its numeric library and extra fields.
  const library = Math.floor(Math.random() * 1e9) + 1;
  const event = (VideoGuid, Status, second, extra = {}) => JSON.stringify({
    IsLiveStreamWebhook: false, VideoLibraryId: library, VideoGuid, Status, EventId: randomUUID(),
    Timestamp: `2026-10-01T12:30:${String(second).padStart(2, "0")}.1234567Z`, ...extra,
  });
  const send = async (...args) => {
    const result = await post(event(...args));
    assert.equal(result.status, 200);
    return result.json();
  };

  await t.test("only an exact signed body is read", async () => {
    const video = randomUUID();
    const asset = await newAsset(String(library), video);
    const body = event(video, 3, 1);
    for (const headers of [
      {}, sign(body, "another key"), sign(`${body} `),
      { ...sign(body), "X-BunnyStream-Signature": "bad-signature" },
      { ...sign(body), "X-BunnyStream-Signature-Version": "v2" },
      { ...sign(body), "X-BunnyStream-Signature-Algorithm": "none" },
    ]) assert.equal((await post(body, headers)).status, 403);
    assert.equal((await post("not json")).status, 400);
    assert.equal((await post(event(video, 3, 1, { Timestamp: "yesterday" }))).status, 400);
    assert.equal((await read(asset.id)).state, "PENDING");
  });

  await t.test("a finished video is ready once and its title stays a draft", async () => {
    const video = randomUUID();
    const asset = await newAsset(String(library), video);
    assert.equal((await send(video, 6, 1)).state, "UPLOADING");
    const finished = event(video, 3, 9);
    assert.deepEqual(await (await post(finished)).json(), {
      eventId: JSON.parse(finished).EventId, assetId: asset.id, state: "READY", duplicate: false, outOfOrder: false,
    });
    assert.equal((await (await post(finished)).json()).duplicate, true);
    const reused = JSON.stringify({ ...JSON.parse(finished), Status: 5 });
    assert.equal((await post(reused)).status, 400, "an event ID cannot change its meaning");

    const late = await send(video, 2, 5);
    assert.deepEqual([late.state, late.outOfOrder], ["READY", true]);
    assert.equal((await send(video, 5, 20)).state, "READY", "a later failure does not take it down");
    assert.equal((await send(video, 33, 21, { Reason: "Title" })).outOfOrder, false, "unrelated news is accepted");
    const saved = await read(asset.id);
    assert.deepEqual([saved.state, saved.title.state, saved.title.revision], ["READY", "DRAFT", 1]);
    const stored = await fixtureDb.providerEvent.findFirstOrThrow({ where: { eventId: JSON.parse(finished).EventId } });
    assert.deepEqual(Object.keys(stored.payload).sort(), ["EventId", "Status", "Timestamp", "VideoGuid", "VideoLibraryId"]);

    assert.equal((await send(video, 32, 30)).state, "FAILED", "a deleted video cannot be offered");
  });

  await t.test("a failure can be followed by a newer success, but not undone by an older event", async () => {
    const video = randomUUID();
    const asset = await newAsset(String(library), video);
    assert.equal((await send(video, 8, 10)).state, "FAILED");
    const late = await send(video, 1, 5);
    assert.deepEqual([late.state, late.outOfOrder], ["FAILED", true]);
    assert.equal((await send(video, 7, 15)).state, "PROCESSING");
    assert.equal((await send(video, 3, 16)).state, "READY");
    await fixtureDb.playableAsset.update({ where: { id: asset.id }, data: { state: "WITHDRAWN" } });
    assert.equal((await send(video, 3, 17)).state, "WITHDRAWN");
  });

  await t.test("a video nothing uses leaves no trace", async () => {
    const body = event(randomUUID(), 3, 1);
    assert.equal((await post(body)).status, 400);
    assert.equal(await fixtureDb.providerEvent.count({ where: { eventId: JSON.parse(body).EventId } }), 0);
  });

  await t.test("outside development only the library's own key is accepted", async (t) => {
    t.after(() => {
      process.env.MATKA_ENV = "development";
      delete process.env.MATKA_BUNNY_READ_ONLY_KEY;
    });
    const video = randomUUID();
    await newAsset(String(library), video);
    const body = event(video, 3, 1);
    process.env.MATKA_ENV = "production";
    assert.equal((await post(body)).status, 403);
    process.env.MATKA_BUNNY_READ_ONLY_KEY = "library-read-only-key";
    assert.equal((await post(body)).status, 403);
    assert.equal((await post(body, sign(body, "library-read-only-key"))).status, 200);
  });
});

test("the worker catches up with Bunny when callbacks are lost", async (t) => {
  const { runVideoReconciliation } = await import("../worker/dist/video.js");
  const { db } = await import("@matka/database");
  t.after(() => Promise.all([db.$disconnect(), fixtureDb.$disconnect()]));
  await runVideoReconciliation(); // Does nothing until a library is configured.
  const bunny = await fakeBunny(t);
  const add = async (status, length = 0, data = {}) => {
    const guid = randomUUID();
    if (status !== null) bunny.videos.set(guid, { guid, status, length, originalHash: null });
    return newAsset(bunny.library, guid, data);
  };
  const waiting = await add(0);
  const encoding = await add(3);
  const finished = await add(4, 95, { state: "PROCESSING" });
  const failed = await add(5, 0, { state: "PROCESSING" });
  const missing = await add(null, 0, { state: "UPLOADING" });
  const untimed = await add(4, 40, { state: "READY" });
  const withdrawn = await add(4, 40, { state: "WITHDRAWN" });
  const summary = async (asset) => {
    const { state, durationSeconds, title } = await read(asset.id);
    assert.equal(title.state, "DRAFT");
    return [state, durationSeconds];
  };

  await runVideoReconciliation();
  assert.deepEqual(await summary(waiting), ["PENDING", null]);
  assert.deepEqual(await summary(encoding), ["PROCESSING", null]);
  assert.deepEqual(await summary(finished), ["READY", 95]);
  assert.deepEqual(await summary(failed), ["FAILED", null]);
  assert.deepEqual(await summary(missing), ["FAILED", null]);
  assert.deepEqual(await summary(untimed), ["READY", 40]);
  assert.deepEqual(await summary(withdrawn), ["WITHDRAWN", null]);

  // A slow provider must not hold up the worker's other duties once per video.
  const slow = await Promise.all([add(3), add(3), add(3), add(3)]);
  bunny.delay = 300;
  const began = Date.now();
  await runVideoReconciliation();
  bunny.delay = 0;
  assert.ok(Date.now() - began < 1000, "videos are asked about together");
  for (const asset of slow) assert.deepEqual(await summary(asset), ["PROCESSING", null]);

  // A video is asked about at most every five minutes.
  bunny.videos.get(encoding.providerVideoId).status = 4;
  bunny.videos.get(encoding.providerVideoId).length = 12;
  await runVideoReconciliation();
  assert.deepEqual(await summary(encoding), ["PROCESSING", null]);
  const { providerCheckedAt } = await read(encoding.id);
  await fixtureDb.playableAsset.update({
    where: { id: encoding.id }, data: { providerCheckedAt: new Date(providerCheckedAt.getTime() - 301000) },
  });
  await runVideoReconciliation();
  assert.deepEqual(await summary(encoding), ["READY", 12]);
});

test("a video replaced after it was ready goes back for review", async (t) => {
  const { runVideoReconciliation } = await import("../worker/dist/video.js");
  const { db, reportVideo } = await import("@matka/database");
  t.after(() => Promise.all([db.$disconnect(), fixtureDb.$disconnect()]));
  const bunny = await fakeBunny(t);
  const add = async (state, { trailer = false, publishAt = null } = {}) => {
    const guid = randomUUID();
    bunny.videos.set(guid, { guid, status: 4, length: 30, originalHash: "A1" });
    const title = await fixtureDb.title.create({
      data: { name: `Replaced ${randomUUID()}`, format: "MOVIE", state, publishAt },
    });
    const asset = await fixtureDb.playableAsset.create({
      data: { titleId: title.id, providerLibraryId: bunny.library, providerVideoId: guid, state: "READY" },
    });
    if (trailer) await fixtureDb.trailer.create({ data: { titleId: title.id, assetId: asset.id, approvedForPreview: true } });
    return { guid, assetId: asset.id, titleId: title.id };
  };
  const recheck = async () => {
    await fixtureDb.playableAsset.updateMany({ where: { providerLibraryId: bunny.library }, data: { providerCheckedAt: null } });
    await runVideoReconciliation();
  };
  const title = ({ titleId }) => fixtureDb.title.findUniqueOrThrow({
    where: { id: titleId }, include: { revisions: true, trailers: true, assets: true },
  });

  const live = await add("PUBLISHED");
  const approved = await add("READY");
  const scheduled = await add("SCHEDULED", { publishAt: new Date(Date.now() + 3600000) });
  const reviewed = await add("REVIEW");
  const draft = await add("DRAFT");
  const withTrailer = await add("PUBLISHED", { trailer: true });
  const all = [live, approved, scheduled, reviewed, draft, withTrailer];
  await recheck();
  await recheck();
  for (const item of all) assert.equal((await title(item)).revision, 1, "the same file changes nothing");

  // Bunny keeps the video ID, so only the file's hash shows the change.
  for (const { guid } of all) Object.assign(bunny.videos.get(guid), { originalHash: "B2", length: 45 });
  await recheck();
  const states = [["REVIEW", 2], ["REVIEW", 2], ["REVIEW", 2], ["REVIEW", 2], ["DRAFT", 2], ["PUBLISHED", 1]];
  for (const [index, item] of all.entries()) {
    const { state, revision, publishAt, assets } = await title(item);
    assert.deepEqual([state, revision], states[index]);
    assert.equal(publishAt, null);
    assert.deepEqual([assets[0].state, assets[0].durationSeconds], ["READY", 45]);
  }
  assert.deepEqual((await title(live)).revisions.map(({ action, staffId }) => [action, staffId]), [["video_replaced", null]]);
  assert.equal((await title(withTrailer)).trailers[0].approvedForPreview, false, "a trailer loses its own approval instead");
  const audit = await fixtureDb.staffAuditRecord.findMany({ where: { resourceId: { in: all.map(({ titleId }) => titleId) } } });
  assert.equal(audit.length, all.length);

  // Once staff approve the new file, it is the one later checks compare with.
  await fixtureDb.title.update({ where: { id: live.titleId }, data: { state: "PUBLISHED" } });
  await recheck();
  assert.equal((await title(live)).state, "PUBLISHED");

  // News about a finished video has it checked at once. A new video starts afresh.
  const where = { id: live.assetId };
  await fixtureDb.playableAsset.update({ where, data: { providerCheckedAt: new Date() } });
  const report = (...args) => db.$transaction((tx) => reportVideo(tx, { libraryId: bunny.library, videoId: live.guid }, ...args));
  await report("PROCESSING", { at: new Date() });
  assert.deepEqual([(await read(live.assetId)).state, (await read(live.assetId)).providerCheckedAt], ["READY", null]);
  await report("DELETED", { at: new Date() });
  await report("READY", { at: new Date() });
  bunny.videos.get(live.guid).originalHash = "C3";
  await recheck();
  assert.equal((await title(live)).state, "PUBLISHED");
});
