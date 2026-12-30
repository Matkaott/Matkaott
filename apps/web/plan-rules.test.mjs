import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

const hour = 3600000;
const inHours = (hours) => new Date(Date.now() + hours * hour).toISOString();

test("plan editing, archiving and promotion scheduling", async (t) => {
  const { base, cookie, staffId } = await staffServer(t);
  const call = (method, body, path = "", auth = cookie) =>
    fetch(`${base}/api/v1/admin/plans${path}`, {
      method, headers: { cookie: auth, "Content-Type": "application/json" }, body: body && JSON.stringify(body),
    });
  const terms = (overrides) => ({
    name: `Rules ${randomUUID()}`, originalMinor: 10000, durationDays: 30, billingMethods: ["PREPAID"], ...overrides,
  });
  const create = async (overrides) => {
    const input = terms(overrides);
    const response = await call("POST", input);
    assert.equal(response.status, 201);
    return { ...input, ...await response.json() };
  };
  const edit = async (plan, overrides) => {
    const { hot = false, ...rest } = plan;
    const response = await call("PATCH", { ...rest, hot, ...overrides });
    assert.equal(response.status, 200);
    return { ...plan, ...overrides, ...await response.json() };
  };
  // What a viewer could buy at this moment: the same window rule the plan list uses.
  const priceAt = async ({ planId }, at) =>
    (await db.offer.findMany({
      where: { planId, publishedAt: { lte: new Date(at) }, OR: [{ retiredAt: null }, { retiredAt: { gt: new Date(at) } }] },
    })).map((offer) => offer.amountMinor);
  const token = randomBytes(32).toString("base64url");
  await db.deviceSession.create({ data: {
    account: { create: {} }, tokenDigest: createHash("sha256").update(token).digest("hex"),
    deviceLabel: "rules", expiresAt: new Date(Date.now() + hour),
  } });
  const viewerPlans = async () => {
    const items = [];
    for (let offset = 0; offset !== null; ) {
      const response = await fetch(`${base}/api/v1/plans?limit=50&offset=${offset}`, { headers: { cookie: `__Host-matka=${token}` } });
      assert.equal(response.status, 200);
      const page = await response.json();
      items.push(...page.items);
      offset = page.page.nextOffset;
    }
    return items;
  };
  const staffPlans = async () => (await (await call("GET")).json()).items;
  // Keeps the "at least one plan" rule out of the way of the other cases.
  const always = await create({ name: `Always on ${randomUUID()}` });

  await t.test("only staff who manage plans can read or change them", async () => {
    const plan = await create();
    for (const role of ["content", "publisher", "support"]) {
      const other = await staffSession(role);
      for (const response of [
        await call("GET", undefined, "", other.cookie),
        await call("POST", terms(), "", other.cookie),
        await call("POST", { order: [plan.planId] }, "", other.cookie),
        await call("PATCH", { ...plan, amountMinor: 1 }, "", other.cookie),
        await call("PATCH", { archived: true }, `/${plan.planId}`, other.cookie),
        await call("DELETE", undefined, `/${plan.planId}`, other.cookie),
      ]) assert.equal(response.status, 403);
      assert.equal(await db.staffAuditRecord.count({ where: { actorStaffId: other.staffId, outcome: "DENIED" } }), 6);
    }
    assert.equal((await call("GET", undefined, "", "")).status, 403);
    assert.deepEqual(await priceAt(plan, Date.now()), [10000]);
    const finance = await staffSession("finance");
    assert.equal((await call("GET", undefined, "", finance.cookie)).status, 200);
  });

  await t.test("invalid names, prices, periods and billing are refused without a trace", async () => {
    const before = await db.plan.count();
    for (const bad of [
      { name: " " }, { name: "x".repeat(121) }, { originalMinor: 0 }, { originalMinor: -1 }, { originalMinor: 10.5 },
      { originalMinor: 2 ** 31 }, { originalMinor: undefined, original: 1e9, amountMinor: 100 },
      { originalMinor: 1, discountPercent: 99.99 }, { discountPercent: 100 }, { discountPercent: -1 },
      { amountMinor: 10001 }, { amountMinor: 0 }, { durationDays: 0 }, { durationDays: 1.5 }, { durationDays: 36501 },
      { billingMethods: [] }, { billingMethods: ["PREPAID", "PREPAID"] }, { billingMethods: ["CASH"] },
      { name: always.name.toUpperCase() }, { planId: randomUUID(), version: 1 },
      { publishedAt: inHours(2), retiredAt: inHours(1) },
    ]) assert.equal((await call("POST", terms(bad))).status, 400, JSON.stringify(bad));
    assert.equal(await db.plan.count(), before);
  });

  await t.test("two editors cannot both save, and published prices cannot be rewritten", async () => {
    const plan = await create();
    const saves = await Promise.all([
      call("PATCH", { ...plan, originalMinor: 20000 }), call("PATCH", { ...plan, originalMinor: 30000 }),
    ]);
    assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await db.planVersion.count({ where: { planId: plan.planId } }), 2);
    const { db: app } = await import("@matka/database");
    const [offer] = await db.offer.findMany({ where: { planId: plan.planId } });
    await assert.rejects(app.offer.update({ where: { id: offer.id }, data: { amountMinor: 1 } }));
    await assert.rejects(app.planVersion.updateMany({ where: { planId: plan.planId }, data: { name: "Changed" } }));
    await assert.rejects(app.offer.delete({ where: { id: offer.id } }));
  });

  await t.test("archive hides a plan and restore brings it back, with an audit record", async () => {
    const plan = await create({ hot: true });
    assert.equal((await call("PATCH", { archived: true, version: 0 }, `/${plan.planId}`)).status, 409);
    assert.equal((await call("PATCH", { archived: true, version: plan.version }, `/${plan.planId}`)).status, 200);
    assert.ok(!(await viewerPlans()).some((item) => item.planId === plan.planId));
    assert.equal((await staffPlans()).find((item) => item.planId === plan.planId).hot, false);
    assert.equal((await call("PATCH", { archived: false, version: plan.version }, `/${plan.planId}`)).status, 200);
    assert.ok((await viewerPlans()).some((item) => item.planId === plan.planId));
    assert.deepEqual(
      (await db.staffAuditRecord.findMany({ where: { actorStaffId: staffId, resourceId: plan.planId }, orderBy: { createdAt: "asc" } }))
        .map((row) => row.action), ["plans.create", "plans.archive", "plans.restore"]);
  });

  await t.test("viewers see plans in the order staff set, even when positions tie", async () => {
    const plans = [];
    for (let i = 0; i < 6; i++) plans.push(await create());
    const mine = (items) => [...new Set(items.map((item) => item.planId))].filter((id) => plans.some((p) => p.planId === id));
    const order = plans.map((p) => p.planId).reverse();
    assert.equal((await call("POST", { order })).status, 200);
    assert.deepEqual(mine(await viewerPlans()), order);
    assert.equal((await call("POST", { order: [order[0], order[0]] })).status, 400);
    assert.equal((await call("POST", { order: [randomUUID()] })).status, 400);
    // Restoring an archived plan can give two plans the same position.
    await db.plan.updateMany({ where: { id: { in: order } }, data: { displayOrder: 3 } });
    assert.deepEqual(mine(await viewerPlans()), mine((await staffPlans()).filter((p) => !p.archived)));
  });

  await t.test("a scheduled price can move earlier, later or be dropped", async () => {
    let plan = await create();
    plan = await edit(plan, { originalMinor: 5000, publishedAt: inHours(10) });
    assert.deepEqual(await priceAt(plan, inHours(9)), [10000]);
    assert.deepEqual(await priceAt(plan, inHours(11)), [5000]);

    plan = await edit(plan, { originalMinor: 6000, publishedAt: inHours(20) });
    assert.deepEqual(await priceAt(plan, inHours(11)), [10000], "the replaced schedule must not go live");
    assert.deepEqual(await priceAt(plan, inHours(21)), [6000]);

    plan = await edit(plan, { publishedAt: inHours(5) });
    assert.deepEqual(await priceAt(plan, inHours(4)), [10000]);
    assert.deepEqual(await priceAt(plan, inHours(6)), [6000]);
    assert.deepEqual(await priceAt(plan, inHours(21)), [6000]);

    plan = await edit(plan, { originalMinor: 7000, publishedAt: undefined });
    for (const at of [1, 6, 21]) assert.deepEqual(await priceAt(plan, inHours(at)), [7000]);
  });

  await t.test("moving a later price does not extend an offer past its own end", async () => {
    let plan = await create({ retiredAt: inHours(15) });
    plan = await edit(plan, { originalMinor: 5000, publishedAt: inHours(10), retiredAt: null });
    plan = await edit(plan, { publishedAt: inHours(20) });
    assert.deepEqual(await priceAt(plan, inHours(14)), [10000]);
    assert.deepEqual(await priceAt(plan, inHours(16)), []);
    assert.deepEqual(await priceAt(plan, inHours(21)), [5000]);
  });

  await t.test("simultaneous saves leave one Hot Plan", async () => {
    const saves = await Promise.all([1, 2, 3].map(() => call("POST", terms({ hot: true, billingMethods: ["PREPAID", "RECURRING"] }))));
    assert.deepEqual(saves.map((r) => r.status), [201, 201, 201]);
    assert.equal((await staffPlans()).filter((item) => item.hot).length, 1);
    assert.equal((await viewerPlans()).filter((item) => item.hot).length, 1);
  });

  await t.test("a database failure is reported as unavailable, not as a bad plan", async () => {
    const plan = await create();
    const latest = await db.planVersion.count();
    await db.$executeRaw`ALTER TABLE "StaffAuditRecord" ADD CONSTRAINT "test_plan_failure" CHECK (action NOT LIKE 'plans.%') NOT VALID`;
    try {
      for (const response of [
        await call("POST", terms()), await call("PATCH", plan), await call("POST", { order: [plan.planId] }),
        await call("PATCH", { archived: true }, `/${plan.planId}`),
      ]) {
        assert.equal(response.status, 503);
        assert.equal((await response.json()).error.code, "UNAVAILABLE");
      }
    } finally {
      await db.$executeRaw`ALTER TABLE "StaffAuditRecord" DROP CONSTRAINT "test_plan_failure"`;
    }
    assert.equal(await db.planVersion.count(), latest);
  });

  await t.test("the last available plan cannot be archived or ended", async () => {
    const others = (await db.plan.findMany({ where: { archivedAt: null, id: { not: always.planId } }, select: { id: true } })).map((p) => p.id);
    await db.plan.updateMany({ where: { id: { in: others } }, data: { archivedAt: new Date() } });
    try {
      assert.equal((await call("PATCH", { archived: true }, `/${always.planId}`)).status, 400);
      assert.equal((await call("DELETE", undefined, `/${always.planId}`)).status, 400);
      assert.equal((await call("PATCH", { ...always, retiredAt: inHours(1) })).status, 400);
      assert.ok((await viewerPlans()).some((item) => item.planId === always.planId));
    } finally {
      await db.plan.updateMany({ where: { id: { in: others } }, data: { archivedAt: null } });
    }
  });
});
