import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);

test("viewers continue watching across devices and can hide a title", async (t) => {
  const base = await webServer(t);
  const viewer = async ({ paid = true } = {}) => {
    const tokens = [randomBytes(32).toString("base64url"), randomBytes(32).toString("base64url")];
    const account = await db.account.create({
      data: {
        phone: `+91${randomInt(9000000000, 9999999999)}`,
        sessions: {
          create: tokens.map((token, i) => ({
            tokenDigest: createHash("sha256").update(token).digest("hex"),
            deviceLabel: `Device ${i + 1}`,
            expiresAt: at(hour),
          })),
        },
        grants: paid ? { create: { reason: "MANUAL", startsAt: at(-hour), endsAt: at(hour) } } : undefined,
      },
    });
    const [phone, laptop] = tokens.map((token) => `__Host-matka=${token}`);
    return { id: account.id, phone, laptop };
  };
  const send = (cookie, method = "GET", body) =>
    fetch(`${base}/api/v1/continue-watching`, {
      method,
      headers: { cookie, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
  const list = async (cookie) => {
    const response = await send(cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return (await response.json()).items;
  };
  const add = async (data = {}) => {
    const title = await db.title.create({
      data: {
        name: `zq${randomUUID().slice(0, 8)}`, format: "MOVIE", state: "PUBLISHED", rating: "U",
        indiaAvailable: true, rights: { create: { territory: "IN", startsAt: at(-hour) } }, ...data,
      },
    });
    t.after(() => db.title.delete({ where: { id: title.id } }));
    return title;
  };
  const film = async (data) => {
    const title = await add(data);
    const asset = await db.playableAsset.create({ data: { titleId: title.id, state: "READY", durationSeconds: 600 } });
    return { id: title.id, assetId: asset.id };
  };
  const series = async () => {
    const title = await add({ format: "SERIES" });
    const assets = [];
    for (const [season, numbers] of [[1, [1, 2]], [2, [1]]]) {
      const { id: seasonId } = await db.season.create({ data: { titleId: title.id, number: season } });
      for (const number of numbers) {
        const episode = await db.episode.create({ data: { seasonId, number, name: `S${season}E${number}` } });
        const asset = await db.playableAsset.create({
          data: { episodeId: episode.id, state: "READY", durationSeconds: 100 },
        });
        assets.push(asset.id);
      }
    }
    return { id: title.id, assets };
  };
  const watched = (profileId, assetId, seconds, ago = 0) =>
    db.viewingProgress.upsert({
      where: { profileId_assetId: { profileId, assetId } },
      create: { profileId, assetId, seconds, updatedAt: at(-ago) },
      update: { seconds, updatedAt: at(-ago) },
    });

  await t.test("lists part-watched titles for both devices, latest first", async () => {
    const account = await viewer();
    const older = await film();
    const newer = await film();
    const unstarted = await film();
    const finished = await film();
    await watched(account.id, older.assetId, 150, 2000);
    await watched(account.id, newer.assetId, 300, 1000);
    await watched(account.id, unstarted.assetId, 0);
    await watched(account.id, finished.assetId, 590);
    const expected = [
      { titleId: newer.id, episode: null, percent: 50 },
      { titleId: older.id, episode: null, percent: 25 },
    ];
    assert.deepEqual(await list(account.phone), expected);
    assert.deepEqual(await list(account.laptop), expected);
    assert.deepEqual(await list((await viewer()).phone), []);
  });

  await t.test("shows a series once, at the episode to watch next", async () => {
    const account = await viewer();
    const show = await series();
    const [first, second, third] = show.assets;
    await watched(account.id, first, 40, 3000);
    const entry = (season, number, percent) => [
      { titleId: show.id, episode: { season, number, name: `S${season}E${number}` }, percent },
    ];
    assert.deepEqual(await list(account.phone), entry(1, 1, 40));
    // A finished episode hands over to the next one, across seasons too.
    await watched(account.id, second, 100, 2000);
    assert.deepEqual(await list(account.phone), entry(2, 1, 0));
    await watched(account.id, third, 100, 1000);
    assert.deepEqual(await list(account.phone), []);
  });

  await t.test("skips episodes already finished and keeps a restarted one", async () => {
    const account = await viewer();
    const show = await series();
    const [first, second, third] = show.assets;
    const next = async () => (await list(account.phone)).map(({ episode, percent }) => [episode.season, episode.number, percent]);
    await watched(account.id, second, 100, 3000);
    await watched(account.id, first, 100, 2000);
    assert.deepEqual(await next(), [[2, 1, 0]]);
    await watched(account.id, third, 100, 1500);
    await watched(account.id, first, 100, 1000);
    assert.deepEqual(await next(), []);
    // Starting an episode again puts it back at the front, not an older one.
    await watched(account.id, second, 30, 800);
    await watched(account.id, first, 0, 500);
    assert.deepEqual(await next(), [[1, 1, 0]]);
  });

  await t.test("stays hidden while a player only repeats the same position", async () => {
    const account = await viewer();
    await db.ageDeclaration.create({ data: { accountId: account.id, copyVersion: "age-v1", declared: true } });
    const { id, assetId } = await film();
    const play = async (action, body) => {
      const response = await fetch(`${base}/api/v1/playback/${action}`, {
        method: "POST",
        headers: { cookie: account.phone, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.ok(response.ok, action);
      return response.json();
    };
    const { generation, token } = await play("sessions", { assetId });
    const save = (seconds) => play("progress", { generation, token, seconds });
    // Opening a title without watching any of it records nothing.
    await save(0);
    assert.equal(await db.viewingProgress.count({ where: { profileId: account.id } }), 0);
    await save(120);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await send(account.laptop, "DELETE", { titleId: id })).status, 204);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await save(120);
    assert.deepEqual(await list(account.laptop), []);
    await save(130);
    assert.deepEqual((await list(account.laptop)).map((item) => item.titleId), [id]);
  });

  await t.test("leaves out titles the viewer may no longer watch", async () => {
    const account = await viewer();
    const withdrawn = await film({ state: "WITHDRAWN" });
    const expired = await film({ rights: { create: { territory: "IN", startsAt: at(-2 * hour), endsAt: at(-hour) } } });
    for (const { assetId } of [withdrawn, expired]) await watched(account.id, assetId, 100);
    assert.deepEqual(await list(account.phone), []);
  });

  await t.test("hides a title on every device until it is watched again", async () => {
    const account = await viewer();
    const other = await viewer();
    const hidden = await film();
    const kept = await film();
    await watched(account.id, hidden.assetId, 120, 1000);
    await watched(account.id, kept.assetId, 120, 2000);
    await watched(other.id, hidden.assetId, 120, 1000);
    const titles = async (cookie) => (await list(cookie)).map((item) => item.titleId);
    const hide = () => send(account.phone, "DELETE", { titleId: hidden.id });
    assert.equal((await hide()).status, 204);
    assert.equal((await hide()).status, 204);
    assert.deepEqual(await titles(account.laptop), [kept.id]);
    assert.deepEqual(await titles(other.phone), [hidden.id]);
    // Hiding keeps the saved position.
    const where = { profileId_assetId: { profileId: account.id, assetId: hidden.assetId } };
    assert.equal((await db.viewingProgress.findUnique({ where })).seconds, 120);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await watched(account.id, hidden.assetId, 180);
    assert.deepEqual(await titles(account.phone), [hidden.id, kept.id]);
    assert.equal((await hide()).status, 204);
    assert.deepEqual(await titles(account.phone), [kept.id]);
  });

  await t.test("ignores hiding a title the viewer never watched", async () => {
    const account = await viewer();
    for (const titleId of [(await film()).id, randomUUID()])
      assert.equal((await send(account.phone, "DELETE", { titleId })).status, 204);
    assert.equal(await db.continueWatchingDismissal.count({ where: { profileId: account.id } }), 0);
  });

  await t.test("refuses signed-out and unpaid viewers, and unknown input", async () => {
    const code = async (response, status, expected) => {
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { error: { code: expected } });
    };
    await code(await send(""), 403, "FORBIDDEN");
    await code(await send((await viewer({ paid: false })).phone), 403, "FORBIDDEN");
    const account = await viewer();
    await code(await send(account.phone, "DELETE", { titleId: "nope" }), 400, "INVALID_REQUEST");
    await code(await send(account.phone, "DELETE", { titleId: randomUUID(), profileId: account.id }), 400, "INVALID_REQUEST");
  });
});
