import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

const day = 86400000;
const fromNow = (days) => new Date(Date.now() + days * day);

test("subscriber lookup, support actions and manual access", async (t) => {
  const { base, cookie, staffId } = await staffServer(t);
  const get = (query, auth = cookie) => fetch(`${base}/api/v1/admin/subscribers?${new URLSearchParams(query)}`, { headers: { cookie: auth } });
  const act = (body, auth = cookie) => fetch(`${base}/api/v1/admin/subscribers`, {
    method: "POST", headers: { cookie: auth, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const reason = "Checked with the caller";

  // Each permission on its own, so one never stands in for another.
  async function staffWith(...keys) {
    const staff = await staffSession("content");
    await db.staffRoleGrant.deleteMany({ where: { staffId: staff.staffId } });
    for (const key of keys)
      await db.staffPermissionGrant.create({ data: { staff: { connect: { id: staff.staffId } }, permission: { connect: { key } } } });
    const { authzVersion } = await db.staffIdentity.findUniqueOrThrow({ where: { id: staff.staffId } });
    await db.staffSession.updateMany({ where: { staffId: staff.staffId }, data: { authzVersion, revokedAt: null } });
    return staff;
  }
  async function account(grants = []) {
    const token = randomBytes(32).toString("base64url");
    const row = await db.account.create({ data: {
      phone: `+916${randomInt(100000000, 999999999)}`, supportName: `Caller ${randomUUID()}`,
      sessions: { create: {
        tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome · Android", expiresAt: fromNow(1),
      } },
      grants: { create: grants.map(([reason, from, to]) => ({ reason, startsAt: fromNow(from), endsAt: fromNow(to) })) },
    }, include: { sessions: true } });
    return { ...row, viewer: `__Host-matka=${token}` };
  }
  const audits = (accountId, actor = staffId) => db.staffAuditRecord.findMany({
    where: { resourceId: accountId, actorStaffId: actor }, orderBy: { createdAt: "asc" },
  });
  const granted = (accountId) => db.accessGrant.count({ where: { accountId } });

  await t.test("lookup masks numbers and shows paid, complimentary, inactive and suspended", async () => {
    const paid = await account([["PURCHASE", -1, 9]]);
    const free = await account([["MANUAL", -1, 9]]);
    const lapsed = await account([["PURCHASE", -9, -1]]);
    const stacked = await account([["MANUAL", -1, 5], ["PURCHASE", 5, 35]]);
    for (const [row, status, end] of [[paid, "Paid", 9], [free, "Complimentary", 9], [lapsed, "Inactive"], [stacked, "Complimentary", 35]]) {
      for (const q of [row.id, row.supportName.toUpperCase()]) {
        const response = await get({ q });
        assert.equal(response.headers.get("cache-control"), "no-store");
        const text = await response.text();
        assert.ok(!text.includes(row.phone) && !text.includes(row.phone.slice(3)) && !text.includes(row.sessions[0].tokenDigest));
        const [item, ...rest] = JSON.parse(text).items;
        assert.equal(rest.length, 0);
        assert.equal(item.status, status);
        assert.equal(item.phone, `•••• ${row.phone.slice(-4)}`);
        assert.equal(item.through ? Math.round((new Date(item.through) - Date.now()) / day) : undefined, end);
      }
      const matches = [];
      for (const filter of ["Paid", "Complimentary", "Inactive"])
        if ((await (await get({ q: row.id, status: filter })).json()).items.length) matches.push(filter);
      assert.deepEqual(matches, [status]);
    }
    assert.ok((await (await get({ q: paid.phone.slice(-4) })).json()).items.some((item) => item.id === paid.id));
    for (const q of [paid.phone, paid.phone.slice(-6)]) assert.equal((await (await get({ q })).json()).items.length, 0);
    assert.equal((await get({ q: "x".repeat(81) })).status, 400);
  });

  await t.test("every permission is checked on its own", async () => {
    const row = await account([["PURCHASE", -1, 9]]);
    const actions = {
      edit: { action: "edit", name: "New" }, suspend: { action: "suspend" }, reactivate: { action: "reactivate" },
      sessions: { action: "revoke", deviceId: row.sessions[0].id },
      grant: { action: "grant", days: 1, requestKey: randomUUID() }, extend: { action: "extend", days: 1, requestKey: randomUUID() },
    };
    for (const held of ["read", "edit", "suspend", "sessions", "grant", "extend"]) {
      const staff = await staffWith("subscriber.read", ...(held === "read" ? [] : [`subscriber.${held}`]));
      const refused = Object.entries(actions).filter(([key]) => key !== held && !(held === "suspend" && key === "reactivate"));
      for (const [, body] of refused) assert.equal((await act({ accountId: row.id, reason, ...body }, staff.cookie)).status, 403);
      assert.equal(await db.staffAuditRecord.count({ where: { actorStaffId: staff.staffId, outcome: "DENIED" } }), refused.length);
      const [item] = (await (await get({ q: row.id }, staff.cookie)).json()).items;
      assert.equal(Boolean(item.devices), held === "sessions", "devices need the sessions permission");
    }
    const blind = await staffWith("subscriber.edit");
    assert.equal((await act({ accountId: row.id, reason, ...actions.edit }, blind.cookie)).status, 403);
    assert.equal((await get({}, blind.cookie)).status, 403);
    assert.equal((await get({}, (await staffSession("finance")).cookie)).status, 403);
    assert.equal((await get({}, "")).status, 403);
    const after = await db.account.findUniqueOrThrow({ where: { id: row.id }, include: { sessions: true } });
    assert.deepEqual([after.supportName, after.suspendedAt, after.sessions[0].revokedAt], [row.supportName, null, null]);
    assert.equal(await granted(row.id), 1);
  });

  await t.test("changes need a reason, take effect at once and are recorded without personal details", async () => {
    const row = await account([["PURCHASE", -1, 9]]);
    const session = async (viewer) => (await fetch(`${base}/api/v1/session`, { headers: { cookie: viewer } })).status;
    for (const body of [{ action: "suspend" }, { action: "suspend", reason: "  a " }, { action: "suspend", reason: "x".repeat(181) },
      { action: "edit", reason, name: "" }, { action: "revoke", reason }, { action: "delete", reason }, { action: "suspend", reason, extra: 1 }])
      assert.equal((await act({ accountId: row.id, ...body })).status, 400);
    assert.equal((await audits(row.id)).length, 0);

    assert.equal((await act({ accountId: row.id, reason, action: "edit", name: "Private Name" })).status, 200);
    assert.equal(await session(row.viewer), 200);
    assert.equal((await act({ accountId: row.id, reason, action: "revoke", deviceId: row.sessions[0].id })).status, 200);
    assert.equal(await session(row.viewer), 403);
    assert.equal((await act({ accountId: row.id, reason, action: "revoke", deviceId: row.sessions[0].id })).status, 409);
    const other = await account();
    assert.equal((await act({ accountId: row.id, reason, action: "revoke", deviceId: other.sessions[0].id })).status, 409);
    assert.equal(await session(other.viewer), 200);

    assert.equal((await act({ accountId: other.id, reason, action: "suspend" })).status, 200);
    assert.equal(await session(other.viewer), 403);
    assert.equal((await (await get({ q: other.id, status: "Suspended" })).json()).items.length, 1);
    assert.equal((await act({ accountId: other.id, reason, action: "reactivate" })).status, 200);
    assert.equal(await session(other.viewer), 403, "a reactivated viewer signs in again");

    const records = await audits(row.id);
    assert.deepEqual(records.map((r) => [r.action, r.outcome]), [
      ["subscriber.edit", "SUCCESS"], ["subscriber.revoke", "SUCCESS"], ["subscriber.revoke", "DENIED"], ["subscriber.revoke", "DENIED"],
    ]);
    assert.ok(records.every((r) => r.reason === reason));
    assert.ok(!JSON.stringify(records).includes("Private Name") && !JSON.stringify(records).includes(row.phone));
    assert.equal((await act({ accountId: randomUUID(), reason, action: "suspend" })).status, 403);
  });

  await t.test("manual access adds to what is left, records before and after, and counts once", async () => {
    const row = await account([["PURCHASE", -1, 9]]);
    const before = fromNow(9);
    const body = { accountId: row.id, reason, action: "extend", days: 10, requestKey: randomUUID() };
    assert.equal((await act({ ...body, action: "grant" })).status, 409, "someone with access is extended, not granted");
    const replies = await Promise.all([act(body), act(body), act(body)]);
    assert.deepEqual(replies.map((r) => r.status), [200, 200, 200]);
    assert.equal(await granted(row.id), 2);
    const [record] = (await audits(row.id)).filter((r) => r.outcome === "SUCCESS");
    assert.ok(Math.abs(new Date(record.metadata.before) - before) < 60000);
    assert.equal(new Date(record.metadata.after) - new Date(record.metadata.before), 10 * day);
    assert.equal(record.reason, reason);
    assert.equal((await db.accessGrant.findFirstOrThrow({ where: { accountId: row.id }, orderBy: { endsAt: "desc" } })).reason, "MANUAL");

    const fresh = await account();
    const grant = { accountId: fresh.id, reason, action: "grant", days: 7 };
    assert.equal((await act({ ...grant, action: "extend", requestKey: randomUUID() })).status, 409);
    const race = await Promise.all([act({ ...grant, requestKey: randomUUID() }), act({ ...grant, requestKey: randomUUID() })]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await granted(fresh.id), 1);
    for (const days of [0, 366, 1.5]) assert.equal((await act({ ...grant, days, requestKey: randomUUID() })).status, 400);
  });

  await t.test("a renewal or unfinished payment blocks manual access until it is settled", async () => {
    const plan = await db.plan.create({ data: { code: `support-${randomUUID()}` } });
    const version = await db.planVersion.create({ data: { planId: plan.id, version: 1, name: "Support", terms: {} } });
    const offer = await db.offer.create({ data: {
      planId: plan.id, planVersionId: version.id, market: "IN", currency: "INR", amountMinor: 9900, durationDays: 30,
      billingMethod: "RECURRING", terms: {}, publishedAt: new Date(), retiredAt: new Date(),
    } });
    const row = await account([["PURCHASE", -1, 9]]);
    const quote = await db.priceQuote.create({ data: { accountId: row.id, offerId: offer.id, amountMinor: 9900, currency: "INR", expiresAt: fromNow(1) } });
    const declaration = await db.ageDeclaration.create({ data: { accountId: row.id, copyVersion: "age-v1", declared: true } });
    const order = await db.order.create({ data: {
      accountId: row.id, planId: plan.id, offerId: offer.id, quoteId: quote.id, ageDeclarationId: declaration.id, requestKey: randomUUID(),
      amountMinor: 9900, currency: "INR", durationDays: 30, billingMethod: "RECURRING", offerVersion: offer.id, acceptedTerms: {},
    } });
    const extend = async () => {
      const response = await act({ accountId: row.id, reason, action: "extend", days: 5, requestKey: randomUUID() });
      return [response.status, (await response.json()).message];
    };
    const blocked = [409, "Resolve renewal or pending payment first."];
    assert.deepEqual(await extend(), blocked, "unfinished payment");
    await db.order.update({ where: { id: order.id }, data: { status: "PAID" } });
    const subscription = await db.subscription.create({ data: {
      accountId: row.id, orderId: order.id, planVersionId: version.id, acceptedTerms: {}, status: "ACTIVE",
      startsAt: new Date(), currentPeriodEndsAt: fromNow(9),
    } });
    assert.equal((await (await get({ q: row.id })).json()).items[0].renewing, true);
    assert.deepEqual(await extend(), blocked, "automatic renewal");
    assert.equal(await granted(row.id), 1);
    assert.deepEqual((await audits(row.id)).map((r) => r.outcome), ["DENIED", "DENIED"]);
    await db.subscription.update({ where: { id: subscription.id }, data: { status: "CANCELED" } });
    assert.equal((await extend())[0], 200);
  });

  await t.test("a database failure changes nothing and is reported as unavailable", async () => {
    const row = await account();
    await db.$executeRaw`ALTER TABLE "StaffAuditRecord" ADD CONSTRAINT "test_support_failure" CHECK (action NOT LIKE 'subscriber.%') NOT VALID`;
    try {
      const response = await act({ accountId: row.id, reason, action: "suspend" });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error.code, "UNAVAILABLE");
    } finally {
      await db.$executeRaw`ALTER TABLE "StaffAuditRecord" DROP CONSTRAINT "test_support_failure"`;
    }
    assert.equal((await db.account.findUniqueOrThrow({ where: { id: row.id } })).suspendedAt, null);
  });
});
