import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const day = 86400000;
const secret = "cap-test-secret";
process.env.MATKA_ENV = "development";
process.env.MATKA_TEST_PAYMENT_SECRET = secret;

test("prepaid stacking stops at the cap before any charge and keeps purchased time", async (t) => {
  const base = await webServer(t);
  t.after(() => {
    delete process.env.MATKA_MAX_PREPAID_DAYS;
  });
  const account = await db.account.create({ data: {} });
  const token = randomBytes(32).toString("base64url");
  await db.deviceSession.create({
    data: {
      accountId: account.id,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      deviceLabel: "cap test",
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  // Just under 20 days left, which counts as 20.
  const paidUntil = new Date(Date.now() + 20 * day - 60000);
  await db.accessGrant.create({
    data: { accountId: account.id, reason: "MANUAL", startsAt: new Date(Date.now() - day), endsAt: paidUntil },
  });

  async function offer(durationDays, billingMethod = "PREPAID") {
    const plan = await db.plan.create({ data: { code: `cap-${randomUUID()}` } });
    const version = await db.planVersion.create({
      data: { planId: plan.id, version: 1, name: `${durationDays} days`, terms: {} },
    });
    const { id } = await db.offer.create({
      data: {
        planId: plan.id, planVersionId: version.id, market: "IN", currency: "INR", amountMinor: 9900,
        durationDays, billingMethod, terms: {}, publishedAt: new Date(Date.now() - 1000),
      },
    });
    t.after(() => db.offer.update({ where: { id }, data: { retiredAt: new Date() } }));
    return id;
  }
  const month = await offer(30);
  const shorter = await offer(29);
  const long = await offer(60);
  const recurring = await offer(30, "RECURRING");

  const headers = { "Content-Type": "application/json", Cookie: `__Host-matka=${token}` };
  const post = (path, data, extra = {}) =>
    fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(data) });
  const listed = async (cap) => {
    process.env.MATKA_MAX_PREPAID_DAYS = String(cap);
    const { items } = await (await fetch(`${base}/api/v1/plans?limit=100`, { headers })).json();
    return (id) => {
      const { eligible, eligibleFrom } = items.find((item) => item.offerVersion === id);
      return { eligible, eligibleFrom };
    };
  };
  const open = { eligible: true, eligibleFrom: null };
  const blockedUntil = (time) => ({ eligible: false, eligibleFrom: time && new Date(time).toISOString() });

  // Exactly at the cap is allowed. Auto-renew waits until prepaid time runs out.
  let at = await listed(50);
  assert.deepEqual(at(month), open);
  assert.deepEqual(at(recurring), blockedUntil(paidUntil.getTime()));
  assert.deepEqual(at(long), blockedUntil(null));

  // One day over names the date it fits, and leaves the shorter pack on sale.
  at = await listed(49);
  assert.deepEqual(at(month), blockedUntil(paidUntil.getTime() - 19 * day));
  assert.deepEqual(at(shorter), open);
  assert.equal((await post("quotes", { offerId: month })).status, 400);

  // A cap lowered after the quote still refuses before anything can be charged.
  const { declarationId } = await (await post("age-declarations", { copyVersion: "age-v1", declared: true })).json();
  process.env.MATKA_MAX_PREPAID_DAYS = "50";
  const order = async () => ({
    offerId: month,
    quoteId: (await (await post("quotes", { offerId: month })).json()).quoteId,
    ageDeclarationId: declarationId,
    requestKey: randomUUID(),
  });
  const inputs = [await order(), await order()];
  process.env.MATKA_MAX_PREPAID_DAYS = "49";
  assert.equal((await post("orders", inputs[0])).status, 400);
  assert.equal(await db.order.count({ where: { accountId: account.id } }), 0);

  // Two different purchases at once reserve only one.
  process.env.MATKA_MAX_PREPAID_DAYS = "50";
  const results = await Promise.all(inputs.map((input) => post("orders", input)));
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 400]);
  const placed = await results.find((result) => result.ok).json();
  assert.equal(await db.paymentAttempt.count({ where: { order: { accountId: account.id } } }), 1);
  // While a payment is pending nothing else can be bought, so no date is promised.
  assert.deepEqual((await listed(50))(shorter), blockedUntil(null));

  const paid = await post(
    "payments/simulated/notify",
    {
      orderId: placed.orderId, attemptId: placed.attemptId, eventId: randomUUID(),
      amountMinor: 9900, currency: "INR", success: true,
    },
    { "X-Test-Payment-Secret": secret },
  );
  const extended = paidUntil.getTime() + 30 * day;
  assert.equal(Date.parse((await paid.json()).paidThrough), extended);

  // Lowering the cap stops new purchases and leaves bought time alone.
  at = await listed(31);
  assert.deepEqual(at(month), blockedUntil(extended - day));
  const grants = await db.accessGrant.findMany({ where: { accountId: account.id }, orderBy: { endsAt: "asc" } });
  assert.deepEqual(grants.map((grant) => grant.endsAt.getTime()), [paidUntil.getTime(), extended]);
});
