import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);

test("signed-in viewers open the details of a title they may watch", async (t) => {
  const base = await webServer(t);
  const token = randomBytes(32).toString("base64url");
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: at(hour),
        },
      },
    },
  });
  const cookie = `__Host-matka=${token}`;
  const get = (id, headers = { cookie }) => fetch(`${base}/api/v1/titles/${id}`, { headers });
  const detail = async (id) => {
    const response = await get(id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  };
  const word = `zq${randomUUID().slice(0, 8)}`;
  const add = async (data = {}) => {
    const title = await db.title.create({
      data: {
        name: `${word} title`, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: at(-hour) } },
        ...data,
      },
    });
    t.after(() => db.title.delete({ where: { id: title.id } }));
    return title;
  };

  await t.test("shows a film's classification, languages, cast and running time", async () => {
    const film = await add({
      synopsis: "A caller describes a crime.",
      ratingAdvice: "Mild peril", descriptors: ["Peril", "Language"], languages: ["Hindi", "English"],
      genres: ["Thriller", "Mystery"], credits: { cast: "Arjun Rao, Mira Sen" },
      assets: { create: { state: "READY", durationSeconds: 5400 } },
    });
    const { feature, ...rest } = await detail(film.id);
    assert.match(feature.assetId, /^[\da-f-]{36}$/);
    assert.deepEqual(feature, { assetId: feature.assetId, minutes: 90, seconds: 0, percent: 0 });
    assert.deepEqual(rest, {
      id: film.id, name: `${word} title`, format: "Film", genre: "Thriller", story: "A caller describes a crime.",
      cast: ["Arjun Rao", "Mira Sen"], artwork: null,
      genres: ["Thriller", "Mystery"], rating: "U", advice: "Mild peril", descriptors: ["Peril", "Language"],
      languages: ["Hindi", "English"], seasons: [], trailer: false, canPlay: false,
    });
  });

  await t.test("lists a series' seasons and episodes in order, marking episodes not yet ready", async () => {
    const show = await add({ format: "SERIES" });
    const episode = (number, data = {}) => ({ number, name: `Episode ${number}`, ...data });
    const ready = { assets: { create: { state: "READY", durationSeconds: 1500 } } };
    await db.season.create({
      data: {
        titleId: show.id, number: 2, name: "The return",
        episodes: { create: [episode(2, ready), episode(1, { ...ready, synopsis: "It begins again." })] },
      },
    });
    await db.season.create({
      data: { titleId: show.id, number: 1, episodes: { create: [episode(1, ready), episode(2, { assets: { create: { state: "PROCESSING" } } })] } },
    });
    await db.season.create({ data: { titleId: show.id, number: 3 } });
    const { feature, seasons } = await detail(show.id);
    assert.equal(feature, null);
    const shape = seasons.map((season) => ({
      ...season,
      episodes: season.episodes.map(({ media, ...rest }) => ({ ...rest, media: media && { ...media, assetId: "id" } })),
    }));
    const media = { assetId: "id", minutes: 25, seconds: 0, percent: 0 };
    // A season with no episodes has nothing to show.
    assert.deepEqual(shape, [
      { number: 1, name: null, episodes: [
        { number: 1, name: "Episode 1", synopsis: null, media },
        { number: 2, name: "Episode 2", synopsis: null, media: null },
      ] },
      { number: 2, name: "The return", episodes: [
        { number: 1, name: "Episode 1", synopsis: "It begins again.", media },
        { number: 2, name: "Episode 2", synopsis: null, media },
      ] },
    ]);
  });

  await t.test("treats titles the viewer may not see as not found", async () => {
    const ready = { assets: { create: { state: "READY" } } };
    const rights = (data) => ({ rights: { create: data } });
    for (const data of [
      { state: "DRAFT" }, { state: "WITHDRAWN" }, { indiaAvailable: false }, { rating: "A" },
      rights({ territory: "IN", startsAt: at(-2 * hour), endsAt: at(-hour) }),
      rights({ territory: "IN", startsAt: at(hour) }),
      rights({ territory: "US", startsAt: at(-hour) }),
      { assets: { create: { state: "PROCESSING" } } },
    ]) {
      const title = await add({ ...ready, ...data });
      const response = await get(title.id);
      assert.equal(response.status, 404, JSON.stringify(data));
      assert.deepEqual(await response.json(), { error: { code: "NOT_FOUND" } });
    }
    assert.equal((await get(randomUUID())).status, 404);
    const invalid = await get("not-a-title");
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: { code: "INVALID_REQUEST" } });
  });

  await t.test("reports an approved, ready trailer but never a draft or unfinished one", async () => {
    const film = await add({ assets: { create: { state: "READY" } } });
    const trailer = async (state, approvedForPreview) => {
      const asset = await db.playableAsset.create({
        data: { titleId: film.id, state, providerLibraryId: "matka-demo", providerVideoId: randomUUID() },
      });
      await db.trailer.create({ data: { titleId: film.id, assetId: asset.id, approvedForPreview } });
    };
    await trailer("READY", false);
    await trailer("PROCESSING", true);
    const before = await detail(film.id);
    assert.equal(before.trailer, false);
    await trailer("READY", true);
    const after = await detail(film.id);
    assert.equal(after.trailer, true);
    // A trailer is never offered as the film itself.
    assert.equal(after.feature.assetId, before.feature.assetId);
  });

  await t.test("allows Play only with paid access and an age declaration, and resumes where the viewer stopped", async () => {
    const film = await add({ assets: { create: { state: "READY", durationSeconds: 600 } } });
    assert.equal((await detail(film.id)).canPlay, false);
    await db.accessGrant.create({ data: { accountId: account.id, reason: "MANUAL", startsAt: at(-hour), endsAt: at(hour) } });
    assert.equal((await detail(film.id)).canPlay, false);
    await db.ageDeclaration.create({ data: { accountId: account.id, copyVersion: "age-v1", declared: true } });
    const { canPlay, feature } = await detail(film.id);
    assert.equal(canPlay, true);
    await db.viewingProgress.create({ data: { profileId: account.id, assetId: feature.assetId, seconds: 240 } });
    assert.deepEqual((await detail(film.id)).feature, { assetId: feature.assetId, minutes: 10, seconds: 240, percent: 40 });
  });

  await t.test("refuses signed-out and suspended viewers", async () => {
    const film = await add({ assets: { create: { state: "READY" } } });
    const denied = async (headers) => {
      const response = await get(film.id, headers);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: { code: "FORBIDDEN" } });
    };
    await denied({});
    await db.account.update({ where: { id: account.id }, data: { suspendedAt: new Date() } });
    await denied({ cookie });
  });
});
