import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { db } from "./dist/index.js";

after(() => db.$disconnect());

test("one shared profile, unique canonical phone and revocable sessions", async (t) => {
  const phone = `+91${Math.floor(9000000000 + Math.random() * 1e9)}`;
  const account = await db.account.create({ data: { phone } });
  const accountId = account.id;
  t.after(() => db.account.delete({ where: { id: accountId } }));
  assert.ok(await db.viewerProfile.findUnique({ where: { accountId } }));
  await assert.rejects(db.viewerProfile.create({ data: { accountId } }), /permission denied|unique constraint/i);
  await assert.rejects(db.viewerProfile.delete({ where: { accountId } }), /permission denied/i);
  await assert.rejects(db.account.create({ data: { phone } }), { code: "P2002" });
  await assert.rejects(db.account.update({ where: { id: accountId }, data: { phone: "98765" } }), /Account_phone_check/);
  const expiresAt = new Date(Date.now() + 300000);
  const challenge = await db.loginChallenge.create({
    data: { phone, codeDigest: randomUUID(), expiresAt, retryAt: new Date(Date.now() + 30000) },
  });
  for (const data of [{ codeDigest: "changed" }, { expiresAt: new Date(Date.now() + 600000) }]) {
    await assert.rejects(db.loginChallenge.update({ where: { id: challenge.id }, data }), /permission denied/i);
  }
  await assert.rejects(db.loginChallenge.delete({ where: { id: challenge.id } }), /permission denied/i);
  assert.equal(challenge.attempts, 0);
  assert.equal(challenge.consumedAt, null);
  const data = { accountId, tokenDigest: randomUUID(), deviceLabel: "Phone", expiresAt };
  const session = await db.deviceSession.create({ data });
  await assert.rejects(db.deviceSession.update({
    where: { id: session.id }, data: { tokenDigest: randomUUID() },
  }), /permission denied/i);
  await assert.rejects(db.deviceSession.create({ data }), { code: "P2002" });
  await db.deviceSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  assert.equal(await db.deviceSession.count({ where: { accountId, revokedAt: null } }), 0);
});

test("runtime can use accounts but cannot change schema or migration history", async () => {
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
