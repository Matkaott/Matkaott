import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

test("a subscriber opens a series from search and plays an episode", { timeout: 60000 }, async (t) => {
  await import("./seed-playback.mjs");
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const token = randomBytes(32).toString("base64url");
  const future = new Date(Date.now() + 3600000);
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: future,
        },
      },
      grants: { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: future } },
      declarations: { create: { copyVersion: "age-v1", declared: true } },
    },
  });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addCookies([
    { name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
  ]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(base);
  await page.getByRole("navigation", { name: "Discovery" }).getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox").fill("Between Horizons");
  await page.getByRole("button", { name: /^Between Horizons/ }).first().click();

  const details = page.getByRole("dialog", { name: "Between Horizons" });
  await details.getByText("Content advice · Animated landscapes · Gentle tones").waitFor();
  await details.getByText("Season 1").waitFor();
  await details.getByText("1. First light").waitFor();
  await details.getByText("2. Nightfall").waitFor();
  assert.equal(await details.getByText("Playback needs an active plan.").count(), 0);

  await details.getByRole("button", { name: /^(Play|Resume) episode 1, First light$/ }).click();
  const player = page.getByRole("dialog", { name: "Between Horizons" }).filter({ hasText: "Close player" });
  await player.getByText("Between Horizons · First light").waitFor();
  await player.getByRole("button", { name: "Pause" }).waitFor();
  assert.equal(await db.playbackLease.count({ where: { accountId: account.id } }), 1);

  await player.getByRole("button", { name: "Close player" }).click();
  await details.getByText("1. First light").waitFor();
  // The player releases its lease in the background after closing.
  for (let i = 0; i < 20 && (await db.playbackLease.count({ where: { accountId: account.id } })); i++)
    await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(await db.playbackLease.count({ where: { accountId: account.id } }), 0);

  // Closing the details returns to the results.
  await details.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("searchbox").waitFor();
});
