import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffServer } from "./test-server.mjs";

// Staff change plans through the API while a viewer has the pricing page open.
test("plan changes reach a viewer who is choosing or paying", { timeout: 120000 }, async (t) => {
  assert.equal(process.env.MATKA_ENV, "development");
  const { base, cookie } = await staffServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const tag = randomUUID().slice(0, 8);
  // Only this test's plans are on sale, so their order and number are known.
  const others = (await db.plan.findMany({ where: { archivedAt: null }, select: { id: true } })).map(({ id }) => id);
  await db.plan.updateMany({ where: { id: { in: others } }, data: { archivedAt: new Date() } });
  t.after(() => db.plan.updateMany({ where: { id: { in: others } }, data: { archivedAt: null } }));
  t.after(() => db.plan.updateMany({ where: { versions: { some: { name: { endsWith: tag } } } }, data: { archivedAt: new Date() } }));

  const staff = async (method, body, path = "") => {
    const response = await fetch(`${base}/api/v1/admin/plans${path}`, {
      method, headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  const create = async (name, amount, extra) => {
    const plan = {
      name: `${name} ${tag}`, originalMinor: amount, durationDays: 30, billingMethods: ["PREPAID", "RECURRING"], hot: false, ...extra,
    };
    return { ...plan, ...await staff("POST", plan) };
  };
  const edit = async (plan, change) => Object.assign(plan, change, await staff("PATCH", { ...plan, ...change }));
  const archive = (plan, archived = true) => staff("PATCH", { archived, version: plan.version }, `/${plan.planId}`);

  const gold = await create("Gold", 20000, { hot: true });
  const silver = await create("Silver", 10000);

  async function viewer() {
    const token = randomBytes(32).toString("base64url");
    const account = await db.account.create({ data: {
      phone: `+918${randomInt(100000000, 999999999)}`,
      sessions: { create: {
        tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: new Date(Date.now() + 3600000),
      } },
    } });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies([{ name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(base);
    await page.getByText("Pick a plan. Press play.").waitFor();
    const card = (plan, mode) => page.getByRole("button", { name: new RegExp(`${plan.name}.*${mode}`) });
    const billing = (mode) => page.getByRole("group", { name: "Billing" }).getByRole("button", { name: mode });
    return {
      page, context, card, billing,
      bar: page.locator(".matkaStickyBar"),
      selected: page.locator(".matkaPlanCard.isSelected"),
      refresh: () => page.evaluate(() => window.dispatchEvent(new Event("focus"))),
      next: () => page.locator(".matkaStickyBar button").click(),
      orders: () => db.order.findMany({ where: { accountId: account.id } }),
    };
  }

  await t.test("cards and total refresh, and the choice survives reordering and a moved badge", async () => {
    const { card, billing, bar, selected, refresh, context, page } = await viewer();
    await selected.getByText(gold.name).waitFor();
    assert.equal(await card(gold, "Auto-renew").count(), 0);
    await page.getByText("One payment. No automatic renewal.").waitFor();
    // Changing how to pay keeps the same plan.
    await billing("Auto-renew").click();
    await selected.getByText(gold.name).waitFor();
    await page.getByText("Renews at ₹200 every 30 days.").waitFor();
    assert.equal(await card(gold, "Prepaid").count(), 0);
    await card(silver, "Auto-renew").click();
    await bar.getByText("₹100 / 30 days").waitFor();
    await edit(silver, { originalMinor: 9999, discountPercent: 12.5, hot: true });
    await staff("POST", { order: [silver.planId, gold.planId] });
    await refresh();
    await bar.getByText("₹87.49").waitFor();
    await selected.getByText("12.5% off · Save ₹12.50").waitFor();
    assert.match(await selected.innerText(), new RegExp(`${silver.name}[^]*Auto-renew`));
    assert.equal(await selected.count(), 1);
    assert.match(await page.locator(".matkaPlanCard").first().innerText(), new RegExp(silver.name));
    // One offer carries the badge, so it shows under one billing method only.
    const hot = page.locator(".matkaHot");
    const counts = [await hot.count()];
    await billing("Prepaid").click();
    await selected.getByText("Prepaid").waitFor();
    counts.push(await hot.count());
    assert.deepEqual(counts.sort(), [0, 1]);
    await context.close();
  });

  await t.test("a price changed before Continue is shown as changed, and the plan stays selected", async () => {
    const { card, bar, selected, next, page, context, orders } = await viewer();
    await card(gold, "Prepaid").click();
    await edit(gold, { originalMinor: 25000 });
    await next();
    await page.locator(".matkaPageError").getByText("This plan has changed. Check the new details, then continue.").waitFor();
    await bar.getByText("₹250").waitFor();
    assert.match(await selected.innerText(), new RegExp(gold.name));
    await next();
    await page.getByText("Ready when you are.").waitFor();
    assert.equal((await orders()).length, 0);
    await context.close();
  });

  await t.test("terms changed during checkout need a fresh confirmation, even at the same price", async () => {
    const { card, next, page, context, orders } = await viewer();
    for (const change of [{ originalMinor: 26000 }, { durationDays: 10 }]) {
      await card(gold, "Prepaid").click();
      await next();
      await page.getByRole("checkbox").check();
      await edit(gold, change);
      await next();
      await page.locator(".matkaPageError").waitFor();
      await page.getByText("Pick a plan. Press play.").waitFor();
      assert.equal((await orders()).length, 0);
    }
    await card(gold, "Prepaid").getByText("10 days").waitFor();
    await next();
    assert.equal(await page.getByRole("checkbox").isChecked(), false);
    assert.ok(await page.locator(".matkaStickyBar button").isDisabled());
    await page.getByRole("checkbox").check();
    await next();
    await page.getByText("We’re confirming your payment.").waitFor();
    const [order, ...rest] = await orders();
    assert.equal(rest.length, 0);
    assert.deepEqual([order.amountMinor, order.durationDays], [26000, 10]);
    // What was bought keeps its terms whatever happens to the plan.
    await edit(gold, { originalMinor: 99900 });
    assert.equal((await orders())[0].amountMinor, 26000);
    await context.close();
  });

  await t.test("an archived plan disappears, and paying for it is refused", async () => {
    const { card, bar, selected, refresh, next, page, context, orders } = await viewer();
    await card(gold, "Prepaid").click();
    await archive(gold);
    await refresh();
    await card(gold, "Prepaid").waitFor({ state: "detached" });
    await selected.getByText(silver.name).waitFor();
    await bar.getByText("₹87.49").waitFor();
    await archive(gold, false);
    await refresh();
    await card(gold, "Prepaid").click();
    await next();
    await page.getByRole("checkbox").check();
    await archive(gold);
    await next();
    await page.locator(".matkaPageError").waitFor();
    await page.getByText("Pick a plan. Press play.").waitFor();
    await card(gold, "Prepaid").waitFor({ state: "detached" });
    assert.equal((await orders()).length, 0);
    await archive(gold, false);
    await context.close();
  });

  await t.test("a failed refresh says so and does not blame the plan", async () => {
    const { card, next, page, context } = await viewer();
    await card(gold, "Prepaid").click();
    await page.route("**/api/v1/plans?*", (route) => route.fulfill({
      status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", retryAfterSeconds: 30 } }),
    }));
    await next();
    await page.locator(".matkaPageError").waitFor();
    assert.doesNotMatch(await page.locator(".matkaPageError").innerText(), /no longer available|has changed/);
    await page.unroute("**/api/v1/plans?*");
    await next();
    await page.getByText("Ready when you are.").waitFor();
    await context.close();
  });

  await t.test("every plan is offered, however many there are", async () => {
    const many = [];
    for (let i = 0; i < 12; i++) many.push(await create(`Pack ${i + 1} of 12`, 30000 + i * 100));
    const last = many.at(-1);
    await edit(last, { hot: true });
    const { card, billing, selected, context } = await viewer();
    await selected.getByText(last.name).waitFor();
    await billing("Auto-renew").click();
    await card(last, "Auto-renew").waitFor();
    await selected.getByText(last.name).waitFor();
    await context.close();
  });
});
