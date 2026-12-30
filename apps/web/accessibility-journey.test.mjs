import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

const hour = 3600000;
// WCAG relative luminance and contrast of two [r, g, b] colours.
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
const rgb = (colour) => colour.match(/[\d.]+/g).slice(0, 3).map(Number);
const style = (locator, name) => locator.evaluate((e, name) => getComputedStyle(e)[name], name);
// What has focus, in words: its accessible label or its text.
const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  return e === document.body ? "nothing" : (e.getAttribute("aria-label") || e.innerText || e.id).trim().replace(/\s+/g, " ");
});
async function focusIs(page, expected) {
  let now;
  for (let i = 0; i < 40; i++) {
    now = await focused(page);
    if (expected instanceof RegExp ? expected.test(now) : now === expected) return;
    await page.waitForTimeout(50);
  }
  assert.fail(`focus is on "${now}", not ${expected}`);
}

test("viewer and staff screens work by keyboard, at small sizes and with little contrast vision", { timeout: 180000 }, async (t) => {
  process.env.MATKA_MOCK_OTP = String(randomInt(100000, 1000000));
  await import("./seed-playback.mjs");
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const phone = { width: 390, height: 844 };
  const desktop = { width: 1280, height: 800 };

  async function open(cookie, viewport) {
    const context = await browser.newContext({ viewport });
    if (cookie) {
      const [name, value] = cookie.split("=");
      await context.addCookies([{ name, value, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true }]);
    }
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    return page;
  }
  async function account({ devices = 1, paid = true } = {}) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + hour);
    const digits = String(randomInt(9000000000, 9999999999));
    const { id } = await db.account.create({ data: {
      phone: `+91${digits}`,
      sessions: { create: [
        { tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome · Windows", expiresAt },
        ...Array.from({ length: devices - 1 }, () => ({ tokenDigest: randomUUID(), deviceLabel: "Chrome · Android", expiresAt })),
      ] },
      ...(paid && {
        grants: { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: expiresAt } },
        declarations: { create: { copyVersion: "age-v1", declared: true } },
      }),
    } });
    return { id, digits, cookie: `__Host-matka=${token}` };
  }
  const plan = await db.plan.create({
    data: { code: randomUUID(), displayOrder: 0, versions: { create: { name: `Keyboard ${randomUUID().slice(0, 8)}`, version: 1, terms: {} } } },
    include: { versions: true },
  });
  const [{ name: planName, id: planVersionId }] = plan.versions;
  t.after(() => db.plan.update({ where: { id: plan.id }, data: { archivedAt: new Date() } }));
  await db.offer.create({ data: {
    planId: plan.id, planVersionId, market: "IN", currency: "INR", billingMethod: "PREPAID",
    amountMinor: 7500, originalMinor: 10000, discountBps: 2500, durationDays: 30, terms: {}, publishedAt: new Date(),
  } });

  await t.test("focus and the page title follow a viewer from sign-in to payment", async () => {
    const page = await open(null, phone);
    const button = (name) => page.getByRole("button", { name });
    const { digits } = await account({ paid: false });
    await page.goto(base);
    await page.getByLabel("Mobile number").fill(digits);
    await page.keyboard.press("Enter");
    await page.getByLabel("One-time code").waitFor();
    await focusIs(page, "otp");
    assert.match(await page.title(), /code/i);
    await page.keyboard.type(process.env.MATKA_MOCK_OTP);
    await page.keyboard.press("Enter");
    await focusIs(page, "Pick a plan. Press play.");
    assert.match(await page.title(), /plan/i);

    const card = button(new RegExp(planName));
    await card.focus();
    await page.keyboard.press("Enter");
    assert.equal(await card.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator('.matkaPlanCard[aria-pressed="true"]').count(), 1);
    assert.match(await card.innerText(), /₹75\s+usual price\s+₹100/i);
    const struck = card.locator("s");
    assert.ok(contrast(rgb(await style(struck, "color")), rgb(await style(card, "backgroundColor"))) >= 4.5);

    await page.locator(".matkaStickyBar button").focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "Ready when you are.");
    await page.getByRole("checkbox").focus();
    await page.keyboard.press("Space");
    await page.locator(".matkaStickyBar button").focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "We’re confirming your payment.");
    assert.match(await page.title(), /payment/i);
    await button("Sign out").focus();
    await page.keyboard.press("Enter");
    await focusIs(page, /Stories worth/);
    await page.context().close();
  });

  await t.test("opening the page leaves focus alone", async () => {
    const page = await open((await account({ paid: false })).cookie, desktop);
    await page.goto(base);
    await page.getByText("Pick a plan. Press play.").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await focused(page), "nothing");
    await page.context().close();
  });

  await t.test("a third device sees which device the keyboard is on", async () => {
    const page = await open(null, phone);
    const { digits } = await account({ devices: 2 });
    await page.goto(base);
    await page.getByLabel("Mobile number").fill(digits);
    await page.keyboard.press("Enter");
    await page.getByLabel("One-time code").fill(process.env.MATKA_MOCK_OTP);
    await page.keyboard.press("Enter");
    await focusIs(page, /Make room for/);
    await page.keyboard.press("Tab");
    const choice = page.locator(".matkaDeviceChoice").first();
    assert.equal(await style(choice, "outlineStyle"), "solid");
    await page.keyboard.press("Space");
    assert.ok(await choice.getByRole("radio").isChecked());
    await page.context().close();
  });

  await t.test("the moving sign-in tags can be paused, and small links are big enough to tap", async () => {
    const page = await open(null, phone);
    await page.goto(base);
    const moving = () => page.evaluate(() => document.getAnimations().filter((a) =>
      a.playState === "running" && a.effect.getTiming().iterations === Infinity).length);
    assert.ok(await moving() > 0);
    await page.getByRole("button", { name: "Pause motion" }).click();
    assert.equal(await moving(), 0);
    await page.getByRole("button", { name: "Play motion" }).click();
    assert.ok(await moving() > 0);
    assert.ok((await page.getByLabel("Mobile number").boundingBox()).height >= 44);
    await page.getByLabel("Mobile number").fill(String(randomInt(9000000000, 9999999999)));
    await page.keyboard.press("Enter");
    for (const name of ["← Change number", "Edit number"])
      assert.ok((await page.getByRole("button", { name }).boundingBox()).height >= 24, name);
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await page.getByRole("button", { name: "Pause motion" }).count(), 0);
    await page.context().close();
  });

  await t.test("removing a device keeps the keyboard in place and is announced", async () => {
    const page = await open((await account({ devices: 2 })).cookie, desktop);
    await page.goto(base);
    await page.getByRole("button", { name: "Account" }).click();
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("Remove").focus();
    await page.keyboard.press("Enter");
    await button("Cancel").waitFor();
    await focusIs(page, "Remove");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await focusIs(page, "Remove");
    // The announcement needs a region that was there before its words.
    const regions = await page.getByRole("status").count();
    assert.ok(regions > 0);
    await page.keyboard.press("Enter");
    await focusIs(page, "Remove");
    await page.keyboard.press("Enter");
    await page.getByRole("status").getByText("Device removed").waitFor();
    assert.equal(await page.getByRole("status").count(), regions);
    await focusIs(page, "Manage your devices");
    await page.context().close();
  });

  await t.test("the player keeps its controls on screen when a phone is turned, and keeps focus", async () => {
    const page = await open((await account()).cookie, { width: 844, height: 390 });
    await page.goto(base);
    await page.getByRole("button", { name: /1\. First light/ }).first().click();
    const player = page.getByRole("dialog", { name: "Between Horizons" });
    const pause = player.getByRole("button", { name: "Pause", exact: true });
    await pause.waitFor();
    const { y, height } = await pause.boundingBox();
    assert.ok(y + height <= 390, `Pause ends at ${y + height}`);
    await player.getByRole("button", { name: "Next episode" }).focus();
    await page.keyboard.press("Enter");
    await player.getByText("Between Horizons · Nightfall").waitFor();
    assert.ok(await page.evaluate(() => document.querySelector("dialog[open]").contains(document.activeElement)));
    await page.context().close();
  });

  await t.test("title details fit a small phone with their close button on screen", async () => {
    const page = await open((await account()).cookie, { width: 320, height: 568 });
    await page.goto(base);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("searchbox").fill("Between Horizons");
    await page.getByRole("button", { name: /^Between Horizons/ }).first().click();
    const details = page.getByRole("dialog", { name: "Between Horizons" });
    await details.getByText("1. First light").waitFor();
    await page.waitForTimeout(500);
    const { y } = await details.getByRole("button", { name: "Close details" }).boundingBox();
    assert.ok(y >= 0, `Close starts at ${y}`);
    await page.context().close();
  });

  await t.test("a plan card's circle never covers its words", async () => {
    const page = await open((await account({ paid: false })).cookie, { width: 768, height: 1024 });
    await page.goto(base);
    const card = page.getByRole("button", { name: new RegExp(planName) });
    await card.waitFor();
    const overlap = await card.evaluate((element) => {
      const circle = element.querySelector(".matkaRadio").getBoundingClientRect();
      const range = document.createRange();
      return [...element.querySelectorAll(".matkaPlanEstimate")].some((line) => {
        // Dates differ in width, so fill the whole line.
        line.textContent = "word ".repeat(30);
        range.selectNodeContents(line);
        return [...range.getClientRects()].some((r) =>
          r.right > circle.left && r.left < circle.right && r.bottom > circle.top && r.top < circle.bottom);
      });
    });
    assert.equal(overlap, false);
    await page.context().close();
  });

  await t.test("words stay readable over pale artwork on a phone", async () => {
    const pale = await sharp({ create: { width: 720, height: 1280, channels: 3, background: "#f4ecd8" } }).webp().toBuffer();
    const { id } = await db.title.create({ data: {
      name: "A long name for a pale poster", format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
      synopsis: "Two lines of synopsis, so the words above it sit higher on the artwork.",
      rights: { create: { territory: "IN", startsAt: new Date(0) } }, assets: { create: { state: "READY" } },
      artworks: { create: { altText: "Pale", original: pale, originalMime: "image/webp", width: 720, height: 1280,
        crops: { create: ["POSTER", "LANDSCAPE", "HERO_MOBILE", "SQUARE"].map((kind) => ({ kind, width: 720, height: 1280, altText: "Pale", bytes: pale })) } } },
    } });
    t.after(() => db.title.delete({ where: { id } }));
    const page = await open((await account()).cookie, phone);
    await page.route("**/api/v1/home", async (route) => {
      const home = await (await route.fetch()).json();
      home.sections = [{ name: "Tonight", layout: "Hero carousel", source: "Manual", limit: 1, visible: true, filter: id, items: [id] }];
      await route.fulfill({ json: home });
    });
    await page.goto(base);
    const label = page.getByText("Tonight · Film");
    await label.waitFor();
    await page.waitForTimeout(1200);
    await label.scrollIntoViewIfNeeded();
    const { x, y } = await label.boundingBox();
    const { data } = await sharp(await page.screenshot({ clip: { x, y: Math.max(0, y - 3), width: 8, height: 2 } })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const behind = [...data.subarray(0, 3)];
    const ratio = contrast(rgb(await style(label, "color")), behind);
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)} over ${behind}`);
    await page.context().close();
  });

  await t.test("staff pages have their own titles, and dialogs give focus back", async () => {
    const page = await open((await staffSession("super_admin")).cookie, desktop);
    const titles = new Set();
    for (const path of ["overview", "library", "library/new", "homepage", "subscribers", "staff", "plans"]) {
      await page.goto(`${base}/admin/${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      titles.add(await page.title());
    }
    assert.equal(titles.size, 7);

    const row = page.getByRole("row").filter({ hasText: planName });
    await row.getByRole("button", { name: "Archive" }).focus();
    const ring = rgb(await style(row.getByRole("button", { name: "Archive" }), "outlineColor"));
    assert.ok(contrast(ring, [255, 255, 255]) >= 3, `focus ring ${ring}`);
    await page.keyboard.press("Enter");
    await focusIs(page, "Cancel");
    await page.keyboard.press("Enter");
    await focusIs(page, "Archive");
    await row.getByRole("button", { name: "Edit" }).focus();
    await page.keyboard.press("Enter");
    const field = page.getByLabel("Plan name");
    await field.waitFor();
    assert.ok(contrast(rgb(await style(field, "borderTopColor")), [255, 255, 255]) >= 3);
    await page.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "Edit");
    // Screen readers announce changes in a region they already know.
    assert.equal(await style(page.locator(".toast"), "display") === "none", false);
    assert.equal(await page.locator("th").evaluateAll((all) => all.filter((th) => !th.textContent.trim()).length), 0);
    await page.context().close();
  });

  await t.test("staff sign-in moves on to the code field", async () => {
    const page = await open(null, phone);
    await page.route("**/api/v1/admin/login", (route) => route.fulfill({ status: 202, json: { challengeId: randomUUID() } }));
    await page.goto(`${base}/admin/overview`);
    await page.getByLabel("Work email").fill("someone@example.test");
    await page.getByLabel("Password").fill("not a real password");
    await page.keyboard.press("Enter");
    await page.getByLabel("Authenticator code").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.name), "code");
    await page.context().close();
  });

  await t.test("the staff menu on a phone opens, holds and returns the keyboard", async () => {
    const page = await open((await staffSession("super_admin")).cookie, phone);
    await page.goto(`${base}/admin/overview`);
    const menu = page.getByRole("button", { name: "Open menu" });
    await menu.focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "Close menu");
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest(".side")));
    }
    await page.keyboard.press("Escape");
    await focusIs(page, "Open menu");
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "Library" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Content library" }).waitFor();
    // Focus follows one render after the heading appears.
    await page.waitForFunction(() => document.activeElement.id === "content", null, { timeout: 2000 });
    await page.context().close();
  });

  await t.test("tabs answer to the arrow keys, and opening a person shows them", async () => {
    const page = await open((await staffSession("super_admin")).cookie, phone);
    await page.goto(`${base}/admin/staff`);
    const tab = (name) => page.getByRole("tab", { name });
    await tab("Staff").focus();
    await page.keyboard.press("ArrowRight");
    await focusIs(page, "Roles");
    assert.equal(await tab("Roles").getAttribute("aria-selected"), "true");
    await page.getByRole("tabpanel", { name: "Roles" }).waitFor();
    await page.keyboard.press("Home");
    await focusIs(page, "Staff");
    await page.getByRole("table").getByRole("button", { name: /^Open / }).first().focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "Test editor");
    assert.ok(await page.evaluate(() => document.activeElement.getBoundingClientRect().top < innerHeight));
    await page.context().close();
  });

  await t.test("the homepage editor names each row's buttons and keeps focus while rows move or go", async () => {
    const page = await open((await staffSession("super_admin")).cookie, desktop);
    await page.goto(`${base}/admin/homepage`);
    const rows = page.locator(".section-row");
    await rows.first().waitFor();
    while (await rows.count() < 3) await page.getByRole("button", { name: "Add section" }).click();
    const count = await rows.count();
    assert.equal(await page.getByRole("group", { name: /^Row \d+/ }).count(), count);
    // The last step disables the button that was pressed.
    await rows.nth(count - 2).getByRole("button", { name: "Move down" }).focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "Move up");
    await rows.last().getByRole("button", { name: /^(Edit|Close)$/ }).focus();
    if (!(await rows.last().getByRole("button", { name: "Remove row" }).isVisible())) await page.keyboard.press("Enter");
    await rows.last().getByRole("button", { name: "Remove row" }).focus();
    await page.keyboard.press("Enter");
    await focusIs(page, "Add section");
    assert.equal(await rows.count(), count - 1);
    // Going back up the page, the bar that stays at the top must not cover the focused field.
    await page.getByRole("button", { name: "Add section" }).focus();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Shift+Tab");
      const covered = await page.evaluate(() => {
        const e = document.activeElement;
        const bar = document.querySelector(".savebar");
        return !!e.closest("#homepage") && e.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 1;
      });
      assert.equal(covered, false, `covered: ${await page.evaluate(() => document.activeElement.closest("label")?.innerText)}`);
    }
    await page.context().close();
  });
});
