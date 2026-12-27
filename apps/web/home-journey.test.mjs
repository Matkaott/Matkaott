import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

test("a subscriber sees all eight homepage layouts, with catalogue artwork, at every width", { timeout: 90000 }, async (t) => {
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

  const colour = (width, height, background) =>
    sharp({ create: { width, height, channels: 3, background } }).webp().toBuffer();
  const sizes = { POSTER: [600, 900], LANDSCAPE: [1280, 720], HERO_MOBILE: [720, 1280], SQUARE: [800, 800] };
  const crops = await Promise.all(
    Object.entries(sizes).map(async ([kind, [width, height]]) => ({
      kind, width, height, altText: "A lit door", bytes: await colour(width, height, "#7a4a21"),
    })),
  );
  const word = `zq${randomUUID().slice(0, 8)}`;
  const names = [`Lantern ${word}`, `Harbour ${word}`];
  const ids = [];
  t.after(() => db.title.deleteMany({ where: { id: { in: ids } } }));
  for (const name of names) {
    const { id } = await db.title.create({
      data: {
        name, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        genres: [`Drama ${word}`], credits: { cast: `Actor ${word}` },
        rights: { create: { territory: "IN", startsAt: new Date(0) } },
        assets: { create: { state: "READY" } },
        artworks: {
          create: {
            altText: "A lit door", original: crops[0].bytes, originalMime: "image/webp", width: 600, height: 900,
            crops: { create: crops },
          },
        },
      },
    });
    ids.push(id);
  }

  // Nine more titles without artwork, so a ranked row has more than ten to choose from.
  const all = [...ids];
  for (let n = 3; n <= 11; n++) {
    const { id } = await db.title.create({
      data: {
        name: `Extra ${n} ${word}`, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: new Date(0) } },
        assets: { create: { state: "READY" } },
      },
    });
    ids.push(id);
    all.push(id);
  }
  const picks = all.slice(0, 2);

  const { sections: original } = await admin("home");
  const row = (name, layout, titles = picks) => ({
    name, layout, source: "Manual", limit: 100, visible: true, filter: titles.join(","),
  });
  await publish([
    row("Spotlight", "Hero carousel"), row("Posters", "Portrait"),
    row("Wide", "Landscape"), row("Ranked", "Top 10", all), row("Chosen", "Featured"),
    row("Kinds", "Categories"), row("Faces", "Cast"), row("Billboard", "Banner"),
  ]);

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
  const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  await context.addCookies([
    { name: "__Host-matka", value: token, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
  ]);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(base);

  const hero = page.getByRole("region", { name: "Spotlight" });
  const heroImage = hero.getByRole("img", { name: "A lit door" });
  const loaded = (image) =>
    image.evaluate(async (node) => {
      await node.decode();
      return { path: new URL(node.currentSrc).pathname, ratio: node.clientWidth / node.clientHeight };
    });
  assert.match((await loaded(heroImage)).path, /\/landscape$/);

  // The slide controls work from the keyboard.
  await hero.getByRole("button", { name: `Show ${names[1]}` }).focus();
  await page.keyboard.press("Enter");
  await hero.getByRole("heading", { name: names[1] }).waitFor();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await hero.getByRole("heading", { name: names[0] }).waitFor();

  const shelf = (heading) => page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) });
  const card = shelf("Posters").getByRole("button", { name: new RegExp(`^${names[0]}`) });
  const wide = shelf("Wide").getByRole("button", { name: new RegExp(`^${names[0]}`) });
  // Rank numbers are read as ranks, and the row stops at ten.
  const ranked = shelf("Ranked").getByRole("button");
  assert.equal(await ranked.count(), 10);
  await shelf("Ranked").getByRole("button", { name: new RegExp(`^Rank 1\\s*${names[0]}`) }).waitFor();
  const last = shelf("Ranked").getByRole("button", { name: /^Rank 10/ });
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await card.scrollIntoViewIfNeeded();
    const poster = await loaded(card.locator("img"));
    assert.match(poster.path, /\/poster$/);
    assert.ok(Math.abs(poster.ratio - 2 / 3) < 0.02, `poster ratio at ${width}: ${poster.ratio}`);
    await wide.scrollIntoViewIfNeeded();
    const landscape = await loaded(wide.locator("img"));
    assert.match(landscape.path, /\/landscape$/);
    assert.ok(Math.abs(landscape.ratio - 16 / 9) < 0.03, `landscape ratio at ${width}: ${landscape.ratio}`);
    // Tabbing along a rail brings each card into view, rank included.
    await ranked.first().focus();
    for (let n = 1; n < 10; n++) await page.keyboard.press("Tab");
    assert.equal(await last.evaluate((node) => node === document.activeElement), true);
    // The focused card is whole: inside its rail and clear of the phone's bottom bar.
    const hidden = await last.evaluate((node) => {
      const card = node.getBoundingClientRect();
      const rail = node.parentElement.getBoundingClientRect();
      const bar = document.querySelector("nav[aria-label=Discovery]").getBoundingClientRect();
      const floor = bar.top > innerHeight / 2 ? bar.top : innerHeight;
      return { right: card.right - rail.right, left: rail.left - card.left, bottom: card.bottom - floor };
    });
    assert.ok(Object.values(hidden).every((px) => px <= 1), `focused card at ${width}: ${JSON.stringify(hidden)}`);
    if (process.env.MATKA_SCREENSHOTS)
      await page.screenshot({ path: `${process.env.MATKA_SCREENSHOTS}/ranked-${width}.png` });
    assert.equal((await loaded(heroImage)).path.endsWith(width <= 700 ? "/hero_mobile" : "/landscape"), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${width}px`);
    // Featured and Banner are single large panels, named regions rather than rails.
    for (const panel of ["Chosen", "Billboard"]) {
      await page.getByRole("region", { name: panel }).getByRole("heading", { name: names[0] }).waitFor();
    }
    await shelf("Kinds").getByRole("button", { name: `Drama ${word}` }).waitFor();
    await shelf("Faces").getByRole("button", { name: new RegExp(`Actor ${word}`) }).waitFor();
    if (process.env.MATKA_SCREENSHOTS)
      await page.screenshot({ path: `${process.env.MATKA_SCREENSHOTS}/home-${width}.png` });
  }

  // A card opens from the keyboard and describes its artwork.
  await card.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").getByRole("img", { name: "A lit door" }).waitFor();

  // Leave the homepage as other tests and local development expect it.
  await publish(original);
});
