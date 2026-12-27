import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

test("homepage row editing and viewer navigation", { timeout: 90000 }, async (t) => {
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
