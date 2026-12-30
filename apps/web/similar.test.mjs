import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { embeddingModel } from "../../packages/database/dist/similar.js";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);

test("viewers get the closest titles they may watch", async (t) => {
  const base = await webServer(t);
  const token = randomBytes(32).toString("base64url");
  await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: at(hour),
        },
      },
    },
  });
  // Two random directions keep this test's titles unlike any others in a shared database.
  const first = randomInt(0, 190);
  const second = first + 191;
  const add = async (name, likeness, data = {}, embedding = {}) => {
    const vector = new Array(384).fill(0);
    vector[first] = likeness;
    vector[second] = Math.sqrt(1 - likeness ** 2);
    const { id } = await db.title.create({
      data: {
        name, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: at(-hour) } },
        assets: { create: { state: "READY" } },
        ...(likeness === null ? {} : { embedding: { create: { model: embeddingModel, revision: 1, vector, ...embedding } } }),
        ...data,
      },
    });
    t.after(() => db.title.deleteMany({ where: { id } }));
    return id;
  };
  const get = (id, headers = { cookie: `__Host-matka=${token}` }) => fetch(`${base}/api/v1/titles/${id}/similar`, { headers });
  const names = async (id) => {
    const response = await get(id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return (await response.json()).items.map((title) => title.name);
  };

  const source = await add("Source", 1);
  await add("Near", 0.7);
  const nearest = await add("Nearest", 0.9);
  await add("Just enough", 0.31);
  await add("Unrelated", 0.29);
  const draft = await add("Draft", 0.95, { state: "DRAFT" });
  await add("Adult", 0.95, { rating: "A" });
  await add("Not in India", 0.95, { indiaAvailable: false });
  await add("Rights ended", 0.95, { rights: { create: { territory: "IN", startsAt: at(-2 * hour), endsAt: at(-hour) } } });
  await add("No video", 0.95, { assets: {} });
  await add("Older model", 0.95, {}, { model: "older" });
  const waiting = await add("Not embedded yet", null);

  assert.deepEqual(await names(source), ["Nearest", "Near", "Just enough"]);
  assert.deepEqual(await names(waiting), []);

  await db.title.update({ where: { id: nearest }, data: { state: "WITHDRAWN" } });
  assert.deepEqual(await names(source), ["Near", "Just enough"], "a withdrawn title disappears at once");

  assert.equal((await get(source, {})).status, 403);
  assert.equal((await get("x")).status, 400);
  for (const id of [draft, nearest, randomUUID()]) assert.equal((await get(id)).status, 404);
});
