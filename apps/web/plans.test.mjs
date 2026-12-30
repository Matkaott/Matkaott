import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { test } from "node:test";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { staffServer } from "./test-server.mjs";

test("plan edits append immutable versions and expose integer offer fields", async (t) => {
  const { base, cookie } = await staffServer(t);
  const name = `Plans ${randomUUID()}`;
  const request = (body, method = "POST") =>
    fetch(`${base}/api/v1/admin/plans`, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const created = await request({
    name,
    originalMinor: 9999,
    discountPercent: 12.5,
    durationDays: 30,
    billingMethods: ["PREPAID"],
    hot: true,
  });
  assert.equal(created.status, 201);
  const plan = await created.json();
  const first = await fixtureDb.planVersion.findFirst({
    where: { planId: plan.planId },
    include: { offers: true },
  });
  assert.equal(first.offers[0].amountMinor, 8749);

  const updated = await request(
    {
      planId: plan.planId,
      version: plan.version,
      name,
      originalMinor: 20000,
      discountPercent: 10,
      durationDays: 90,
      billingMethods: ["PREPAID", "RECURRING"],
      hot: true,
    },
    "PATCH",
  );
  assert.equal(updated.status, 200);
  assert.equal(await fixtureDb.planVersion.count({ where: { planId: plan.planId } }), 2);
  assert.equal((await fixtureDb.offer.findUnique({ where: { id: first.offers[0].id } })).amountMinor, 8749);

  const stale = await request(
    {
      planId: plan.planId,
      version: 1,
      name,
      originalMinor: 20000,
      discountPercent: 10,
      durationDays: 90,
      billingMethods: ["PREPAID"],
    },
    "PATCH",
  );
  assert.equal(stale.status, 409);

  const schedule = {
    planId: plan.planId,
    version: 2,
    name,
    originalMinor: 101,
    discountPercent: 50,
    durationDays: 7,
    billingMethods: ["PREPAID"],
    publishedAt: new Date(Date.now() + 3600000).toISOString(),
  };
  assert.equal((await request({ ...schedule, originalMinor: 0 })).status, 400);
  assert.equal((await request({ ...schedule, durationDays: 0 })).status, 400);
  assert.equal((await request({ ...schedule, retiredAt: schedule.publishedAt })).status, 400);
  assert.equal((await request(schedule, "PATCH")).status, 200);
  const future = await fixtureDb.offer.findMany({
    where: { planId: plan.planId, publishedAt: new Date(schedule.publishedAt) },
  });
  assert.equal(future.length, 1);
  assert.equal(future[0].amountMinor, 51);
  assert.equal(
    await fixtureDb.offer.count({
      where: { planId: plan.planId, retiredAt: new Date(schedule.publishedAt) },
    }),
    2,
  );
  const listing = await fetch(`${base}/api/v1/plans?limit=20`, {
    headers: { cookie: "" },
  });
  assert.equal(listing.status, 200);
  assert.deepEqual((await listing.json()).items, []);

  await request({
    name: `Hot A ${randomUUID()}`,
    originalMinor: 10000,
    durationDays: 30,
    billingMethods: ["PREPAID", "RECURRING"],
    hot: true,
  });
  await request({
    name: `Hot B ${randomUUID()}`,
    originalMinor: 12000,
    durationDays: 30,
    billingMethods: ["PREPAID", "RECURRING"],
    hot: true,
  });
  const adminListing = await fetch(`${base}/api/v1/admin/plans`, { headers: { cookie } });
  const plans = await adminListing.json();
  const hot = plans.items.filter((item) => item.hot);
  assert.equal(hot.length, 1);
  assert.equal(hot[0].offers.length, 2);
  const token = randomBytes(32).toString("base64url");
  await fixtureDb.deviceSession.create({
    data: {
      account: { create: {} },
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      deviceLabel: "pricing",
      expiresAt: new Date(Date.now() + 60000),
    },
  });
  const viewer = await fetch(`${base}/api/v1/plans?limit=50`, {
    headers: { cookie: `__Host-matka=${token}` },
  });
  assert.equal(viewer.status, 200);
  const badges = (await viewer.json()).items.filter((item) => item.hot);
  assert.equal(badges.length, 1);
  assert.equal(badges[0].planId, hot[0].planId);

  // An exact selling price is stored as sent, whatever the rounded discount would give.
  for (const [originalMinor, amountMinor, discountBps] of [[29900, 19900, 3344], [199900, 129900, 3502], [1000000, 1, 9999]]) {
    const exact = await request({
      name: `Exact ${randomUUID()}`, originalMinor, amountMinor, durationDays: 30, billingMethods: ["PREPAID"],
    });
    assert.equal(exact.status, 201);
    const stored = await fixtureDb.offer.findFirstOrThrow({ where: { planId: (await exact.json()).planId } });
    assert.deepEqual([stored.amountMinor, stored.discountBps], [amountMinor, discountBps]);
  }
  const above = { name: `Above ${randomUUID()}`, originalMinor: 100, amountMinor: 101, durationDays: 30, billingMethods: ["PREPAID"] };
  assert.equal((await request(above)).status, 400);
});
