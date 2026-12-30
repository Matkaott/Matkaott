import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

test("a subscriber searches the live catalogue", { timeout: 60000 }, async (t) => {
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const token = randomBytes(32).toString("base64url");
  const future = new Date(Date.now() + 3600000);
  await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: future,
        },
      },
      grants: { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: future } },
    },
  });
  const word = `zq${randomUUID().slice(0, 8)}`;
  const ids = [];
  t.after(() => db.title.deleteMany({ where: { id: { in: ids } } }));
  for (let n = 1; n <= 22; n++) {
    const { id } = await db.title.create({
      data: {
        name: `${word} ${String(n).padStart(2, "0")}`,
        format: n === 1 ? "SERIES" : "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        credits: { cast: n === 1 ? `Star ${word}` : "" },
        rights: { create: { territory: "IN", startsAt: new Date(0) } },
        assets: { create: { state: "READY" } },
      },
    });
    ids.push(id);
  }

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addCookies([
    { name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
  ]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const count = (text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const cards = page.getByRole("button", { name: new RegExp(`^${word}`) });
  await page.goto(base);
  await page.getByRole("navigation", { name: "Discovery" }).getByRole("button", { name: "Search" }).click();
  const input = page.getByRole("searchbox");

  await input.fill(word);
  await count("20+ titles");
  assert.equal(await cards.count(), 20);
  await button("Show more").click();
  await count("22 titles");
  assert.equal(await cards.count(), 22);
  assert.equal(await button("Show more").count(), 0);

  await button("Series").click();
  await count(/^1 title$/);
  await cards.click();
  await page.getByRole("dialog").getByRole("button", { name: `Star ${word}` }).click();
  await count(/^1 title$/);
  assert.equal(await input.inputValue(), `Star ${word}`);

  await input.fill(`${word} nothing`);
  await count("No matches");

  // A failed request must not look like an empty catalogue.
  await page.route("**/api/v1/titles?*", (route) => route.fulfill({ status: 503, json: {} }));
  await input.fill(word);
  await count("Search is unavailable");
  await page.unroute("**/api/v1/titles?*");
  await button("Try again").click();
  await count("20+ titles");

  // Samples stay separate from real results.
  await input.fill("Raat Rani");
  await page.getByRole("region", { name: "Sample titles" }).getByRole("button", { name: /Raat Rani/ }).waitFor();
});
