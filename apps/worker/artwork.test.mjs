import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "@matka/database";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { fakeStorage } from "../web/fake-storage.mjs";

after(() => Promise.all([db.$disconnect(), fixtureDb.$disconnect()]));

test("the worker moves artwork to storage and drops the database copy only when every file arrived", async (t) => {
  // A fresh copy of the module has no wait left over from an earlier failure.
  const move = async (round) => (await import(`./dist/artwork.js?round=${round}`)).runArtworkMove();
  const kinds = ["POSTER", "LANDSCAPE", "HERO_MOBILE", "SQUARE"];
  // The oldest artwork moves first, so this test leaves other tests' artwork alone.
  const title = await fixtureDb.title.create({
    data: {
      name: "Moving art", format: "MOVIE",
      artworks: {
        create: {
          altText: "A door", original: Buffer.from("original"), originalMime: "image/png", width: 2, height: 3,
          createdAt: new Date(0),
          crops: { create: kinds.map((kind) => ({ kind, altText: "A door", bytes: Buffer.from(kind), width: 2, height: 3 })) },
        },
      },
    },
  });
  t.after(() => fixtureDb.title.delete({ where: { id: title.id } }));
  const read = () => fixtureDb.artwork.findFirstOrThrow({ where: { titleId: title.id }, include: { crops: true } });
  const before = await read();
  const untouched = async () => assert.deepEqual(await read(), before);

  await move("off");
  await untouched();

  const storage = await fakeStorage(t);
  storage.failAfter = 3;
  t.mock.method(console, "error", () => {});
  await move("outage");
  await untouched();
  assert.equal(console.error.mock.callCount(), 1);
  storage.failAfter = Infinity;
  await move("outage");
  await untouched();

  await move("recovered");
  const moved = await read();
  assert.ok(moved.storedAt);
  assert.deepEqual([moved.original, ...moved.crops.map((crop) => crop.bytes)], [null, null, null, null, null]);
  const file = (kind) => storage.files.get(`/artwork/${moved.id}/${kind}`);
  assert.deepEqual([file("original").body.toString(), file("original").mime], ["original", "image/png"]);
  for (const kind of kinds)
    assert.deepEqual([file(kind.toLowerCase()).body.toString(), file(kind.toLowerCase()).mime], [kind, "image/webp"]);
  assert.equal(storage.files.size, 5);
});
