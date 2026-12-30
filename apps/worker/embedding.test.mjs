import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db, embeddingModel, titlesToEmbed } from "@matka/database";
import { fixtureDb } from "../../packages/database/fixtures.mjs";

after(() => Promise.all([db.$disconnect(), fixtureDb.$disconnect()]));

test("the worker embeds released titles and again after each change", async (t) => {
  let round = 0;
  // A fresh copy of the module has no wait left over from an earlier failure.
  const fresh = async () => (await import(`./dist/embedding.js?round=${round++}`)).runTitleEmbedding;
  const add = async (data) => {
    const title = await fixtureDb.title.create({
      data: {
        name: `Embed ${randomUUID()}`, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        genres: ["Drama", "Family"], synopsis: "A story.", ...data,
      },
    });
    t.after(() => fixtureDb.title.deleteMany({ where: { id: title.id } }));
    return title;
  };
  const read = (title) => fixtureDb.titleEmbedding.findUnique({ where: { titleId: title.id } });
  const seen = [];
  const unit = Array.from({ length: 384 }, (_, i) => (i ? 0 : 1));
  const embed = async (text) => { seen.push(text); return unit; };
  // Other tests leave titles in a shared database, and each run takes only a few.
  const runUntil = async (done) => {
    const run = await fresh();
    for (let i = 0; i < 200 && !(await done()); i++) await run(embed);
    assert.ok(await done());
  };

  const title = await add();
  const hidden = await Promise.all([
    add({ state: "DRAFT" }), add({ state: "WITHDRAWN" }), add({ rating: "A" }), add({ indiaAvailable: false }),
  ]);
  delete process.env.MATKA_MODEL_DIR;
  await (await fresh())();
  assert.equal(await read(title), null, "nothing happens without a model");

  await runUntil(() => read(title));
  const saved = await read(title);
  assert.deepEqual([saved.model, saved.revision, saved.vector], [embeddingModel, 1, unit]);
  assert.ok(seen.includes(`A story. ${title.name}. Drama, Family`));
  for (const other of hidden) assert.equal(await read(other), null);

  await fixtureDb.title.update({ where: { id: title.id }, data: { synopsis: "Another story.", revision: 2 } });
  await runUntil(async () => (await read(title)).revision === 2);
  assert.ok(seen.includes(`Another story. ${title.name}. Drama, Family`));

  await fixtureDb.titleEmbedding.update({ where: { titleId: title.id }, data: { model: "older" } });
  await runUntil(async () => (await read(title)).model === embeddingModel);

  // A failing title does not stop the others, and the worker then waits.
  await runUntil(async () => (await titlesToEmbed(db)).length === 0);
  const [bad, good] = [await add({ synopsis: "Bad." }), await add()];
  t.mock.method(console, "error", () => {});
  let calls = 0;
  const flaky = async (text) => { calls++; if (text.startsWith("Bad.")) throw new Error("model"); return unit; };
  const run = await fresh();
  await run(flaky);
  assert.deepEqual([await read(bad), Boolean(await read(good))], [null, true]);
  assert.ok(console.error.mock.calls.some(({ arguments: [line] }) => line.includes(bad.id) && !line.includes("Bad.")));
  const before = calls;
  await run(flaky);
  assert.equal(calls, before);

  await assert.rejects(db.titleEmbedding.update({ where: { titleId: good.id }, data: { vector: [1] } }), /TitleEmbedding_vector_check/);
});
