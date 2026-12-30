import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import next from "next";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { db } from "@matka/database";

const secret = "commerce-test-secret";
process.env.MATKA_ENV = "development";
process.env.MATKA_TEST_PAYMENT_SECRET = secret;

after(() => fixtureDb.$disconnect());
after(() => db.$disconnect());

test("commerce checkout is quoted, idempotent, and grants once", async t => {
  const account = await fixtureDb.account.create({ data: {} });
  const token = randomBytes(32).toString("base64url");
  await fixtureDb.deviceSession.create({ data: {
    accountId: account.id,
    tokenDigest: createHash("sha256").update(token).digest("hex"),
    deviceLabel: "commerce test",
    expiresAt: new Date(Date.now() + 60 * 60_000),
  } });
  const plan = await fixtureDb.plan.create({ data: { code: `test-${randomUUID()}` } });
  const version = await fixtureDb.planVersion.create({ data: { planId: plan.id, version: 1, name: "Test plan", terms: { copy: "test-v1" } } });
  const offer = await fixtureDb.offer.create({ data: {
    planId: plan.id, planVersionId: version.id, market: "IN", currency: "INR", amountMinor: 9900,
    originalMinor: 12000, discountBps: 1750,
    durationDays: 30, billingMethod: "PREPAID", terms: { copy: "test-v1" }, publishedAt: new Date(Date.now() - 1000),
  } });

  await assert.rejects(db.offer.update({ where: { id: offer.id }, data: { amountMinor: 1 } }), /permission denied/i);
  await assert.rejects(db.planVersion.update({ where: { id: version.id }, data: { terms: {} } }), /permission denied/i);
  const app = next({ dev: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { "Content-Type": "application/json", Cookie: `__Host-matka=${token}` };
  t.after(async () => { server.close(); await app.close(); });
  const post = (path, data, extra = {}) => fetch(`${base}/api/v1/${path}`, {
    method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(data),
  });
  const quote = () => post("quotes", { offerId: offer.id });
  const loginOnly = await post("quotes", { offerId: offer.id }, { Cookie: "" });
  assert.equal(loginOnly.status, 403);
  const plans = await fetch(`${base}/api/v1/plans?limit=100`, { headers });
  const listed = (await plans.json()).items.find(item => item.offerVersion === offer.id);
  assert.equal(listed.originalMinor, 12000);
  assert.equal(listed.discountPercent, 17.5);
  assert.equal(listed.savingsMinor, 2100);
  assert.ok(new Date(listed.estimatedPaidThrough).getTime() > Date.now());
  const declaration = { copyVersion: "age-v1", declared: true };
  assert.equal((await post("age-declarations", { ...declaration, declared: false })).status, 400);
  assert.equal((await post("age-declarations", { ...declaration, copyVersion: "old" })).status, 400);
  const { declarationId } = await (await post("age-declarations", declaration)).json();
  const makeOrder = async () => ({
    offerId: offer.id, quoteId: (await (await quote()).json()).quoteId,
    ageDeclarationId: declarationId, requestKey: randomUUID(),
  });
  const stale = await makeOrder();
  await fixtureDb.priceQuote.update({
    where: { id: stale.quoteId },
    data: { createdAt: new Date(Date.now() - 60000), expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await post("orders", stale)).status, 400);
  const input = await makeOrder();
  const quotePreview = await (await quote()).json();
  assert.equal(quotePreview.originalMinor, 12000);
  assert.equal(quotePreview.savingsMinor, 2100);
  assert.equal(quotePreview.discountPercent, 17.5);
  assert.ok(quotePreview.estimatedPaidThrough);
  const orders = await Promise.all([post("orders", input), post("orders", input)]);
  assert.deepEqual(orders.map(r => r.status).sort(), [200, 201]);
  const [order, replay] = await Promise.all(orders.map(r => r.json()));
  assert.equal(replay.orderId, order.orderId);
  assert.equal((await post("orders", { ...input, requestKey: randomUUID() })).status, 400);
  assert.equal((await post("orders", { ...input, quoteId: stale.quoteId })).status, 400);
  const event = {
    orderId: order.orderId, attemptId: order.attemptId, eventId: randomUUID(),
    amountMinor: 9900, currency: "INR", success: true,
  };
  const notify = (data, key = secret) => post("payments/simulated/notify", data, { "X-Test-Payment-Secret": key });
  assert.equal((await notify(event, "wrong")).status, 403);
  assert.equal((await notify({ ...event, amountMinor: 1 })).status, 400);
  assert.equal((await notify({ ...event, currency: "USD" })).status, 400);
  assert.equal(await fixtureDb.accessGrant.count({ where: { accountId: account.id } }), 0);
  const paid = await Promise.all([notify(event), notify(event)]);
  assert.deepEqual(paid.map(r => r.status), [200, 200]);
  const results = await Promise.all(paid.map(r => r.json()));
  assert.deepEqual(results.map(r => r.duplicate).sort(), [false, true]);
  assert.ok(results.every(r => r.status === "PAID" && r.paidThrough));
  const stacked = await (await quote()).json();
  assert.equal(Date.parse(stacked.estimatedPaidThrough), Date.parse(results[0].paidThrough) + 30 * 86400000);
  assert.equal(stacked.nextChargeAt, null);
  assert.equal((await notify({ ...event, eventId: randomUUID() })).status, 200);
  assert.equal(await fixtureDb.accessGrant.count({ where: { orderId: order.orderId } }), 1);
  assert.equal(await fixtureDb.job.count({ where: { topic: "receipt", key: `order:${order.orderId}` } }), 1);
  const access = await fetch(`${base}/api/v1/orders/${order.orderId}`, { headers });
  assert.equal((await access.json()).status, "PAID");
  const stored = await db.order.findUniqueOrThrow({ where: { id: order.orderId } });
  assert.equal(stored.acceptedTerms.plan.copy, "test-v1");
  assert.equal(stored.acceptedTerms.offer.copy, "test-v1");
  await assert.rejects(db.order.update({ where: { id: stored.id }, data: { amountMinor: 1 } }), /permission denied/i);
  process.env.MATKA_MAX_PREPAID_DAYS = "59";
  assert.equal((await quote()).status, 400);
  process.env.MATKA_MAX_PREPAID_DAYS = "60";
  const extension = await makeOrder();
  const second = await (await post("orders", extension)).json();
  const failure = { ...event, eventId: randomUUID(), orderId: second.orderId, attemptId: second.attemptId, success: false };
  assert.equal((await (await notify(failure)).json()).status, "FAILED");
  assert.equal(await fixtureDb.accessGrant.count({ where: { accountId: account.id } }), 1);
});
