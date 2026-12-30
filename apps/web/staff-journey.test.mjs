import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

test("staff screens and viewer navigation", { timeout: 120000 }, async (t) => {
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());

  async function open(name, value, viewport) {
    const context = await browser.newContext({ viewport });
    await context.addCookies([
      { name, value, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    return page;
  }
  const staff = async (role) => open(...(await staffSession(role)).cookie.split("="));

  await t.test("an editor reorders, hides, filters and saves homepage rows with the keyboard", async () => {
    const page = await staff("content");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const rows = page.locator(".section-row");
    const latest = () => db.homeVersion.findFirstOrThrow({ orderBy: { revision: "desc" } });
    await page.goto(`${base}/admin/homepage`);
    await rows.first().waitFor();
    const before = await latest();
    // Other tests read the shared draft, so put its rows back.
    t.after(() =>
      latest().then(({ revision, authorId }) =>
        db.homeVersion.create({ data: { revision: revision + 1, authorId, sections: before.sections } }),
      ),
    );

    await rows.first().getByRole("button", { name: "Move down" }).press("Enter");
    const moved = rows.nth(1);
    await moved.getByRole("button", { name: /^(Edit|Close)$/ }).waitFor();
    const edit = moved.getByRole("button", { name: "Edit", exact: true });
    if (await edit.count()) await edit.press("Enter");
    await moved.getByLabel("Heading").fill("Staff picks");
    await moved.getByRole("combobox", { name: /^Source/ }).selectOption("By genre");
    await moved.getByLabel("Source filter").fill("Drama");
    await moved.getByLabel("Item limit").fill("4");
    await moved.getByLabel("Starts (IST)").fill("2099-01-01T10:00");
    await moved.getByLabel("Visible").press("Space");
    await moved.getByText("Hidden").waitFor();

    await button("Save revision").click();
    await page.getByText("Draft saved. The live homepage is unchanged.").waitFor();
    const saved = await latest();
    assert.equal(saved.revision, before.revision + 1);
    await page.reload();
    await rows.nth(1).getByText(/Staff picks/).waitFor();
    await rows.nth(1).getByText(/By genre · up to 4 titles/).waitFor();
    await rows.nth(1).getByText("Hidden").waitFor();
    // Content editors save drafts but cannot publish them.
    assert.equal(await button("Publish saved revision").count(), 0);
  });

  await t.test("a manager creates, schedules, badges, moves, archives and restores plans", async () => {
    const page = await staff("super_admin");
    const button = (name) => page.getByRole("button", { name, exact: true });
    const [first, second] = ["First", "Second"].map((label) => `${label} ${randomUUID().slice(0, 8)}`);
    const row = (name) => page.getByRole("row").filter({ hasText: name });
    const saved = async (name) => db.planVersion.findFirstOrThrow({
      where: { name }, orderBy: { version: "desc" }, include: { offers: { orderBy: { billingMethod: "asc" } }, plan: true },
    });
    await page.goto(`${base}/admin/plans`);
    t.after(() => db.plan.updateMany({ where: { versions: { some: { name: { in: [first, second] } } } }, data: { archivedAt: new Date() } }));

    for (const name of [first, second]) {
      await button("New plan").click();
      await page.getByLabel("Plan name").fill(name);
      await page.getByLabel("List price (₹)").fill("99.99");
      await page.getByLabel("Discount (%)").fill("12.5");
      assert.equal(await page.getByLabel("Selling price (₹)").inputValue(), "87.49");
      await page.getByRole("checkbox", { name: "Auto-renew" }).check();
      await page.getByRole("checkbox", { name: "Hot Plan" }).check();
      if (name === second) await page.getByText(`move the Hot Plan badge from ${first}`).waitFor();
      await button("Save plan").click();
      await row(name).getByText("Hot Plan").waitFor();
      const { offers } = await saved(name);
      assert.deepEqual(offers.map((o) => [o.billingMethod, o.amountMinor]), [["PREPAID", 8749], ["RECURRING", 8749]]);
    }
    assert.equal(await page.getByRole("table").getByText("Hot Plan", { exact: true }).count(), 1);

    // An exact selling price is saved as typed, and opening the plan again does not shift it.
    await row(first).getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("List price (₹)").fill("299");
    await page.getByLabel("Selling price (₹)").fill("199");
    assert.equal(await page.getByLabel("Discount (%)").inputValue(), "33.44");
    await button("Save plan").click();
    await row(first).getByText("₹199", { exact: false }).waitFor();
    await row(first).getByRole("button", { name: "Edit" }).click();
    assert.equal(await page.getByLabel("Selling price (₹)").inputValue(), "199");
    await button("Save plan").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual((await saved(first)).offers.map((o) => [o.amountMinor, o.discountBps]), [[19900, 3344], [19900, 3344]]);

    // Cancelling the editor changes nothing. Dates are entered in India time.
    await row(second).getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Plan name").fill("Discarded");
    await button("Cancel").click();
    assert.equal((await saved(second)).version, 1);
    await row(second).getByRole("button", { name: "Edit" }).click();
    await page.getByLabel(/^Starts/).fill("2099-01-01T10:00");
    await button("Save plan").click();
    await row(second).getByText(/1 Jan 2099/).waitFor();
    assert.equal((await saved(second)).offers[0].publishedAt.toISOString(), "2099-01-01T04:30:00.000Z");

    await button(`Move ${second} up`).click();
    await page.getByText("Display order updated").first().waitFor();
    const position = async (name) => (await saved(name)).plan.displayOrder;
    assert.ok(await position(second) < await position(first));

    await row(second).getByRole("button", { name: "Archive" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    assert.equal((await saved(second)).plan.archivedAt, null);
    await row(second).getByRole("button", { name: "Archive" }).click();
    await button("Archive plan").click();
    await row(second).getByRole("button", { name: "Restore" }).click();
    await row(second).getByRole("button", { name: "Archive" }).waitFor();
    assert.equal((await saved(second)).plan.archivedAt, null);
  });

  await t.test("support sees masked accounts and only the actions they may use", async () => {
    const name = `Caller ${randomUUID().slice(0, 8)}`;
    const phone = `+91${randomInt(6000000000, 6999999999)}`;
    const account = await db.account.create({ data: {
      phone, supportName: name,
      sessions: { create: {
        tokenDigest: randomUUID(), deviceLabel: "Chrome · Android", expiresAt: new Date(Date.now() + 3600000),
      } },
    } });
    const find = async (page) => {
      await page.goto(`${base}/admin/subscribers`);
      await page.getByRole("searchbox").fill(name);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.getByRole("row").filter({ hasText: name }).getByRole("button", { name: "Details" }).click();
      await page.getByLabel("Reason for action").waitFor();
      assert.ok(!(await page.content()).includes(phone.slice(3)));
    };
    const support = await staff("support");
    await find(support);
    await support.getByRole("button", { name: "End session" }).waitFor();
    for (const hidden of ["Suspend", "Save name", "Grant complimentary access"])
      assert.equal(await support.getByRole("button", { name: hidden }).count(), 0);

    const admin = await staff("super_admin");
    const act = async (action, confirm) => {
      await admin.getByLabel("Reason for action").fill("Browser check");
      await admin.getByRole("button", { name: action, exact: true }).click();
      await admin.getByRole("button", { name: confirm ? "Confirm" : "Cancel", exact: true }).click();
    };
    await find(admin);
    await admin.getByRole("button", { name: "Suspend", exact: true }).click();
    assert.equal(await admin.getByRole("button", { name: "Confirm", exact: true }).count(), 0, "a reason comes first");
    await act("Suspend", false);
    assert.equal((await db.account.findUniqueOrThrow({ where: { id: account.id } })).suspendedAt, null);
    await admin.getByLabel("Days to add").fill("10");
    await act("Grant complimentary access", true);
    await admin.getByRole("row").filter({ hasText: name }).getByText("Complimentary").waitFor();
    assert.equal(await db.accessGrant.count({ where: { accountId: account.id, reason: "MANUAL" } }), 1);
    await find(admin);
    await admin.getByRole("button", { name: "Extend access" }).waitFor();
    await act("Suspend", true);
    await admin.getByRole("row").filter({ hasText: name }).getByText("Suspended").waitFor();
    assert.equal(await db.deviceSession.count({ where: { accountId: account.id, revokedAt: null } }), 0);
  });

  await t.test("viewer navigation is a header on desktop and a bottom bar on a phone", async () => {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + 3600000);
    await db.account.create({
      data: {
        phone: `+91${randomInt(9000000000, 9999999999)}`,
        sessions: {
          create: {
            tokenDigest: createHash("sha256").update(token).digest("hex"),
            deviceLabel: "Chrome",
            expiresAt,
          },
        },
        grants: { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: expiresAt } },
      },
    });
    const page = await open("__Host-matka", token, { width: 1280, height: 800 });
    const nav = page.getByRole("navigation", { name: "Discovery" });
    await page.goto(base);
    await nav.waitFor();
    assert.ok((await nav.boundingBox()).y < 200);

    await page.setViewportSize({ width: 390, height: 844 });
    const bar = await nav.boundingBox();
    assert.ok(Math.abs(bar.y + bar.height - 844) <= 1);
    for (const name of ["Home", "Search", "My List", "Account"]) {
      await nav.getByRole("button", { name, exact: true }).click();
      await nav.locator('[aria-current="page"]', { hasText: name }).waitFor();
    }
    await nav.getByRole("button", { name: "My List", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "Your list is empty" }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
});
