import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

test("a signed-in viewer chooses to watch a trailer before and after subscribing", { timeout: 90000 }, async (t) => {
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const name = `Lantern zq${randomUUID().slice(0, 8)}`;
  const title = await db.title.create({
    data: {
      name, format: "MOVIE", state: "PUBLISHED", rating: "U", descriptors: ["Peril"], indiaAvailable: true,
      rights: { create: { territory: "IN", startsAt: new Date(0) } },
      assets: { create: { state: "READY" } },
    },
  });
  t.after(() => db.title.delete({ where: { id: title.id } }));
  const asset = await db.playableAsset.create({
    data: { titleId: title.id, state: "READY", providerLibraryId: "matka-demo", providerVideoId: randomUUID() },
  });
  await db.trailer.create({ data: { titleId: title.id, assetId: asset.id, approvedForPreview: true } });

  const open = async (grant) => {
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
        grants: grant ? { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: future } } : undefined,
      },
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies([
      { name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const requests = [];
    page.on("request", (request) => request.url().endsWith("/trailer") && requests.push(request.url()));
    await page.goto(base);
    return { page, requests };
  };
  const playing = (video) =>
    video.evaluate((el) => new Promise((resolve) => {
      const check = () => (el.currentTime > 0 ? resolve(true) : setTimeout(check, 100));
      check();
    }));
  const shot = (page, shotName) =>
    process.env.MATKA_SCREENSHOTS && page.screenshot({ path: `${process.env.MATKA_SCREENSHOTS}/${shotName}.png` });
  // Nothing loads until the viewer asks, and closing removes the video.
  const watch = async ({ page, requests }, scope, shotName) => {
    const button = scope.getByRole("button", { name: "Watch trailer" });
    await button.waitFor();
    assert.equal(await page.locator("video").count(), 0);
    assert.equal(requests.length, 0);
    await button.click();
    await playing(scope.locator("video"));
    assert.equal(requests[0], `${base}/api/v1/titles/${title.id}/trailer`);
    await shot(page, shotName);
    await scope.getByRole("button", { name: "Close trailer" }).click();
    assert.equal(await page.locator("video").count(), 0);
  };

  const visitor = await open(false);
  const preview = visitor.page.getByRole("region", { name: `Trailer for ${name}` });
  await preview.getByText("U · Peril").waitFor();
  await watch(visitor, preview, "trailer-plans-390");
  // Closing returns keyboard users to where they were.
  const again = preview.getByRole("button", { name: "Watch trailer" });
  assert.equal(await again.evaluate((el) => el === document.activeElement), true);

  // A clip that fails to load can be retried in place.
  await visitor.page.route("**/trailer", (route) => route.abort());
  await again.click();
  await preview.getByRole("alert").waitFor();
  await visitor.page.unroute("**/trailer");
  await preview.getByRole("button", { name: "Try again" }).click();
  await playing(preview.locator("video"));

  const subscriber = await open(true);
  const { page } = subscriber;
  await page.getByRole("navigation", { name: "Discovery" }).getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox").fill(name);
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await watch(subscriber, page.getByRole("dialog", { name }), "trailer-details-390");
});
