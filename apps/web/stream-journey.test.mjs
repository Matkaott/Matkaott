import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { fakeStream } from "./fake-stream.mjs";
import { webServer } from "./test-server.mjs";

// Opens the details of a new film for a new subscriber, with Bunny delivery played by a stand-in.
async function openFilm(t, base, { durationSeconds, watched }) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const cdn = await fakeStream(context);
  Object.assign(process.env, {
    MATKA_BUNNY_LIBRARY_ID: cdn.library, MATKA_BUNNY_CDN_HOST: cdn.host, MATKA_BUNNY_CDN_KEY: cdn.key,
  });

  const name = `Stream ${randomUUID()}`;
  const film = await db.title.create({
    data: {
      name, format: "MOVIE", rating: "U", state: "PUBLISHED", indiaAvailable: true,
      assets: { create: { providerLibraryId: cdn.library, providerVideoId: cdn.video, durationSeconds, state: "READY" } },
      rights: { create: { territory: "IN", startsAt: new Date(0) } },
    },
    include: { assets: true },
  });
  const token = randomBytes(32).toString("base64url");
  const later = () => new Date(Date.now() + 3600000);
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: { create: { tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: later() } },
      grants: { create: { reason: "MANUAL", startsAt: new Date(0), endsAt: later() } },
      declarations: { create: { copyVersion: "age-v1", declared: true } },
    },
    include: { grants: true },
  });
  const access = (endsAt) => db.accessGrant.update({ where: { id: account.grants[0].id }, data: { endsAt } });
  const item = { profileId: account.id, assetId: film.assets[0].id };
  if (watched) await db.viewingProgress.create({ data: { ...item, seconds: watched } });
  await context.addCookies([
    { name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
  ]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(base);
  await page.getByRole("navigation", { name: "Discovery" }).getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox").fill(name);
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();

  const player = page.getByRole("dialog", { name }).filter({ hasText: "Close player" });
  const button = (label) => player.getByRole("button", { name: label, exact: true });
  return {
    cdn, context, page, player, button, access, later,
    play: () => page.getByRole("dialog", { name }).getByRole("button", { name: /^▶ (Play|Resume)$/ }).click(),
    position: () => player.getByLabel("Seek").inputValue().then(Number),
    saved: () => db.viewingProgress.findUnique({ where: { profileId_assetId: item } }).then((row) => row?.seconds),
  };
}

test("the player streams from signed links", { timeout: 150000 }, async (t) => {
  const base = await webServer(t);
  await t.test("a film streams past its link's expiry and stops when it is refused", async (t) => {
    const { cdn, page, player, button, access, later, play, position, saved } = await openFilm(t, base, { durationSeconds: 60 });

    // Access that ends soon makes the first link expire within the test, not after a minute.
    await access(new Date(Date.now() + 14000));
    await play();
    await button("Pause").waitFor();
    await access(later());
    await player.getByText(/0:\d\d \/ 1:00/).waitFor();
    assert.equal(await button("Captions").count(), 0, "the demo captions belong to the demo clips");
    assert.deepEqual(await player.getByLabel("Quality").locator("option").evaluateAll((all) => all.map((o) => o.value)),
      ["Auto", "180", "360"]);

    const until = async (reason, check, seconds = 25) => {
      for (let i = 0; i < seconds * 4 && !(await check()); i++) await page.waitForTimeout(250);
      assert.ok(await check(), reason);
    };
    const first = cdn.served[0].expires;
    await until("video keeps arriving after the first link expired",
      () => cdn.served.some(({ path, at }) => path.endsWith(".m4s") && at > first));
    assert.deepEqual(cdn.refused, [], "no request used an expired link");
    assert.equal(await button("Pause").count(), 1);

    await player.getByLabel("Quality").selectOption("180");
    await until("the chosen quality is requested", () => cdn.served.at(-1).path.includes("/180p/"));

    // The delivery network can refuse a viewer our own checks allow, such as one outside India.
    // Only the part jumped to is refused. Paused, the player loads about 30 seconds ahead and
    // stays short of it, so a slow machine cannot meet the refusal before the jump.
    await button("Pause").click();
    cdn.refuseFrom = 54;
    await player.getByLabel("Seek").fill("55");
    await player.getByText(/^The video service refused playback\./).waitFor();
    assert.equal(await player.locator("video").count(), 0);
    cdn.refuseFrom = Infinity;
    await button("Retry playback").click();
    await button("Pause").waitFor();
    assert.ok((await position()) >= 55, "playback continues from the same place");

    await player.getByText("Episode complete.").waitFor();
    assert.equal(await saved(), 60);
    await button("Replay").click();
    await button("Pause").waitFor();
    assert.ok((await position()) < 10, "a finished film starts again");

    // Losing access stops the video at the next check.
    await access(new Date());
    await player.getByText("Playback stopped. Check your access or start a new session.").waitFor();
    assert.equal(await player.locator("video").count(), 0);
    const served = cdn.served.length;
    await page.waitForTimeout(1000);
    assert.equal(cdn.served.length, served, "nothing more is requested");
  });

  await t.test("a stream recovers from failures without losing its place", async (t) => {
    // The running time is unknown until the provider reports it. This film was already finished.
    const { cdn, context, page, player, button, play, position } = await openFilm(t, base, { durationSeconds: null, watched: 60 });
    const failOnce = (action) =>
      page.route(`**/api/v1/playback/${action}`, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });

    await failOnce("stream");
    await play();
    await player.getByText("Connection interrupted. Retrying soon.").waitFor();
    await player.getByText("Video unavailable. Retry playback.").waitFor();
    await button("Retry playback").click();
    await button("Pause").waitFor();
    await player.getByText(/0:0\d \/ (1:0\d|0:59)/).waitFor();

    // Retrying while the video is still there keeps the place.
    await player.getByLabel("Seek").fill("20");
    await failOnce("progress");
    await button("Pause").click();
    await player.getByText("Progress could not be saved. Retrying soon.").waitFor();
    await button("Retry playback").click();
    await button("Pause").waitFor();
    assert.ok((await position()) >= 20);

    await context.setOffline(true);
    await player.getByText("Offline. Checking access when you reconnect…").waitFor();
    assert.equal(await player.locator("video").count(), 0);
    await context.setOffline(false);
    await button("Pause").waitFor();
    assert.ok((await position()) >= 20);

    cdn.unreachable = true;
    await player.getByLabel("Seek").fill("55");
    await player.getByText("Video unavailable. Retry playback.").waitFor();
    cdn.unreachable = false;
    await button("Retry playback").click();
    await button("Pause").waitFor();
    assert.ok((await position()) >= 55);
  });
});
