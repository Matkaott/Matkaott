import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { db, enqueue } from "@matka/database";
import { runNext } from "./dist/jobs.js";

after(() => db.$disconnect());

test("an outbox entry rolls back with its account", async () => {
  const topic = randomUUID();
  const id = randomUUID();
  await assert.rejects(db.$transaction(async (tx) => {
    await tx.account.create({ data: { id } });
    await enqueue(tx, topic, id, { id });
    throw new Error("rollback");
  }), /rollback/);
  assert.equal(await db.account.count({ where: { id } }), 0);
  assert.equal(await db.job.count({ where: { topic } }), 0);
});

test("a locked job is skipped and replay cannot repeat a committed effect", async () => {
  const topic = randomUUID();
  const id = randomUUID();
  const add = () => db.$transaction(tx => enqueue(tx, topic, id, { id }));
  assert.equal(await add(), true);
  const result = await runNext(topic, async (tx, job) => {
    assert.deepEqual(job.payload, { id });
    assert.equal(await runNext(topic, assert.fail), "idle");
    await tx.account.create({ data: { id } });
  });
  assert.equal(result, "completed");
  assert.equal(await add(), false);
  assert.equal(await runNext(topic, assert.fail), "idle");
  await db.account.delete({ where: { id } });
});

test("a failed attempt rolls back effects and delays the next claim", async () => {
  const topic = randomUUID();
  const id = randomUUID();
  await db.$transaction(tx => enqueue(tx, topic, id, {}));
  const result = await runNext(topic, async (tx) => {
    await tx.account.create({ data: { id } });
    throw new Error("transient");
  });
  assert.equal(result, "retry");
  assert.equal(await db.account.count({ where: { id } }), 0);
  assert.equal(await runNext(topic, assert.fail), "idle");
  await db.job.updateMany({ where: { topic }, data: { availableAt: new Date(0) } });
  assert.equal(await runNext(topic, async () => {}), "completed");
  assert.equal((await db.job.findFirstOrThrow({ where: { topic } })).attempts, 2);
});

test("the fifth database error stops retries and the original payload is immutable", async () => {
  const topic = randomUUID();
  await db.$transaction(tx => enqueue(tx, topic, "event", { version: 1 }));
  await assert.rejects(
    db.job.updateMany({ where: { topic }, data: { payload: { version: 2 } } }),
    /permission denied/i,
  );
  for (let attempt = 1; attempt <= 5; attempt++) {
    await db.job.updateMany({ where: { topic }, data: { availableAt: new Date(0) } });
    const result = await runNext(topic, async (tx) => {
      await tx.$queryRaw`SELECT 1 / 0`;
    });
    assert.equal(result, attempt === 5 ? "failed" : "retry");
  }
  await db.job.updateMany({ where: { topic }, data: { availableAt: new Date(0) } });
  assert.equal(await runNext(topic, assert.fail), "idle");
});
