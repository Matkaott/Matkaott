import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

test("subscriber journey survives refresh, failure and retry, then clears expired access", {
  timeout: 90000,
}, async (t) => {
  assert.equal(process.env.MATKA_ENV, "development");
  const secret = randomUUID();
  process.env.MATKA_TEST_PAYMENT_SECRET = secret;
  process.env.MATKA_MOCK_OTP = String(randomInt(100000, 1000000));
  const base = await webServer(t);
  const browser = await chromium.launch();
  const name = `Journey ${randomUUID().slice(0, 8)}`;
  const plan = await fixtureDb.plan.create({
    data: { code: randomUUID(), displayOrder: 0, versions: { create: { name, version: 1, terms: {} } } },
    include: { versions: true },
  });
  t.after(async () => {
    await browser.close();
    await fixtureDb.plan.update({ where: { id: plan.id }, data: { archivedAt: new Date() } });
    await fixtureDb.$disconnect();
  });
  await fixtureDb.offer.createMany({
    data: ["PREPAID", "RECURRING"].map((billingMethod) => ({
      planId: plan.id,
      planVersionId: plan.versions[0].id,
      market: "IN",
      currency: "INR",
      billingMethod,
      amountMinor: 7499,
      originalMinor: 9999,
      discountBps: 2500,
      durationDays: 30,
      terms: {},
      publishedAt: new Date(),
    })),
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.name));
  const button = (name) => page.getByRole("button", { name });
  const digits = String(randomInt(9000000000, 9999999999));
  await page.goto(base);
  process.env.MATKA_MOCK_SMS = "reject";
  await page.getByLabel("Mobile number").fill(`8${digits.slice(1)}`);
  await button("Watch now").click();
  const retry = button(/Try again in/);
  await retry.waitFor();
  assert.ok(await retry.isDisabled());
  assert.equal(await page.getByLabel("One-time code").count(), 0);
  delete process.env.MATKA_MOCK_SMS;
  await page.getByLabel("Mobile number").fill(digits);
  await button("Watch now").click();
  const input = page.getByLabel("One-time code");
  await input.waitFor();
  assert.ok(!(await page.locator("body").innerText()).includes(digits));
  await input.fill(process.env.MATKA_MOCK_OTP);
  await button("Continue").click();

  async function checkout(mode = "Prepaid") {
    const card = button(new RegExp(`${name}.*${mode}`, "i"));
    await card.click();
    const prices = await card.innerText();
    assert.match(prices, /99[.]99/);
    assert.match(prices, /74[.]99/);
    assert.match(prices, /25% off/i);
    await button("Continue").click();
    const dates = await page.locator(".matkaCheckoutDates").innerText();
    assert.match(dates, /Estimated access through/);
    assert.equal(dates.includes("Next simulated charge"), mode === "Auto-renew");
    assert.match(await page.locator(".matkaCheckoutSavings").innerText(), /save .*25/i);
    const confirm = page.getByRole("checkbox");
    assert.equal(await confirm.isChecked(), false);
    assert.ok(await button("Simulate payment").isDisabled());
    await confirm.check();
    const response = page.waitForResponse(
      (r) => r.url() === `${base}/api/v1/orders` && r.request().method() === "POST",
    );
    await button("Simulate payment").click();
    const result = await response;
    assert.equal(result.status(), 201);
    const order = await result.json();
    await page.getByText("Payment in progress").waitFor();
    return order;
  }
  async function notify({ orderId, attemptId, amountMinor, currency }, success) {
    const response = await fetch(`${base}/api/v1/payments/simulated/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Test-Payment-Secret": secret },
      body: JSON.stringify({ orderId, attemptId, eventId: randomUUID(), amountMinor, currency, success }),
    });
    assert.equal(response.status, 200);
  }
  const first = await checkout();
  await page.reload();
  await page.getByText(first.orderId.slice(0, 8).toUpperCase()).waitFor();
  assert.equal(await fixtureDb.order.count({ where: { planId: plan.id } }), 1);
  await notify(first, false);
  await button("Retry payment").click();
  const second = await checkout("Auto-renew");
  assert.notEqual(first.orderId, second.orderId);
  await notify(second, true);
  await page.getByText("Payment confirmed").waitFor();
  await button("Open Matka home").click();
  await page.getByRole("navigation", { name: "Discovery" }).waitFor();
  await page.reload();
  await button("Account").click();
  await page.getByText("Manage your devices").waitFor();
  const { accountId } = await fixtureDb.order.findUniqueOrThrow({ where: { id: second.orderId } });
  assert.equal(await fixtureDb.accessGrant.count({ where: { accountId } }), 1);
  await fixtureDb.deviceSession.updateMany({
    where: { accountId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByLabel("Mobile number").waitFor();
  assert.equal(await page.getByLabel("Mobile number").inputValue(), "");
  assert.equal(await page.getByRole("navigation", { name: "Discovery" }).count(), 0);
  await page.reload();
  await page.getByLabel("Mobile number").waitFor();
  assert.deepEqual(errors, []);
  await t.test("enforces device replacement and rejects stale checkout offers", async (scenario) => {
    process.env.MATKA_MOCK_OTP = String(randomInt(100000, 1000000));
    const [prepaid, recurring] = await Promise.all([
      fixtureDb.offer.findFirstOrThrow({ where: { planId: plan.id, billingMethod: "PREPAID" } }),
      fixtureDb.offer.findFirstOrThrow({ where: { planId: plan.id, billingMethod: "RECURRING" } }),
    ]);
    const phone = `8${String(randomInt(100000000, 999999999))}`;
    const contexts = await Promise.all([
      browser.newContext({ viewport: { width: 390, height: 844 } }),
      browser.newContext({ viewport: { width: 390, height: 844 } }),
      browser.newContext({ viewport: { width: 390, height: 844 } }),
    ]);
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    for (const page of pages) page.setDefaultTimeout(12000);
    scenario.after(async () => {
      await Promise.all(contexts.map((context) => context.close()));
    });

    async function unlockOtpCooldown() {
      await fixtureDb.loginChallenge.updateMany({
        where: { phone: `+91${phone}` },
        // Keep createdAt < retryAt valid while removing this disposable phone's
        // challenges from the rolling 15-minute window.
        data: { createdAt: new Date(Date.now() - 16 * 60_000) },
      });
    }
    async function signIn(page) {
      const button = (label) => page.getByRole("button", { name: label });
      await page.goto(base);
      await page.getByLabel("Mobile number").fill(phone);
      await button("Watch now").click();
      await page.getByLabel("One-time code").waitFor();
      await page.getByLabel("One-time code").fill(process.env.MATKA_MOCK_OTP);
      await button("Continue").click();
    }

    await signIn(pages[0]);
    await pages[0].getByText("Pick a plan. Press play.").waitFor();
    await unlockOtpCooldown();
    await signIn(pages[1]);
    await pages[1].getByText("Pick a plan. Press play.").waitFor();

    const account = await fixtureDb.account.findUniqueOrThrow({ where: { phone: `+91${phone}` } });
    assert.equal(await fixtureDb.deviceSession.count({ where: { accountId: account.id, revokedAt: null } }), 2);

    await unlockOtpCooldown();
    await signIn(pages[2]);
    const thirdButton = (label) => pages[2].getByRole("button", { name: label });
    await pages[2].getByText("Make room for").waitFor();
    assert.equal(await pages[2].getByRole("radio").count(), 2);
    assert.ok(await thirdButton("Continue").isDisabled());
    await pages[2].getByRole("radio").first().check();
    await thirdButton("Continue").click();
    await pages[2].getByText("Pick a plan. Press play.").waitFor();

    const sessions = await fixtureDb.deviceSession.findMany({
      where: { accountId: account.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(sessions.length, 3);
    assert.equal(sessions.filter((session) => session.revokedAt).length, 1);
    assert.equal(await fixtureDb.deviceSession.count({ where: { accountId: account.id, revokedAt: null } }), 2);
    await pages[0].evaluate(() => window.dispatchEvent(new Event("focus")));
    await pages[0].getByLabel("Mobile number").waitFor();

    let orders = 0;
    pages[2].on("request", request => {
      if (request.url() === `${base}/api/v1/orders` && request.method() === "POST") orders++;
    });

    async function rejectStaleOffer(mode, id, data) {
      await thirdButton(new RegExp(`${name}.*${mode}`, "i")).click();
      await thirdButton("Continue").click();
      await pages[2].getByText("Ready when you are.").waitFor();
      await fixtureDb.offer.update({ where: { id }, data });
      await pages[2].getByRole("checkbox").check();
      await thirdButton("Simulate payment").click();
      await pages[2].getByText("Please review the current plans before trying again.", { exact: true }).waitFor();
      await pages[2].getByText("Pick a plan. Press play.").waitFor();
      assert.equal(orders, 0);
      assert.equal(await fixtureDb.order.count({ where: { accountId: account.id } }), 0);
    }

    await rejectStaleOffer("Prepaid", prepaid.id, { amountMinor: 6499 });
    await rejectStaleOffer("Auto-renew", recurring.id, { retiredAt: new Date() });
  });
});
