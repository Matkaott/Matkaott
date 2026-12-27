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
  const code = async (response, status, expected) => {
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: { code: expected } });
  };

  await t.test("streams the clip privately and offers the latest trailer", async () => {
    await add();
    const film = await add();
    const response = await video(film.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "video/webm");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.ok((await response.arrayBuffer()).byteLength > 1000);
    assert.deepEqual(await featured(), { titleId: film.id, name: film.name, rating: "U", descriptors: ["Peril"] });
  });

  await t.test("omits restricted titles and trailers that are not approved and ready", async () => {
    const shown = await add();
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
    ]) hidden.push([await add(data), data]);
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
