import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { embeddingText, loadModel } from "./dist/embedding.js";
import titles from "./model-titles.mjs";

const folder = process.env.MATKA_MODEL_DIR;

test("the real model groups invented English and Hindi titles by story", { skip: !folder && "MATKA_MODEL_DIR is not set" }, async (t) => {
  const before = process.memoryUsage().rss;
  const embed = await loadModel(folder);
  const started = performance.now();
  const vectors = [];
  for (const [, name, genre, synopsis] of titles) vectors.push(await embed(embeddingText({ name, synopsis, genres: [genre] })));
  const each = (performance.now() - started) / titles.length;
  const likeness = (a, b) => vectors[a].reduce((sum, value, i) => sum + value * vectors[b][i], 0);

  // Each title has three partners among the other 31, so chance alone would find one in ten.
  const share = (score) => {
    let found = 0;
    for (const a of titles.keys()) {
      const closest = [...titles.keys()].filter((b) => b !== a).sort((b, c) => score(a, c) - score(a, b)).slice(0, 3);
      found += closest.filter((b) => titles[b][0] === titles[a][0]).length;
    }
    return found / (titles.length * 3);
  };
  const byModel = share(likeness);
  const byGenre = share((a, b) => Number(titles[a][2] === titles[b][2]));
  t.diagnostic(`right partners: model ${byModel.toFixed(2)}, genre only ${byGenre.toFixed(2)}`);
  t.diagnostic(`${each.toFixed(0)} ms a title, ${Math.round((process.memoryUsage().rss - before) / 1e6)} MB more memory`);
  assert.ok(byModel >= 0.65 && byModel > byGenre * 2);

  // Long text is cut rather than refused.
  const long = await embed("एक लंबी कहानी। ".repeat(2000));
  assert.ok(Math.abs(Math.hypot(...long) - 1) < 1e-6 && long.length === 384);
});

test("changed model files are refused", async (t) => {
  const changed = await mkdtemp(join(tmpdir(), "matka-model-"));
  t.after(() => rm(changed, { recursive: true }));
  await writeFile(join(changed, "tokenizer.json"), "{}");
  await assert.rejects(loadModel(changed), /not the expected model file/);
});
