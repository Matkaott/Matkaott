// The catalogue and homepage release check (#71). Staff actions and the worker do the releasing,
// and every place a viewer could meet a title is then checked.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { resolveSection } from "./app/sample-catalogue.ts";
import { staffServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);
const layouts = ["Hero carousel", "Portrait", "Landscape", "Top 10", "Featured", "Categories", "Cast", "Banner"];

test("catalogue and homepage release", { timeout: 90000 }, async (t) => {
  const { base, cookie: staff } = await staffServer(t);
  const { runTitlePublication } = await import("../worker/dist/title.js");
  const { runHomePublication } = await import("../worker/dist/home.js");
  const drain = async (run) => {
    while ((await run()) !== "idle");
  };
  const admin = async (path, body, method = body ? "POST" : "GET") => {
    const response = await fetch(`${base}/api/v1/admin/${path}`, {
      method,
      headers: { "Content-Type": "application/json", cookie: staff },
      body: body && JSON.stringify(body),
    });
    assert.ok(response.ok, `${method} ${path}: ${response.status}`);
    return response.json();
  };
  const act = async (id, action, extra) =>
    admin(`library/${id}/${action}`, { revision: (await admin(`library/${id}`)).revision, ...extra });

  const token = randomBytes(32).toString("base64url");
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: at(hour),
        },
      },
      grants: { create: { reason: "MANUAL", startsAt: at(-hour), endsAt: at(hour) } },
      declarations: { create: { copyVersion: "age-v1", declared: true } },
    },
  });
  const viewer = (path, { method = "GET", body } = {}) =>
    fetch(`${base}/api/v1/${path}`, {
      method,
      headers: { cookie: `__Host-matka=${token}`, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
  const json = async (path, options) => {
    const response = await viewer(path, options);
    assert.ok(response.ok, `${path}: ${response.status}`);
    return response.json();
  };

  const word = `zq${randomUUID().slice(0, 8)}`;
  const picture = await sharp({ create: { width: 600, height: 900, channels: 3, background: "#7a4a21" } })
    .webp()
    .toBuffer();
  // One title of each format, each with artwork and an approved trailer.
  const add = async (name, format) => {
    const title = await db.title.create({
      data: {
        name: `${name} ${word}`, format, rating: "U", descriptors: ["Peril"], genres: ["Drama"],
        credits: { cast: `Actor ${word}` }, indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: at(-hour) } },
        artworks: {
          create: {
            altText: "A lit door", original: picture, originalMime: "image/webp", width: 600, height: 900,
            crops: { create: { kind: "POSTER", width: 600, height: 900, altText: "A lit door", bytes: picture } },
          },
        },
      },
      include: { artworks: true },
    });
    t.after(() => db.title.delete({ where: { id: title.id } }));
    const media = (data) =>
      db.playableAsset.create({
        data: { state: "READY", durationSeconds: 600, providerLibraryId: "matka-demo", providerVideoId: randomUUID(), ...data },
      });
    let asset;
    if (format === "SERIES") {
      const season = await db.season.create({ data: { titleId: title.id, number: 1 } });
      const episode = await db.episode.create({ data: { seasonId: season.id, number: 1, name: "Opening" } });
      asset = await media({ episodeId: episode.id });
    } else asset = await media({ titleId: title.id });
    const clip = await media({ titleId: title.id });
    const trailer = await db.trailer.create({ data: { titleId: title.id, assetId: clip.id } });
    return { id: title.id, assetId: asset.id, artworkId: title.artworks[0].id, trailerId: trailer.id };
  };
  const film = await add("Film", "MOVIE");
  const series = await add("Series", "SERIES");
  const short = await add("Short", "SHORT_FILM");
  const all = [film, series, short];
  const ids = all.map((title) => title.id);
  const approve = (title) => admin(`library/trailers/${title.trailerId}`, { approvedForPreview: true }, "PATCH");

  const row = (name, layout, extra) => ({
    name, layout, source: "Manual", limit: 100, visible: true, filter: ids.join(","), ...extra,
  });
  const rows = [
    ...layouts.map((layout) => row(layout, layout)),
    row("New", "Portrait", { source: "New releases", filter: "" }),
    row("Soon", "Portrait", { source: "Coming soon", filter: "" }),
  ];
  const { sections: original } = await admin("home");
  const save = async (sections, scheduledAt = null) =>
    admin("home", { revision: (await admin("home")).revision, sections, scheduledAt });
  const publish = async (sections) => {
    const { revision } = await save(sections);
    await admin("home/publish", { revision });
    return revision;
  };

  // Which of this test's titles each viewer surface shows.
  const surfaces = async () => {
    const home = await json("home");
    const own = (list) => ids.filter((id) => list.includes(id));
    const seen = {
      home: own(home.titles.map((title) => title.id)),
      // The rows as the viewer's screen fills them, apart from the one announcing titles to come.
      rows: own(
        home.sections.filter((section) => section.source !== "Coming soon").flatMap((section) =>
          resolveSection(section, Date.now(), [], false, home.titles, home.upcoming).map((title) => title.id),
        ),
      ),
      upcoming: own((home.upcoming ?? []).map((title) => title.id)),
      search: own((await json(`titles?q=${word}`)).items.map((title) => title.id)),
      myList: own((await json("watchlist")).items.map((item) => item.titleId)),
      continue: own((await json("continue-watching")).items.map((item) => item.titleId)),
      details: [], trailer: [], artwork: [], playback: [],
    };
    for (const title of all) {
      if ((await viewer(`titles/${title.id}`)).ok) seen.details.push(title.id);
      if ((await viewer(`titles/${title.id}/trailer`)).ok) seen.trailer.push(title.id);
      if ((await viewer(`artwork/${title.artworkId}/poster`)).ok) seen.artwork.push(title.id);
      const session = await viewer("playback/sessions", { method: "POST", body: { assetId: title.assetId } });
      if (session.ok) {
        seen.playback.push(title.id);
        const { generation, token: lease } = await session.json();
        await viewer("playback/stop", { method: "POST", body: { generation, token: lease } });
      }
    }
    return seen;
  };
  const watchable = (shown) =>
    Object.fromEntries(
      ["home", "rows", "search", "myList", "continue", "details", "trailer", "artwork", "playback"].map((key) => [key, shown]),
    );

  // The published homepage versions that are later restored.
  let complete;
  let curated;
  await t.test("a scheduled release appears only as coming soon until the worker releases it", async () => {
    for (const title of all) {
      await act(title.id, "schedule", { publishAt: at(hour).toISOString() });
      await approve(title);
    }
    complete = await publish(rows);
    const before = await surfaces();
    assert.deepEqual(before, { ...watchable([]), upcoming: ids, artwork: ids });

    const past = at(-1000);
    for (const { id } of all) {
      const { revision } = await db.title.update({ where: { id }, data: { publishAt: past } });
      await db.job.update({
        where: { topic_key: { topic: "title.publish", key: `${id}:${revision}` } }, data: { availableAt: past },
      });
    }
    await drain(runTitlePublication);
    for (const title of all) {
      const added = await viewer("watchlist", { method: "POST", body: { titleId: title.id } });
      assert.equal(added.status, 204);
      await db.viewingProgress.create({ data: { profileId: account.id, assetId: title.assetId, seconds: 60 } });
    }
    assert.deepEqual(await surfaces(), { ...watchable(ids), upcoming: [] });
  });

  await t.test("sends every layout, with all formats", async () => {
    const home = await json("home");
    assert.deepEqual(home.sections.slice(0, layouts.length).map((section) => section.layout), layouts);
    assert.deepEqual(
      Object.fromEntries(home.titles.filter((title) => ids.includes(title.id)).map((title) => [title.id, title.format])),
      { [film.id]: "Film", [series.id]: "Series", [short.id]: "Short film" },
    );
  });

  await t.test("a scheduled homepage goes live through the worker and can be rolled back", async () => {
    const due = at(2000);
    const { revision } = await save([row("Only the film", "Banner", { filter: film.id })], due.toISOString());
    await admin("home/schedule", { revision });
    await drain(runHomePublication);
    assert.equal((await json("home")).revision, complete);
    await new Promise((resolve) => setTimeout(resolve, due.getTime() - Date.now() + 200));
    await drain(runHomePublication);
    assert.deepEqual((await json("home")).sections.map((section) => section.name), ["Only the film"]);

    const next = (await admin("home")).revision;
    const restored = await admin("home/restore", { revision: next, sourceRevision: complete });
    assert.equal((await json("home")).revision, revision, "a restored copy is a draft until published");
    await admin("home/publish", { revision: restored.revision });
    curated = restored.revision;
    assert.deepEqual((await json("home")).sections.map((section) => section.layout).slice(0, 8), layouts);
  });

  await t.test("withdrawn titles stay hidden everywhere, including after a rollback", async () => {
    for (const title of [series, short]) await act(title.id, "withdraw", { note: "Licence ended" });
    const expected = { ...watchable([film.id]), upcoming: [] };
    assert.deepEqual(await surfaces(), expected);
    assert.equal((await viewer("watchlist", { method: "POST", body: { titleId: series.id } })).status, 403);
    const offered = (await json("trailers")).trailer?.titleId;
    assert.ok(offered !== series.id && offered !== short.id);

    // Rolling back to a layout that picked them does not bring them back.
    await publish([row("Only the film", "Banner", { filter: film.id })]);
    const { revision } = await admin("home");
    const restored = await admin("home/restore", { revision, sourceRevision: curated });
    await admin("home/publish", { revision: restored.revision });
    assert.deepEqual(await surfaces(), expected);
    await drain(runTitlePublication);
    assert.deepEqual(await surfaces(), expected);
  });

  await publish(original);
});
