import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { fakeStorage } from "./fake-storage.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

const kinds = ["poster", "landscape", "hero_mobile", "square"];

test("artwork is kept in storage and viewers get short-lived links to crops", { timeout: 60000 }, async (t) => {
  const storage = await fakeStorage(t);
  const { base, cookie } = await staffServer(t);
  const { cookie: contentOnly } = await staffSession("content");
  const png = await sharp({ create: { width: 60, height: 90, channels: 3, background: "#7a4a21" } }).png().toBuffer();
  const title = await db.title.create({
    data: {
      name: `Stored art ${randomUUID()}`, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
      descriptors: ["Family"],
      rights: { create: { territory: "IN", startsAt: new Date(Date.now() - 60000) } },
      assets: { create: { state: "READY" } },
    },
  });
  t.after(() => db.title.delete({ where: { id: title.id } }));
  const token = randomBytes(32).toString("base64url");
  await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome",
          expiresAt: new Date(Date.now() + 3600000),
        },
      },
    },
  });
  const viewer = { cookie: `__Host-matka=${token}` };
  const upload = (as = cookie) => {
    const form = new FormData();
    form.set("altText", "A lit door");
    form.set("file", new File([png], "door.png", { type: "image/png" }));
    return fetch(`${base}/api/v1/admin/library/${title.id}/artwork`, { method: "POST", headers: { cookie: as }, body: form });
  };
  const count = () => db.artwork.count({ where: { titleId: title.id } });
  const crop = (id, kind, headers = viewer) => fetch(`${base}/api/v1/artwork/${id}/${kind}`, { headers, redirect: "manual" });

  storage.failAfter = 2;
  assert.equal((await upload()).status, 503);
  assert.equal(await count(), 0, "artwork is saved only with all its files");
  storage.failAfter = Infinity;
  storage.files.clear();

  assert.equal((await upload(contentOnly)).status, 403);
  assert.deepEqual([await count(), storage.files.size], [0, 0], "a refused upload leaves nothing behind");

  const uploaded = await upload();
  assert.equal(uploaded.status, 201);
  const art = await uploaded.json();
  assert.ok(!JSON.stringify(art).includes(storage.key));
  const saved = await db.artwork.findUniqueOrThrow({ where: { id: art.id }, include: { crops: true } });
  assert.ok(saved.storedAt);
  assert.ok(saved.original === null && saved.crops.length === 4 && saved.crops.every(({ bytes }) => bytes === null));
  assert.deepEqual([...storage.files.keys()].sort(), ["original", ...kinds].map((kind) => `/artwork/${art.id}/${kind}`).sort());

  // Staff read every file, originals included, through the server.
  const original = await fetch(`${base}${art.originalUrl}`, { headers: { cookie } });
  assert.equal(original.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), png);
  for (const { url, width, height } of art.crops) {
    const image = await fetch(`${base}${url}`, { headers: { cookie } });
    const size = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    assert.deepEqual([size.format, size.width, size.height], ["webp", width, height]);
  }

  // Without a delivery host the server passes crops on itself.
  const passed = await crop(art.id, "poster");
  assert.deepEqual([passed.status, passed.headers.get("content-type")], [200, "image/webp"]);
  assert.deepEqual(Buffer.from(await passed.arrayBuffer()), storage.files.get(`/artwork/${art.id}/poster`).body);

  const key = randomUUID();
  Object.assign(process.env, { MATKA_BUNNY_IMAGE_HOST: "art-test.b-cdn.net", MATKA_BUNNY_IMAGE_KEY: key });
  const signed = (url) => {
    const { host, pathname, searchParams } = new URL(url);
    const expires = Number(searchParams.get("expires"));
    const expected = createHmac("sha256", key).update(`${pathname}${expires}`).digest("base64url");
    return host === "art-test.b-cdn.net" && searchParams.get("token") === `HS256-${expected}` && expires * 1000 > Date.now();
  };
  for (const kind of kinds) {
    const link = await crop(art.id, kind);
    assert.deepEqual([link.status, link.headers.get("cache-control")], [302, "private, no-store"]);
    const url = link.headers.get("location");
    assert.ok(signed(url) && url.includes(`/artwork/${art.id}/${kind}?`));
    assert.ok(Number(new URL(url).searchParams.get("expires")) * 1000 <= Date.now() + 3600000);
  }

  assert.equal((await crop(art.id, "original")).status, 400, "originals are never linked");
  assert.equal((await crop(art.id, "poster", {})).status, 403);
  assert.equal((await upload()).status, 201);
  assert.equal((await crop(art.id, "poster")).status, 400, "replaced artwork gets no new links");
  const current = await db.artwork.findFirstOrThrow({ where: { titleId: title.id }, orderBy: { createdAt: "desc" } });
  await db.title.update({ where: { id: title.id }, data: { state: "WITHDRAWN" } });
  assert.equal((await crop(current.id, "poster")).status, 400);

  // An unreachable store is a temporary failure, not a missing picture.
  storage.files.clear();
  assert.equal((await fetch(`${base}${art.originalUrl}`, { headers: { cookie } })).status, 503);
});
