import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

test("protected playback checks eligibility and serializes competing devices", async (t) => {
  const base = await webServer(t);
  const past = new Date(Date.now() - 60000);
  const future = new Date(Date.now() + 60000);
  const devices = [0, 1].map(() => randomBytes(32).toString("base64url"));
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: { create: devices.map(token => ({
        tokenDigest: createHash("sha256").update(token).digest("hex"),
        deviceLabel: "Chrome", expiresAt: future,
      })) },
    },
  });
  const accountId = account.id;
  const title = await db.title.create({
    data: {
      name: "Playback test", format: "MOVIE", rating: "U", state: "PUBLISHED", indiaAvailable: true,
      assets: { create: { durationSeconds: 60, state: "READY" } },
      rights: { create: { territory: "IN", startsAt: past, endsAt: future } },
    },
    include: { assets: true, rights: true },
  });
  const start = { assetId: title.assets[0].id };
  async function post(device, action = "sessions", body = start) {
    const result = await fetch(`${base}/api/v1/playback/${action}`, {
      method: "POST", body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", ...(device ? { cookie: `__Host-matka=${device}` } : {}) },
    });
    assert.equal(result.headers.get("cache-control"), "no-store");
    return { status: result.status, ...await result.json() };
  }
  const [a, b] = devices;
  assert.equal((await post(a)).status, 403);
  const grant = await db.accessGrant.create({
    data: { accountId, reason: "MANUAL", startsAt: past, endsAt: future },
  });
  assert.equal((await post(a)).status, 403);
  await db.ageDeclaration.create({ data: { accountId, copyVersion: "age-v1" } });
  assert.equal((await post(null)).status, 403);
  const setAsset = state => db.playableAsset.update({ where: { id: start.assetId }, data: { state } });
  await setAsset("PROCESSING");
  assert.equal((await post(a)).status, 403);
  await setAsset("READY");
  const changeTitle = data => db.title.update({ where: { id: title.id }, data });
  await changeTitle({ rating: "A" });
  assert.equal((await post(a)).status, 403);
  await changeTitle({ rating: "U", state: "DRAFT" });
  assert.equal((await post(a)).status, 403);
  await changeTitle({ state: "PUBLISHED" });
  const rights = data => db.titleRight.update({ where: { id: title.rights[0].id }, data });
  await rights({ endsAt: new Date() });
  assert.equal((await post(a)).status, 403);
  await rights({ startsAt: future, endsAt: null });
  assert.equal((await post(a)).status, 403);
  await rights({ startsAt: past, endsAt: future });
  const access = endsAt => db.accessGrant.update({ where: { id: grant.id }, data: { endsAt } });
  await access(new Date());
  assert.equal((await post(a)).status, 403);
  await access(future);
  const results = await Promise.all(devices.map(d => post(d)));
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
  const i = results.findIndex(r => r.status === 201);
  const owner = devices[i], other = devices[1-i];
  const { generation, token, expiresAt } = results[i];
  assert.deepEqual([results[i].durationSeconds, results[i].delivery], [60, "STREAM"]);
  assert.ok(token && new Date(expiresAt) <= future);
  assert.equal(results[1-i].generation, generation);
  assert.equal(results[1-i].token, undefined);
  const lease = { generation, token };
  assert.equal((await post(other, "heartbeat", lease)).status, 409);
  assert.equal((await post(other, "media", { ...lease, quality: 360 })).status, 409);
  assert.equal((await post(owner, "media", { ...lease, quality: 360 })).status, 403);
  const progress = (device, seconds, credentials = lease) => post(device, "progress", { ...credentials, seconds });
  assert.equal((await progress(other, 10)).status, 409);
  assert.equal((await progress(owner, -1)).status, 400);
  assert.equal((await progress(owner, 61)).status, 400);
  assert.equal((await progress(owner, 12)).status, 200);
  assert.equal((await progress(owner, 15)).status, 200);

  await t.test("signed streaming follows every playback rule", async (t) => {
    const configured = ["MATKA_BUNNY_LIBRARY_ID", "MATKA_BUNNY_CDN_HOST", "MATKA_BUNNY_CDN_KEY"];
    t.after(() => {
      for (const name of configured) delete process.env[name];
      process.env.MATKA_ENV = "development";
    });
    const video = randomUUID();
    const stream = (device = owner, body = lease) => post(device, "stream", body);
    const setVideo = data => db.playableAsset.update({ where: { id: start.assetId }, data });
    await setVideo({ providerLibraryId: "4242", providerVideoId: video });
    assert.equal((await stream()).status, 403, "nothing is signed until delivery is configured");
    const key = randomUUID();
    [process.env.MATKA_BUNNY_LIBRARY_ID, process.env.MATKA_BUNNY_CDN_HOST, process.env.MATKA_BUNNY_CDN_KEY] =
      ["4242", "vz-test.b-cdn.net", key];

    const granted = await stream();
    assert.equal(granted.status, 200);
    assert.deepEqual(Object.keys(granted).sort(), ["expiresAt", "status", "url"]);
    assert.ok(granted.url.startsWith("https://vz-test.b-cdn.net/bcdn_token=HS256-"));
    assert.ok(granted.url.endsWith(`/${video}/playlist.m3u8`));
    assert.ok(!granted.url.includes(key));
    const held = await db.playbackLease.findUniqueOrThrow({ where: { accountId } });
    assert.ok(new Date(granted.expiresAt) <= held.expiresAt, "a link never outlives its lease");
    assert.equal(Number(granted.url.match(/expires=(\d+)/)[1]), Math.floor(Date.parse(granted.expiresAt) / 1000));

    assert.equal((await stream(null)).status, 403);
    assert.equal((await stream(other)).status, 409);
    assert.equal((await stream(owner, { ...lease, token: "x".repeat(43) })).status, 409);
    assert.equal((await stream(owner, start)).status, 400, "an asset alone is not enough");
    const refusedWhile = async (reason, change, restore) => {
      await change();
      const { status, url } = await stream();
      assert.deepEqual([status, url], [403, undefined], reason);
      await restore();
    };
    for (const rating of ["A", "U/A 13+", null])
      await refusedWhile(`rated ${rating}`, () => changeTitle({ rating }), () => changeTitle({ rating: "U" }));
    await refusedWhile("withdrawn", () => changeTitle({ state: "WITHDRAWN" }), () => changeTitle({ state: "PUBLISHED" }));
    await refusedWhile("outside India", () => changeTitle({ indiaAvailable: false }), () => changeTitle({ indiaAvailable: true }));
    await refusedWhile("rights ended", () => rights({ endsAt: new Date() }), () => rights({ endsAt: future }));
    await refusedWhile("access ended", () => access(new Date()), () => access(future));
    await refusedWhile("video not ready", () => setAsset("FAILED"), () => setAsset("READY"));
    await refusedWhile("another library", () => setVideo({ providerLibraryId: "matka-demo" }), () => setVideo({ providerLibraryId: "4242" }));
    await refusedWhile("not declared", () => db.ageDeclaration.updateMany({ where: { accountId }, data: { declared: false } }),
      () => db.ageDeclaration.updateMany({ where: { accountId }, data: { declared: true } }));
    await refusedWhile("outside development", async () => { process.env.MATKA_ENV = "production"; },
      async () => { process.env.MATKA_ENV = "development"; });
    assert.equal((await stream()).status, 200);
  });

  const renewed = await post(owner, "heartbeat", lease);
  assert.equal(renewed.status, 200);
  assert.notEqual(renewed.token, token);
  assert.equal(renewed.generation, generation);
  assert.equal((await post(other)).status, 409);
  assert.equal((await post(owner, "stop", lease)).status, 409);
  const transfer = { ...start, generation, confirmed: true };
  assert.equal((await post(other, "transfer", { ...transfer, confirmed: false })).status, 400);
  const confirmations = await Promise.all([
    post(other, "transfer", transfer),
    post(other, "transfer", transfer),
  ]);
  assert.deepEqual(confirmations.map(r => r.status).sort(), [201, 409]);
  const moved = confirmations.find(r => r.status === 201);
  const stale = confirmations.find(r => r.status === 409);
  assert.deepEqual(stale, { status: 409, generation: moved.generation, deviceLabel: "Chrome" });
  assert.notEqual(moved.generation, generation);
  assert.equal((await post(owner, "heartbeat", { generation, token: renewed.token })).status, 409);
  assert.equal(moved.resumeSeconds, 15);
  assert.equal((await progress(owner, 30, { generation, token: renewed.token })).status, 409);
  assert.equal((await post(owner, "transfer", transfer)).status, 409);
  assert.equal((await post(owner, "stop", { generation, token: renewed.token })).status, 409);
  const current = { generation: moved.generation, token: moved.token };
  await access(new Date());
  assert.equal((await progress(other, 22, current)).status, 403);
  assert.equal((await post(other, "heartbeat", current)).status, 403);
  await access(future);
  await db.playbackLease.update({ where: { accountId }, data: { expiresAt: past } });
  assert.deepEqual(await post(other, "heartbeat", current), {
    status: 409, error: { code: "LEASE_EXPIRED" },
  });
  assert.equal((await progress(other, 20, current)).status, 409);
  const next = await post(b);
  assert.equal(next.resumeSeconds, 15);
  assert.equal(next.status, 201);
  assert.equal((await post(b, "stop", { generation: next.generation, token: next.token })).status, 200);
  const initial = await post(a);
  assert.equal(initial.status, 201);
  const race = await Promise.all(devices.map(device =>
    post(device, "transfer", { ...transfer, generation: initial.generation })));
  assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
  const winner = race.findIndex(r => r.status === 201);
  const winningLease = { generation: race[winner].generation, token: race[winner].token };
  assert.equal(race[1 - winner].generation, winningLease.generation);
  assert.equal((await post(devices[winner], "heartbeat", winningLease)).status, 200);
  await db.deviceSession.updateMany({ where: { accountId }, data: { revokedAt: new Date() } });
  assert.equal((await post(a)).status, 403);
});
