import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "./dist/index.js";

test("runtime can use accounts but cannot change schema or migration history", async (t) => {
  t.after(() => db.$disconnect());
  const [identity] = await db.$queryRaw`SELECT current_user AS role`;
  assert.equal(identity.role, "matka_app");
  await db.$transaction(async (tx) => {
    const account = await tx.account.create({ data: {} });
    assert.deepEqual(await tx.account.delete({ where: { id: account.id } }), account);
  });
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.$executeRaw`CREATE TABLE permission_probe (id int)`;
    assert.fail("runtime could create a table");
  }), /permission denied/i);
  await assert.rejects(db.$queryRaw`SELECT * FROM "_prisma_migrations" LIMIT 0`, /permission denied/i);
});
