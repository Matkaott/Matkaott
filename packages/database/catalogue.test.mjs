import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { db } from "./dist/index.js";

after(() => db.$disconnect());

test("catalogue links titles, seasons, episodes, trailers and playable assets", async (t) => {
  const title = await db.title.create({
    data: {
      name: `Catalogue test ${randomUUID()}`,
      format: "SERIES",
      rating: "A",
      ratingAdvice: "Mature themes",
      state: "READY",
      rights: {
        create: {
          territory: "IN",
          startsAt: new Date("2026-01-01T00:00:00.000Z"),
          endsAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      },
    },
  });
  t.after(() => db.title.delete({ where: { id: title.id } }));

  const season = await db.season.create({
    data: { titleId: title.id, number: 1, name: "Season one" },
  });
  const episode = await db.episode.create({
    data: { seasonId: season.id, number: 1, name: "The beginning" },
  });
  const asset = await db.playableAsset.create({
    data: {
      episodeId: episode.id,
      providerLibraryId: "library-test",
      providerVideoId: `video-${randomUUID()}`,
      state: "READY",
      captions: { en: "captions.vtt" },
    },
  });
  const trailerAsset = await db.playableAsset.create({
    data: {
      titleId: title.id,
      providerLibraryId: "library-test",
      providerVideoId: `trailer-${randomUUID()}`,
      state: "READY",
    },
  });
  await assert.rejects(db.playableAsset.create({ data: {
    titleId: title.id, episodeId: episode.id,
  } }), /check constraint/i);
  await assert.rejects(db.trailer.create({
    data: { titleId: title.id, assetId: asset.id, approvedForPreview: true },
  }), { code: "P2003" });
  await db.trailer.create({
    data: { titleId: title.id, assetId: trailerAsset.id, approvedForPreview: true },
  });

  const loaded = await db.title.findUnique({
    where: { id: title.id },
    include: {
      seasons: { include: { episodes: { include: { assets: true } } } },
      trailers: { include: { asset: true } },
      rights: true,
    },
  });
  assert.equal(loaded?.state, "READY");
  assert.equal(loaded?.rating, "A");
  assert.equal(loaded?.seasons[0]?.episodes[0]?.assets[0]?.id, asset.id);
  assert.equal(loaded?.trailers[0]?.asset.id, trailerAsset.id);
  assert.equal(loaded?.trailers[0]?.approvedForPreview, true);
  assert.equal(loaded?.rights[0]?.territory, "IN");
});

test("season and episode numbers are unique within their parent and positive", async (t) => {
  const title = await db.title.create({
    data: { name: `Ordering test ${randomUUID()}`, format: "SERIES" },
  });
  t.after(() => db.title.delete({ where: { id: title.id } }));
  const season = await db.season.create({ data: { titleId: title.id, number: 1 } });
  await assert.rejects(
    db.season.create({ data: { titleId: title.id, number: 1 } }),
    { code: "P2002" },
  );
  await assert.rejects(
    db.season.create({ data: { titleId: title.id, number: 0 } }),
    /Season_number_check|check constraint|constraint/i,
  );

  await db.episode.create({ data: { seasonId: season.id, number: 1 } });
  await assert.rejects(
    db.episode.create({ data: { seasonId: season.id, number: 1 } }),
    { code: "P2002" },
  );
  await assert.rejects(
    db.episode.create({ data: { seasonId: season.id, number: 0 } }),
    /Episode_number_check|check constraint|constraint/i,
  );
});

test("rights windows reject an end before their start", async (t) => {
  const title = await db.title.create({
    data: { name: `Rights test ${randomUUID()}`, format: "MOVIE" },
  });
  t.after(() => db.title.delete({ where: { id: title.id } }));
  await assert.rejects(
    db.titleRight.create({
      data: {
        titleId: title.id,
        territory: "IN",
        startsAt: new Date("2027-01-01T00:00:00.000Z"),
        endsAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    }),
    /TitleRight_window_check|check constraint|constraint/i,
  );
});
