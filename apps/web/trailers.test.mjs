import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);

test("viewers signed in by OTP watch approved trailers without a plan", async (t) => {
  const base = await webServer(t);
  const token = randomBytes(32).toString("base64url");
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: at(hour),
        },
      },
    },
  });
  const cookie = `__Host-matka=${token}`;
  const video = (id, headers = { cookie }) => fetch(`${base}/api/v1/titles/${id}/trailer`, { headers });
  const featured = async () => {
    const response = await fetch(`${base}/api/v1/trailers`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return (await response.json()).trailer;
  };
  const add = async ({ trailer = {}, asset = {}, ...data } = {}) => {
    const title = await db.title.create({
      data: {
        name: `zq${randomUUID().slice(0, 8)}`, format: "MOVIE", state: "PUBLISHED", rating: "U",
        descriptors: ["Peril"], indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: at(-hour) } },
        assets: { create: { state: "READY" } }, ...data,
      },
    });
    t.after(() => db.title.delete({ where: { id: title.id } }));
    const media = await db.playableAsset.create({
      data: {
        titleId: title.id, state: "READY", providerLibraryId: "matka-demo", providerVideoId: randomUUID(), ...asset,
      },
    });
    await db.trailer.create({ data: { titleId: title.id, assetId: media.id, approvedForPreview: true, ...trailer } });
    return title;
  };
  const offered = async (id) =>
    (await (await fetch(`${base}/api/v1/titles/${id}`, { headers: { cookie } })).json()).trailer;
  const code = async (response, status, expected, message) => {
    assert.equal(response.status, status, message);
    assert.deepEqual(await response.json(), { error: { code: expected } });
  };

  await t.test("streams the clip privately and offers the latest trailer", async () => {
    await add();
    // Dated ahead, so trailers that other test files add cannot be newer.
    const film = await add({ trailer: { updatedAt: at(5 * hour) } });
    const response = await video(film.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "video/webm");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.ok((await response.arrayBuffer()).byteLength > 1000);
    assert.equal(await offered(film.id), true);
    assert.deepEqual(await featured(), {
      titleId: film.id, name: film.name, rating: "U", advice: null, descriptors: ["Peril"],
    });
  });

  await t.test("serves the byte ranges a video element asks for", async () => {
    const film = await add();
    const whole = new Uint8Array(await (await video(film.id)).arrayBuffer());
    const size = whole.byteLength;
    for (const [range, start, end] of [
      ["bytes=0-1", 0, 1], ["bytes=100-", 100, size - 1], ["bytes=-10", size - 10, size - 1],
      [`bytes=0-${size + 100}`, 0, size - 1],
    ]) {
      const response = await video(film.id, { cookie, range });
      assert.equal(response.status, 206, range);
      assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/${size}`);
      assert.equal(response.headers.get("accept-ranges"), "bytes");
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), whole.slice(start, end + 1), range);
    }
    const past = await video(film.id, { cookie, range: `bytes=${size}-` });
    assert.equal(past.status, 416);
    assert.equal(past.headers.get("content-range"), `bytes */${size}`);
  });

  await t.test("omits restricted titles and trailers that are not approved and ready", async () => {
    // Newer than anything else that may be offered, and older than every hidden one.
    const shown = await add({ trailer: { updatedAt: at(10 * hour) } });
    const hidden = [];
    for (const data of [
      { state: "DRAFT" }, { state: "SCHEDULED", publishAt: at(hour) }, { state: "WITHDRAWN" },
      { indiaAvailable: false }, { rating: "A" },
      { rights: { create: { territory: "IN", startsAt: at(-2 * hour), endsAt: at(-hour) } } },
      { rights: { create: { territory: "US", startsAt: at(-hour) } } },
      { trailer: { approvedForPreview: false } },
      { asset: { state: "PROCESSING" } },
      // Only the simulated media can be delivered until signed streaming exists.
      { asset: { providerLibraryId: "bunny-live" } },
    ]) hidden.push([await add({ ...data, trailer: { updatedAt: at(20 * hour), ...data.trailer } }), data]);
    for (const [title, data] of hidden) await code(await video(title.id), 404, "NOT_FOUND", JSON.stringify(data));
    await code(await video(randomUUID()), 404, "NOT_FOUND");
    await code(await video("nope"), 400, "INVALID_REQUEST");
    assert.equal((await featured()).titleId, shown.id);
  });

  await t.test("delivers nothing outside development", async () => {
    const film = await add();
    const environment = process.env.MATKA_ENV;
    process.env.MATKA_ENV = "staging";
    try {
      await code(await video(film.id), 404, "NOT_FOUND");
      assert.equal(await featured(), null);
      assert.equal(await offered(film.id), false);
    } finally {
      process.env.MATKA_ENV = environment;
    }
  });

  await t.test("refuses signed-out and suspended viewers", async () => {
    const film = await add();
    const denied = async (headers) => {
      await code(await video(film.id, headers), 403, "FORBIDDEN");
      await code(await fetch(`${base}/api/v1/trailers`, { headers }), 403, "FORBIDDEN");
    };
    await denied({});
    await db.account.update({ where: { id: account.id }, data: { suspendedAt: new Date() } });
    await denied({ cookie });
  });
});
