import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffServer } from "./test-server.mjs";

const day = 86400000;
const secret = "race-test-secret";
process.env.MATKA_ENV = "development";
process.env.MATKA_TEST_PAYMENT_SECRET = secret;
process.env.MATKA_MAX_PREPAID_DAYS = "50";

const statuses = (results) => results.map((result) => result.status).sort();

// Holds the account's purchase lock until every request is waiting for it, so they really compete.
// The app has five database connections, so send no more than that.
function together(accountId, requests) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${accountId}, 2))`;
    const sent = requests.map((request) => request());
    for (let tries = 0; ; tries++) {
      const [{ waiting }] = await tx.$queryRaw`
        SELECT count(*)::int AS waiting FROM pg_locks, hashtextextended(${accountId}, 2) AS key
        WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
          AND classid::bigint = (key >> 32) & 4294967295 AND objid::bigint = key & 4294967295`;
      // Wrapped, because awaiting the replies here would wait for them with the lock still held.
      if (waiting === requests.length) return { sent };
      assert.ok(tries < 100, `${waiting} of ${requests.length} requests waited for the purchase lock`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }).then(({ sent }) => Promise.all(sent));
}

test("simultaneous purchases reserve once and never add access twice", async (t) => {
  const { base, cookie: staffCookie } = await staffServer(t);
  t.after(() => {
    delete process.env.MATKA_MAX_PREPAID_DAYS;
  });

  async function offer(durationDays, billingMethod = "PREPAID") {
    const plan = await db.plan.create({ data: { code: `race-${randomUUID()}` } });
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
  const week = await offer(7);
  const recurring = await offer(30, "RECURRING");

  // A viewer signed in on two devices, with this many days already paid for.
  async function viewer(daysLeft = 0) {
    const account = await db.account.create({ data: {} });
    const cookies = [];
    for (const deviceLabel of ["phone", "laptop"]) {
      const token = randomBytes(32).toString("base64url");
      cookies.push(`__Host-matka=${token}`);
      await db.deviceSession.create({
        data: {
          accountId: account.id, deviceLabel, tokenDigest: createHash("sha256").update(token).digest("hex"),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
    }
    const grant = daysLeft && await db.accessGrant.create({
      data: {
        accountId: account.id, reason: "MANUAL", startsAt: new Date(Date.now() - day),
        endsAt: new Date(Date.now() + daysLeft * day - 60000),
      },
    });
    const post = (path, data, device = 0) =>
      fetch(`${base}/api/v1/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies[device] },
        body: JSON.stringify(data),
      });
    const { declarationId } = await (await post("age-declarations", { copyVersion: "age-v1", declared: true })).json();
    return {
      id: account.id,
      grant,
      grants: () => db.accessGrant.findMany({ where: { accountId: account.id }, orderBy: { endsAt: "asc" } }),
      order: (input, device) => post("orders", input, device),
      async quoted(offerId) {
        const quote = await post("quotes", { offerId });
        assert.equal(quote.status, 201);
        const { quoteId } = await quote.json();
        return { offerId, quoteId, ageDeclarationId: declarationId, requestKey: randomUUID() };
      },
      async listed(offerId) {
        const response = await fetch(`${base}/api/v1/plans?limit=100`, { headers: { Cookie: cookies[0] } });
        const { items } = await response.json();
        const { eligible, eligibleFrom } = items.find((item) => item.offerVersion === offerId);
        return { eligible, eligibleFrom };
      },
    };
  }

  const event = ({ orderId, attemptId }, change) => ({
    orderId, attemptId, eventId: randomUUID(), amountMinor: 9900, currency: "INR", success: true, ...change,
  });
  const notify = (data) =>
    fetch(`${base}/api/v1/payments/simulated/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Test-Payment-Secret": secret },
      body: JSON.stringify(data),
    });
  const place = async (person, offerId) => {
    const response = await person.order(await person.quoted(offerId));
    assert.equal(response.status, 201);
    return response.json();
  };

  await t.test("different packs bought at once from two devices reserve one", async () => {
    const person = await viewer();
    const inputs = [];
    for (const id of [month, week, recurring, month]) inputs.push(await person.quoted(id));
    const results = await together(person.id, inputs.map((input, i) => () => person.order(input, i % 2)));
    assert.deepEqual(statuses(results), [201, 400, 400, 400]);
    assert.equal(await db.order.count({ where: { accountId: person.id } }), 1);
    assert.equal(await db.paymentAttempt.count({ where: { order: { accountId: person.id } } }), 1);
  });

  await t.test("two purchases that fit the cap alone cannot pass it together", async () => {
    const person = await viewer(20);
    const inputs = [await person.quoted(month), await person.quoted(month)];
    const first = await (await person.order(inputs[0])).json();
    // The second order races the payment that uses up the remaining days.
    const [paid, late] = await together(person.id, [
      () => notify(event(first)),
      () => person.order(inputs[1], 1),
    ]);
    assert.equal(paid.status, 200);
    assert.equal(late.status, 400);
    assert.equal((await person.order(inputs[1], 1)).status, 400);
    const ends = (await person.grants()).map((grant) => grant.endsAt.getTime());
    assert.deepEqual(ends, [person.grant.endsAt.getTime(), person.grant.endsAt.getTime() + 30 * day]);
    assert.equal(await db.order.count({ where: { accountId: person.id } }), 1);
  });

  await t.test("a refused pack can be bought from the date shown, and no earlier", async (t) => {
    const person = await viewer(20);
    const ends = person.grant.endsAt.getTime();
    process.env.MATKA_MAX_PREPAID_DAYS = "49";
    t.after(() => {
      process.env.MATKA_MAX_PREPAID_DAYS = "50";
    });
    const { eligible, eligibleFrom } = await person.listed(month);
    assert.equal(eligible, false);
    assert.equal(Date.parse(eligibleFrom), ends - 19 * day);
    // Moving the paid time back stands in for waiting.
    const waitUntil = (time) =>
      db.accessGrant.update({
        where: { id: person.grant.id }, data: { endsAt: new Date(Date.now() + ends - time) },
      });
    await waitUntil(Date.parse(eligibleFrom) - 60000);
    assert.equal((await person.listed(month)).eligible, false);
    await waitUntil(Date.parse(eligibleFrom));
    assert.deepEqual(await person.listed(month), { eligible: true, eligibleFrom: null });
    await place(person, month);
  });

  await t.test("repeated and simultaneous payment messages add access once", async () => {
    for (const offerId of [month, recurring]) {
      const person = await viewer();
      const order = await place(person, offerId);
      const events = [event(order), event(order)];
      const results = await together(
        person.id,
        [...events, ...events].map((data) => () => notify(data)),
      );
      assert.deepEqual(statuses(results), Array(4).fill(200));
      const bodies = await Promise.all(results.map((result) => result.json()));
      assert.equal(bodies.filter((body) => !body.duplicate).length, 1);
      assert.equal(new Set(bodies.map((body) => body.paidThrough)).size, 1);
      assert.equal((await person.grants()).length, 1);
      assert.equal(await db.job.count({ where: { topic: "receipt", key: `order:${order.orderId}` } }), 1);
      const subscriptions = await db.subscription.count({ where: { accountId: person.id } });
      assert.equal(subscriptions, offerId === recurring ? 1 : 0);
    }
  });

  await t.test("one payment message cannot pay for two accounts", async () => {
    const people = [await viewer(), await viewer()];
    const orders = [await place(people[0], month), await place(people[1], month)];
    const eventId = randomUUID();
    const results = await Promise.all(orders.map((order) => notify(event(order, { eventId }))));
    assert.deepEqual(statuses(results), [200, 400]);
    const grants = await Promise.all(people.map((person) => person.grants()));
    assert.equal(grants.flat().length, 1);
  });

  await t.test("contradictory payment messages always settle as paid", async () => {
    const person = await viewer();
    const order = await place(person, month);
    const [paid, failed] = await together(
      person.id,
      [true, false].map((success) => () => notify(event(order, { success }))),
    );
    assert.equal(paid.status, 200);
    // A failure that comes second is refused. One that comes first is overtaken by the payment.
    assert.ok([200, 400].includes(failed.status));
    const { status } = await db.order.findUniqueOrThrow({ where: { id: order.orderId } });
    assert.equal(status, "PAID");
    assert.equal((await person.grants()).length, 1);
  });

  const settle = async (order, change) => {
    const response = await notify(event(order, change));
    return { code: response.status, ...await response.json() };
  };
  const subscriptions = (person) => db.subscription.findMany({ where: { accountId: person.id } });

  await t.test("a payment confirmed after a failure still gives access, once", async () => {
    for (const offerId of [month, recurring]) {
      const person = await viewer(5);
      // Auto-renew cannot be bought while time is left, so let that viewer start with none.
      if (offerId === recurring) await db.accessGrant.update({ where: { id: person.grant.id }, data: { endsAt: new Date() } });
      const order = await place(person, offerId);
      const failure = event(order, { success: false });
      assert.equal((await (await notify(failure)).json()).status, "FAILED");
      assert.equal((await person.grants()).length, 1);

      // Neither the failed message changed to say paid, nor another amount, may settle it.
      assert.equal((await notify({ ...failure, success: true })).status, 400);
      assert.equal((await settle(order, { amountMinor: 1 })).code, 400);
      assert.equal((await person.grants()).length, 1);

      const success = event(order);
      const results = await together(person.id, [success, success, event(order)].map((data) => () => notify(data)));
      assert.deepEqual(statuses(results), [200, 200, 200]);
      const grants = await person.grants();
      assert.equal(grants.length, 2);
      assert.equal(grants[1].endsAt - grants[1].startsAt, 30 * day);
      if (offerId === month) assert.equal(grants[1].startsAt.getTime(), person.grant.endsAt.getTime());
      const saved = await db.order.findUniqueOrThrow({ where: { id: order.orderId }, include: { paymentAttempts: true } });
      assert.equal(saved.status, "PAID");
      assert.ok(saved.paidAt);
      assert.deepEqual(saved.paymentAttempts.map((attempt) => attempt.status), ["SUCCEEDED"]);
      assert.equal(await db.job.count({ where: { topic: "receipt", key: `order:${order.orderId}` } }), 1);
      assert.equal((await subscriptions(person)).length, offerId === recurring ? 1 : 0);

      // The old failure arriving again takes nothing away.
      assert.equal((await notify(failure)).status, 400);
      assert.equal((await person.grants()).length, 2);
      assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.orderId } })).status, "PAID");
    }
  });

  await t.test("a late payment counts even if the viewer has bought again since", async () => {
    // Paid twice, so both packs are honoured even past the cap.
    const person = await viewer();
    const first = await place(person, month);
    await settle(first, { success: false });
    const second = await place(person, month);
    assert.equal((await settle(second)).status, "PAID");
    assert.equal((await settle(first)).status, "PAID");
    const [one, two] = await person.grants();
    assert.equal(two.startsAt.getTime(), one.endsAt.getTime());
    assert.equal(two.endsAt - one.startsAt, 60 * day);

    // An order still waiting for payment is left alone and can still be paid.
    const waiting = await viewer();
    const early = await place(waiting, week);
    await settle(early, { success: false });
    const later = await place(waiting, week);
    assert.equal((await settle(early)).status, "PAID");
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: later.orderId } })).status, "PENDING");
    assert.equal((await settle(later)).status, "PAID");
    assert.equal((await waiting.grants()).length, 2);
  });

  await t.test("two paid auto-renew orders add both periods but renew only once", async () => {
    for (const lateFirst of [true, false]) {
      const person = await viewer();
      const first = await place(person, recurring);
      await settle(first, { success: false });
      const second = await place(person, recurring);
      for (const order of lateFirst ? [first, second] : [second, first]) assert.equal((await settle(order)).status, "PAID");
      assert.equal((await person.grants()).length, 2);
      assert.equal((await subscriptions(person)).filter(({ status }) => status === "ACTIVE").length, 1);
    }
  });

  await t.test("a purchase and a staff extension at once cannot both use the same days", async () => {
    const person = await viewer(20);
    const input = await person.quoted(month);
    const extend = () =>
      fetch(`${base}/api/v1/admin/subscribers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: staffCookie, Origin: base },
        body: JSON.stringify({
          accountId: person.id, action: "extend", days: 1, reason: "Race test", requestKey: randomUUID(),
        }),
      });
    const [order, extension] = await together(person.id, [() => person.order(input), extend]);
    // Whichever is first wins. The extension leaves 21 days, so 30 more would pass the cap.
    assert.ok([201, 400].includes(order.status));
    assert.equal(extension.status, order.status === 201 ? 409 : 200);
    assert.equal((await person.grants()).length, order.status === 201 ? 1 : 2);
  });
});
