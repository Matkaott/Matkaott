import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

test("subscriber journey survives refresh, failure and retry, then clears expired access", {
  timeout: 150000,
}, async (t) => {
  assert.equal(process.env.MATKA_ENV, "development");
  await import("./seed-playback.mjs");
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
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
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

  async function unlockOtpCooldown(phone) {
    await fixtureDb.loginChallenge.updateMany({
      where: { phone: `+91${phone}` },
      // Keep createdAt < retryAt valid while removing this disposable phone's
      // challenges from the rolling 15-minute window.
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });
  }
  async function signIn(page, phone) {
    const button = (label) => page.getByRole("button", { name: label });
    await page.goto(base);
    await page.getByLabel("Mobile number").fill(phone);
    await button("Watch now").click();
    await page.getByLabel("One-time code").waitFor();
    await page.getByLabel("One-time code").fill(process.env.MATKA_MOCK_OTP);
    await button("Continue").click();
  }

  async function checkout(mode = "Prepaid") {
    await page.getByRole("group", { name: "Billing" }).getByRole("button", { name: mode }).click();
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
  await t.test("subscriber streams, resumes, transfers and loses stale playback", async () => {
    const dialog = page.getByRole("dialog", { name: "Between Horizons" });
    const video = dialog.locator("video");
    const control = name => dialog.getByRole("button", { name, exact: true });
    const playing = () => page.waitForFunction(() => {
      const player = document.querySelector("dialog video");
      return player && !player.paused && player.currentTime > 0;
    }, null, { timeout: 10000 });
    const media = "**/api/v1/playback/media";
    const requested = [];
    await page.route(media, async route => {
      requested.push(route.request().postDataJSON().quality);
      if (requested.length === 1) await new Promise(resolve => setTimeout(resolve, 2200));
      await route.continue().catch(() => {});
    });
    await page.getByText("U · Animated landscapes · Gentle tones", { exact: true }).first().waitFor();
    await button("Play 1. First light").click();
    await playing();
    assert.deepEqual(requested, [360, 180]);
    await page.unroute(media);
    assert.equal(await video.evaluate(v => v.videoHeight), 180);
    await control("Pause").press("Space");
    await control("Play").waitFor();
    await dialog.getByRole("slider", { name: "Seek" }).press("Home");
    await dialog.getByRole("slider", { name: "Seek" }).press("ArrowRight");
    assert.equal(await video.evaluate(v => Math.floor(v.currentTime)), 1);
    await dialog.getByLabel("Speed").selectOption("1.5");
    assert.equal(await video.evaluate(v => v.playbackRate), 1.5);
    await control("Captions").press("Enter");
    await page.waitForFunction(() => document.querySelector("video").textTracks[0].activeCues?.length > 0);
    await control("Fullscreen").press("Enter");
    await control("Exit fullscreen").waitFor();
    const mark = dialog.getByText(/^MATKA · [A-F0-9]{8}$/);
    assert.ok(await mark.isVisible());
    assert.ok(await mark.evaluate(el => document.fullscreenElement.contains(el)));
    await control("Exit fullscreen").click();
    await dialog.getByLabel("Quality").selectOption("360");
    await page.waitForFunction(() => document.querySelector("video").videoHeight === 360);
    await playing();
    await control("Pause").click();
    await dialog.getByLabel("Seek").fill("12");
    const stopped = page.waitForResponse(r => r.url().endsWith("/playback/stop"));
    await control("Close player").click();
    assert.equal((await stopped).status(), 200);
    await page.reload();
    await button("Resume 1. First light").click();
    await playing();
    assert.ok(await video.evaluate(v => v.currentTime >= 12));
    await control("Next episode").click();
    await dialog.getByText(/Between Horizons · Nightfall/).waitFor();
    await playing();
    const heartbeat = await page.waitForResponse(r => r.url().endsWith("/playback/heartbeat"), { timeout: 15000 });
    assert.equal(heartbeat.status(), 200);
    await context.setOffline(true);
    await dialog.getByText(/Offline/).waitFor();
    const renewal = page.waitForResponse(r => r.url().endsWith("/playback/heartbeat"));
    await context.setOffline(false);
    assert.equal((await renewal).status(), 200);
    await playing();
    const device = await browser.newContext();
    const other = await device.newPage();
    other.setDefaultTimeout(12000);
    await unlockOtpCooldown(digits);
    await signIn(other, digits);
    await other.getByRole("button", { name: /First light/ }).click();
    await other.getByText(/Already playing on/).waitFor();
    await other.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await video.evaluate(v => v.paused), false);
    await other.getByRole("button", { name: /First light/ }).click();
    const stale = await context.newPage();
    await stale.goto(base);
    await stale.getByRole("button", { name: /First light/ }).click();
    await stale.getByText(/Already playing on/).waitFor();
    await context.setOffline(true);
    await dialog.getByText(/Offline/).waitFor();
    assert.equal(await video.count(), 0);
    await other.getByRole("button", { name: "Watch here" }).click();
    await other.getByRole("button", { name: "Pause", exact: true }).waitFor();
    const reconnect = page.waitForResponse(r => r.url().endsWith("/playback/heartbeat"));
    await context.setOffline(false);
    assert.equal((await reconnect).status(), 409);
    await dialog.getByText(/Playback stopped/).waitFor();
    const confirmation = stale.waitForResponse(r => r.url().endsWith("/playback/transfer"));
    await stale.getByRole("button", { name: "Watch here" }).click();
    assert.equal((await confirmation).status(), 409);
    await stale.getByText(/Playback moved/).waitFor();
    await stale.getByRole("button", { name: "Cancel" }).click();
    await stale.close();
    assert.equal(await video.count(), 0);
    await control("Close player").click();
    const stoppedOther = other.waitForResponse(r => r.url().endsWith("/playback/stop"));
    await other.getByRole("slider", { name: "Seek" }).fill("29");
    await other.getByText("Episode complete.").waitFor();
    assert.equal((await stoppedOther).status(), 200);
    await other.getByRole("button", { name: "Close player" }).click();
    await device.close();
  });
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

    await signIn(pages[0], phone);
    await pages[0].getByText("Pick a plan. Press play.").waitFor();
    const demo = await fixtureDb.playableAsset.findFirstOrThrow({ where: { providerLibraryId: "matka-demo" } });
    const denied = await pages[0].request.post(`${base}/api/v1/playback/sessions`, { data: { assetId: demo.id } });
    assert.equal(denied.status(), 403);
    assert.equal((await denied.json()).token, undefined);
    await unlockOtpCooldown(phone);
    await signIn(pages[1], phone);
    await pages[1].getByText("Pick a plan. Press play.").waitFor();

    const account = await fixtureDb.account.findUniqueOrThrow({ where: { phone: `+91${phone}` } });
    assert.equal(await fixtureDb.deviceSession.count({ where: { accountId: account.id, revokedAt: null } }), 2);

    await unlockOtpCooldown(phone);
    await signIn(pages[2], phone);
    const thirdButton = (label) => pages[2].getByRole("button", { name: label });
    await pages[2].getByText("Make room for").waitFor();
    assert.equal(await pages[2].getByRole("radio").count(), 2);
    assert.equal(await pages[2].getByText("Last active ·").count(), 2);
    assert.ok(await thirdButton("Continue").isDisabled());
    // Cancelling signs nobody out.
    await thirdButton("Cancel").click();
    await pages[2].getByLabel("Mobile number").waitFor();
    assert.equal(await fixtureDb.deviceSession.count({ where: { accountId: account.id, revokedAt: null } }), 2);
    await unlockOtpCooldown(phone);
    await signIn(pages[2], phone);
    await pages[2].getByText("Make room for").waitFor();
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
      await pages[2].getByRole("group", { name: "Billing" }).getByRole("button", { name: mode }).click();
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
  await t.test("staff can resume a simulated upload and preview only after encoding", async (t) => {
    const { cookie } = await staffSession("super_admin");
    const context = await browser.newContext({ timezoneId: "America/New_York" });
    t.after(() => context.close());
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true }]);
    const title = await fixtureDb.title.create({
      data: {
        name: `Upload ${randomUUID()}`,
        format: "MOVIE",
        assets: { create: { providerLibraryId: "development", providerVideoId: randomUUID() } },
      },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const button = name => page.getByRole("button", { name, exact: true });
    await page.goto(`${base}/admin/workspace#catalogue.read`);
    await page.getByText(title.name, { exact: true }).click();
    // The chosen tab is kept in the address, so it survives the reload below.
    await page.getByRole("tab", { name: "Video and captions" }).click();
    const choose = () => page.getByLabel("Local video").setInputFiles("media/1-180.webm");
    await choose();
    await button("Start upload").click();
    const progress = page.getByRole("progressbar", { name: "Upload progress" });
    await page.waitForFunction(() => document.querySelector("progress")?.value > 0);
    await button("Simulate failure").click();
    await page.getByText(/Upload failed/).waitFor();
    const checkpoint = Number(await progress.getAttribute("value"));
    assert.ok(checkpoint > 0 && checkpoint < 100);
    const preview = button("Preview rendition");
    assert.ok(await preview.isDisabled());
    await page.reload();
    await page.getByText(title.name, { exact: true }).click();
    await choose();
    await button("Resume upload").waitFor();
    assert.equal(Number(await progress.getAttribute("value")), checkpoint);
    await button("Resume upload").click();
    await button("Simulate failure").click();
    await button("Retry upload").click();
    await page.getByText("Encoding").waitFor();
    assert.ok(await preview.isDisabled());
    assert.equal(await page.locator("video").count(), 0);
    await preview.click();
    await page.waitForFunction(() => document.querySelector("video")?.videoHeight === 180);
    await button("Close preview").click();
    await t.test("publish requires a saved revision", async () => {
      await page.getByRole("link", { name: "Homepage", exact: true }).click();
      const publish = button("Publish saved revision");
      const heading = page.getByLabel("Heading", { exact: true }).first();
      const original = await heading.inputValue();
      await page.getByLabel("Revision note").fill("Holiday picks");
      await heading.fill("Unpublished heading");
      assert.ok(await publish.isDisabled());
      await heading.fill(original);
      await button("Save revision").click();
      await page.getByText(/Draft saved/).waitFor();
      await publish.click();
      await page.getByText(/Published revision/).waitFor();
      const date = page.getByLabel(/Planned release/);
      const schedule = button("Schedule saved revision");
      assert.ok(await schedule.isDisabled());
      await date.fill("2099-12-20T12:30");
      assert.ok(await schedule.isDisabled());
      await button("Save revision").click();
      await page.getByText(/Draft saved/).waitFor();
      const scheduled = page.waitForResponse(r => r.url().endsWith("/home/schedule"));
      await schedule.click();
      assert.equal((await (await scheduled).json()).scheduledAt, "2099-12-20T07:00:00.000Z");
      await page.getByText(/Scheduled revision/).waitFor();
      assert.ok(await schedule.isDisabled());
      await publish.click();
      await page.getByText(/Published revision/).waitFor();
      await page.getByText(/Test editor.*Holiday picks/).waitFor();
      await button("Restore revision 1").click();
      await page.getByText(/Restored revision 1/).waitFor();
      assert.equal(await date.inputValue(), "");
      assert.equal(await heading.inputValue(), "Featured");
    });
  });
});
