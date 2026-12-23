import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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

  const schedule = {
    planId: plan.planId,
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
});
