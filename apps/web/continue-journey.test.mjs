import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

const seriesId = "17d81900-3082-45ed-a862-01718d221700";

test("My List and Continue watching follow a subscriber between devices", { timeout: 90000 }, async (t) => {
  await import("./seed-playback.mjs");
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const { cookie: staff } = await staffSession("super_admin");
  const admin = async (path, body) => {
    const response = await fetch(`${base}/api/v1/admin/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", cookie: staff },
      body: body && JSON.stringify(body),
    });
    assert.ok(response.ok, path);
    return response.json();
  };
  const publish = async (sections) => {
    const { revision } = await admin("home");
    const saved = await admin("home", { revision, scheduledAt: null, sections });
    await admin("home/publish", { revision: saved.revision });
  };
  const { sections: original } = await admin("home");
  await publish([
    { name: "Continue watching", layout: "Landscape", source: "Continue watching", limit: 12, visible: true, filter: "" },
    { name: "Picks", layout: "Portrait", source: "Manual", limit: 10, visible: true, filter: seriesId },
  ]);

  const tokens = [randomBytes(32).toString("base64url"), randomBytes(32).toString("base64url")];
  const future = new Date(Date.now() + 3600000);
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: tokens.map((token, i) => ({
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: `Device ${i + 1}`,
          expiresAt: future,
        })),
      },
      grants: { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: future } },
      declarations: { create: { copyVersion: "age-v1", declared: true } },
    },
  });
  const { assets: [first] } = await db.episode.findFirstOrThrow({
    where: { number: 1, season: { titleId: seriesId, number: 1 } },
    select: { assets: { select: { id: true } } },
  });
  await db.viewingProgress.create({ data: { profileId: account.id, assetId: first.id, seconds: 15 } });

  const device = async (token, viewport) => {
    const context = await browser.newContext({ viewport });
    await context.addCookies([
      { name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(base);
    return page;
  };
  const tab = (page, name) =>
    page.getByRole("navigation", { name: "Discovery" }).getByRole("button", { name }).click();
  const until = async (check) => {
    for (let i = 0; i < 40 && !(await check()); i++) await new Promise((resolve) => setTimeout(resolve, 250));
    assert.ok(await check());
  };
  const shot = (page, name) =>
    process.env.MATKA_SCREENSHOTS && page.screenshot({ path: `${process.env.MATKA_SCREENSHOTS}/${name}.png` });
  const row = (page) => page.getByRole("region", { name: "Continue watching" });

  const phone = await device(tokens[0], { width: 390, height: 844 });
  await row(phone).getByText("S1 E1 · First light").waitFor();
  await row(phone).getByRole("progressbar", { name: "50% of Between Horizons watched" }).waitFor();
  await shot(phone, "continue-390");

  // The details show how far each episode has been watched, and save to My List.
  await row(phone).getByRole("button", { name: /^Between Horizons/ }).click();
  const details = phone.getByRole("dialog", { name: "Between Horizons" });
  await details.getByRole("progressbar", { name: "50% of episode 1 watched" }).waitFor();
  assert.equal(await details.getByRole("progressbar").count(), 1);
  await details.getByRole("button", { name: "+ My List" }).click();
  await details.getByRole("button", { name: "✓ In My List" }).waitFor();
  await shot(phone, "details-390");
  await details.getByRole("button", { name: "Close details" }).click();
  await until(async () => (await db.watchlistEntry.count({ where: { profileId: account.id } })) === 1);

  const laptop = await device(tokens[1], { width: 1280, height: 800 });
  await tab(laptop, "My List");
  await laptop.getByRole("button", { name: /^Between Horizons/ }).waitFor();
  await tab(laptop, "Home");
  await row(laptop).getByText("S1 E1 · First light").waitFor();
  await shot(laptop, "continue-1280");

  // Hiding removes the title from the row on both devices, and keeps it in My List.
  await row(laptop).getByRole("button", { name: "Remove Between Horizons from Continue watching" }).click();
  await row(laptop).waitFor({ state: "detached" });
  // Its only card is gone, so the keyboard goes back to the menu.
  assert.equal(await laptop.evaluate(() => document.activeElement.innerText), "Home");
  await until(async () => (await db.continueWatchingDismissal.count({ where: { profileId: account.id } })) === 1);
  await phone.reload();
  await phone.getByRole("heading", { name: "Picks" }).waitFor();
  await tab(phone, "My List");
  await phone.getByRole("button", { name: /^Between Horizons/ }).click();
  assert.equal(await row(phone).count(), 0);

  // Watching again brings the title back without reloading the page.
  // Starting the programme removes the trailer, so the two never play together.
  await details.getByRole("button", { name: "Watch trailer" }).click();
  await details.getByRole("button", { name: "Close trailer" }).waitFor();
  await details.getByRole("button", { name: "Resume episode 1, First light" }).click();
  const player = phone.getByRole("dialog", { name: "Between Horizons" }).filter({ hasText: "Close player" });
  await player.getByRole("button", { name: "Pause" }).waitFor();
  assert.equal(await phone.getByRole("button", { name: "Close trailer" }).count(), 0);
  // Playback starts from 15 seconds. It has to move on to count as watching.
  await player.getByText(/0:(1[7-9]|2\d) \/ 0:30/).waitFor();
  await player.getByRole("button", { name: "Close player" }).click();
  await until(async () => (await db.playbackLease.count({ where: { accountId: account.id } })) === 0);
  await details.getByRole("button", { name: "✓ In My List" }).click();
  await details.getByRole("button", { name: "Close details" }).click();
  await until(async () => (await db.watchlistEntry.count({ where: { profileId: account.id } })) === 0);
  await phone.getByText("Your list is empty. Add a title from its details.").waitFor();
  await tab(phone, "Home");
  await row(phone).getByText("S1 E1 · First light").waitFor();

  // A list that fails to load is not shown as empty.
  await phone.route("**/api/v1/watchlist", (route) => route.abort());
  await phone.reload();
  await tab(phone, "My List");
  await phone.getByText("Your list is unavailable. Please try again.").waitFor();
  await phone.unroute("**/api/v1/watchlist");
  await phone.getByRole("button", { name: "Try again" }).click();
  await phone.getByText("Your list is empty. Add a title from its details.").waitFor();

  // Leave the homepage as other tests and local development expect it.
  await publish(original);
});
