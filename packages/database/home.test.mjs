import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "./dist/index.js";

test("homepage defaults have stable ordering and cannot be rewritten", async (t) => {
  t.after(() => db.$disconnect());
  const where = { revision: 1 };
  const seed = await db.homeVersion.findUniqueOrThrow({ where });
  assert.deepEqual(
    seed.sections.map((section) => section.source),
    ["Manual", "Continue watching", "New releases"],
  );
  await assert.rejects(db.homeVersion.update({ where, data: { sections: [] } }), /permission denied/i);
  await assert.rejects(db.homeVersion.delete({ where }), /permission denied/i);
});
