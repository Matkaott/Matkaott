import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import next from "next";

test("simultaneous requests share a cooldown and resends supersede old codes", async (t) => {
  const app = next({ dev: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  t.after(async () => {
    server.close();
    await app.close();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const challenge = phone => fetch(`${base}/api/v1/otp/challenges`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }),
  });
  const { db } = await import("@matka/database");
  const local = `98765${Math.floor(10000 + Math.random() * 90000)}`;
  const phone = `+91${local}`;
  assert.equal(await db.loginChallenge.count({ where: { phone } }), 0);
  t.after(async () => {
    await db.loginChallenge.deleteMany({ where: { phone } });
    await db.$disconnect();
  });
  process.env.MATKA_MOCK_OTP = "123456";
  const responses = await Promise.all([challenge(phone), challenge(local)]);
  const [ok, limited] = responses.sort((a, b) => a.status - b.status);
  assert.equal(ok.status, 201);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const body = await ok.json();
  assert.deepEqual(Object.keys(body).sort(), ["challengeId", "retryAfterSeconds"]);
  assert.equal(body.retryAfterSeconds, 30);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  const where = { id: body.challengeId };
  const row = await db.loginChallenge.findUniqueOrThrow({ where });
  assert.equal(row.phone, phone);
  assert.notEqual(row.codeDigest, process.env.MATKA_MOCK_OTP);
  assert.equal(row.expiresAt - row.createdAt, 300000);
  for (let i = 1; i <= 3; i++) {
    await db.loginChallenge.updateMany({
      where: { phone, consumedAt: null },
      data: { createdAt: new Date(Date.now() - 40000), retryAt: new Date(Date.now() - 10000) },
    });
    const response = await challenge(phone);
    assert.equal(response.status, i === 3 ? 429 : 201);
  }
  assert.ok((await db.loginChallenge.findUniqueOrThrow({ where })).consumedAt);
});
