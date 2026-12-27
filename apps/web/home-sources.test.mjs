import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);

test("published homepage rows are filled from catalogue sources", async (t) => {
  const { base, cookie: staff } = await staffServer(t);
  const token = randomBytes(32).toString("base64url");
  await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: at(hour),
        },
      },
    },
  });
  const admin = (path, body) =>
    fetch(`${base}/api/v1/admin/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", cookie: staff },
      body: body && JSON.stringify(body),
    });
  const row = (source, extra) => ({ name: source, layout: "Portrait", source, limit: 100, visible: true, filter: "", ...extra });
  // Publishes the rows and returns what a signed-in viewer receives, with row items as titles' names.
  const home = async (rows) => {
    const { revision } = await (await admin("home")).json();
    const saved = await admin("home", { revision, scheduledAt: null, sections: rows });
    assert.equal(saved.status, 201);
    assert.equal((await admin("home/publish", { revision: (await saved.json()).revision })).status, 200);
    const response = await fetch(`${base}/api/v1/home`, { headers: { cookie: `__Host-matka=${token}` } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    const names = new Map([...body.titles, ...body.upcoming].map((title) => [title.id, title.name]));
    return { ...body, rows: body.sections.map((section) => section.items?.map((id) => names.get(id))) };
  };

  const original = (await (await admin("home")).json()).sections;

  // A unique word keeps this test apart from other records in a shared database.
  const word = `zq${randomUUID().slice(0, 8)}`;
  const own = (names) => names.filter((name) => name.includes(word));
  const add = async (name, data = {}) => {
    const title = await db.title.create({
      data: {
        name: `${name} ${word}`, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: at(-hour) } },
        assets: { create: { state: "READY" } },
        ...data,
      },
    });
    t.after(() => db.title.delete({ where: { id: title.id } }));
    return title;
  };

  await t.test("genre and cast rows match one whole name in any position", async () => {
    await add("First", { genres: ["Drama", `Noir ${word}`], credits: { cast: `Arjun Rao, Mira ${word}` } });
    await add("Draft", { genres: [`Noir ${word}`], credits: { cast: `Mira ${word}` }, state: "DRAFT" });
    const result = await home([
      row("By genre", { filter: ` noir ${word.toUpperCase()} ` }),
      row("By cast", { filter: `mira ${word}` }),
      row("By genre", { filter: word }),
      row("Manual"),
    ]);
    assert.deepEqual(result.rows, [[`First ${word}`], [`First ${word}`], undefined]);
  });

  await t.test("new releases order by first publication, not by creation or later edits", async () => {
    const published = (...offsets) => ({
      revisions: { create: offsets.map((offset, i) => ({ action: "publish", revision: i + 2, createdAt: at(offset) })) },
    });
    // Future times put these ahead of other records.
    await add("Released first", published(20 * hour, 50 * hour));
    await add("Released last", { ...published(30 * hour), createdAt: at(-100 * hour) });
    const { rows } = await home([row("New releases")]);
    assert.deepEqual(own(rows[0]).slice(0, 2), [`Released last ${word}`, `Released first ${word}`]);
    assert.deepEqual(own((await home([row("New releases", { limit: 1 })])).rows[0]), [`Released last ${word}`]);
    for (let n = 1; n <= 10; n++) await add(`Filler ${n}`);
    assert.equal((await home([row("New releases", { layout: "Top 10" })])).rows[0].length, 10);
  });

  await t.test("recent episode rows hold series with watchable episodes, newest episode first", async () => {
    const series = (name, ...episodes) =>
      add(name, {
        format: "SERIES", assets: undefined,
        seasons: {
          create: {
            number: 1,
            episodes: {
              create: episodes.map(([offset, state], i) => ({
                number: i + 1, createdAt: at(offset), assets: { create: { state } },
              })),
            },
          },
        },
      });
    await series("Older episode", [10 * hour, "READY"], [90 * hour, "PROCESSING"]);
    await series("Newer episode", [-10 * hour, "READY"], [40 * hour, "READY"]);
    const { rows } = await home([row("Recently added episodes")]);
    assert.deepEqual(own(rows[0]), [`Newer episode ${word}`, `Older episode ${word}`]);
  });

  await t.test("coming soon lists scheduled and future-rights titles, and only there", async () => {
    const rights = (startsAt, endsAt) => ({ create: { territory: "IN", startsAt, endsAt } });
    const scheduled = (offset, data) => ({ state: "SCHEDULED", publishAt: at(offset), ...data });
    await add("Soon scheduled", scheduled(2 * hour));
    await add("Soon licensed", { rights: rights(at(hour)) });
    await add("Soon later", scheduled(3 * hour, { rights: rights(at(3 * hour - 1000)) }));
    await add("Never overdue", scheduled(-hour));
    await add("Never draft", { state: "DRAFT", rights: rights(at(hour)) });
    await add("Never withdrawn", { state: "WITHDRAWN", rights: rights(at(hour)) });
    await add("Never adult", scheduled(hour, { rating: "A" }));
    await add("Never abroad", scheduled(hour, { indiaAvailable: false }));
    await add("Never lapsed", scheduled(2 * hour, { rights: rights(at(-hour), at(hour)) }));
    await add("Never encoding", { rights: rights(at(hour)), assets: { create: { state: "PROCESSING" } } });
    const result = await home([row("Coming soon"), row("Manual"), row("New releases")]);
    assert.deepEqual(own(result.rows[0]), [`Soon licensed ${word}`, `Soon scheduled ${word}`, `Soon later ${word}`]);
    const listed = (titles) => own(titles.map((title) => title.name)).filter((name) => /^(Soon|Never)/.test(name));
    assert.equal(listed(result.upcoming).length, 3);
    assert.deepEqual(listed(result.titles), []);
    assert.deepEqual(own(result.rows[2]).filter((name) => /^(Soon|Never)/.test(name)), []);

    const hidden = await home([
      row("Coming soon", { visible: false }),
      row("Coming soon", { startsAt: at(hour).toISOString() }),
      row("Coming soon", { endsAt: at(-hour).toISOString() }),
    ]);
    assert.deepEqual(hidden.sections, []);
    assert.deepEqual(hidden.upcoming, []);
  });

  await t.test("sends only rows the viewer can see something in", async () => {
    const sent = async (rows) => (await home(rows)).sections.map((section) => section.name);
    const rows = [
      row("Manual", { name: "Shown" }),
      row("Manual", { name: "Hidden", visible: false }),
      row("Manual", { name: "Not yet", startsAt: at(hour).toISOString() }),
      row("Manual", { name: "Over", endsAt: at(-hour).toISOString() }),
      row("Manual", { name: "Unknown picks", filter: randomUUID() }),
      row("By cast", { name: "Nobody", filter: `nobody ${word}` }),
      row("Trending now", { name: "Sample rankings" }),
      row("Continue watching", { name: "Carry on" }),
      row("My list", { name: "Saved" }),
    ];
    assert.deepEqual(await sent(rows), ["Shown", "Sample rankings", "Carry on", "Saved"]);

    // Rankings have no real source yet, so only development fills them. Devices fill viewer rows.
    const environment = process.env.MATKA_ENV;
    process.env.MATKA_ENV = "staging";
    try {
      const response = await fetch(`${base}/api/v1/home`, { headers: { cookie: `__Host-matka=${token}` } });
      assert.deepEqual((await response.json()).sections.map((section) => section.name), ["Shown", "Carry on", "Saved"]);
    } finally {
      process.env.MATKA_ENV = environment;
    }
  });

  await t.test("never lets a response be cached", async () => {
    const response = await fetch(`${base}/api/v1/home`);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("cache-control"), "no-store");
  });

  await t.test("serves artwork only for titles the viewer may see", async () => {
    const crop = (kind) => ({ kind, altText: "A door", bytes: Buffer.from(kind), width: 2, height: 3 });
    const artwork = (altText, createdAt) => ({
      altText, createdAt, original: Buffer.from("original"), originalMime: "image/png", width: 2, height: 3,
      crops: { create: ["POSTER", "LANDSCAPE", "HERO_MOBILE", "SQUARE"].map(crop) },
    });
    const art = (data) => ({ artworks: { create: data } });
    const shown = await add("Art shown", art([artwork("Old", at(-hour)), artwork("A door", at(0))]));
    const draft = await add("Art draft", { state: "DRAFT", ...art([artwork("Draft", at(0))]) });
    const soon = await add("Art soon", { state: "SCHEDULED", publishAt: at(2 * hour), ...art([artwork("Soon", at(0))]) });
    const idOf = async (title) => (await db.artwork.findFirstOrThrow({
      where: { titleId: title.id }, orderBy: { createdAt: "desc" },
    })).id;
    const image = (id, kind = "poster", cookie = `__Host-matka=${token}`) =>
      fetch(`${base}/api/v1/artwork/${id}/${kind}`, { headers: { cookie } });
    const current = await idOf(shown);

    const { titles } = await home([row("Manual", { filter: shown.id })]);
    assert.deepEqual(titles.find((title) => title.id === shown.id).artwork, { id: current, alt: "A door" });

    for (const [kind, stored] of [["poster", "POSTER"], ["landscape", "LANDSCAPE"], ["hero_mobile", "HERO_MOBILE"]]) {
      const response = await image(current, kind);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "image/webp");
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(await response.text(), stored);
    }
    assert.equal((await image(current, "original")).status, 400);
    assert.equal((await image(randomUUID())).status, 400);
    assert.equal((await image(current, "poster", "")).status, 403);
    assert.equal((await image(await idOf(draft))).status, 400);

    // An upcoming title's artwork appears only while a live row announces it.
    assert.equal((await image(await idOf(soon))).status, 400);
    await home([row("Coming soon", { visible: false })]);
    assert.equal((await image(await idOf(soon))).status, 400);
    await home([row("Coming soon")]);
    assert.equal((await image(await idOf(soon))).status, 200);

    // A row's limit bounds what is announced.
    const later = await add("Art later", { state: "SCHEDULED", publishAt: at(3 * hour), ...art([artwork("Later", at(0))]) });
    const { upcoming } = await home([row("Coming soon", { limit: 1 })]);
    assert.equal((await image(await idOf(later))).status, 400);
    assert.ok(!upcoming.some((title) => title.id === later.id));

    // A replaced upload is withdrawn.
    const old = await db.artwork.findFirstOrThrow({ where: { titleId: shown.id, altText: "Old" } });
    assert.equal((await image(old.id)).status, 400);
  });

  // Leave the homepage as other tests and local development expect it.
  await home(original);
});
