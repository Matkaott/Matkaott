import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { staffServer } from "./test-server.mjs";

test("library drafts preserve ordering and require general-audience trailer approval", async (t) => {
  const { base, cookie } = await staffServer(t);
  const headers = { "Content-Type": "application/json", cookie };
  const created = await fetch(`${base}/api/v1/admin/library`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Library test",
      format: "SERIES",
      languages: ["Hindi"],
      descriptors: ["Family", "Hopeful"],
      indiaAvailable: true,
    }),
  });
  assert.equal(created.status, 201);
  const title = await created.json();
  assert.deepEqual(title.descriptors, ["Family", "Hopeful"]);
  assert.equal(title.indiaAvailable, true);
  t.after(() => fixtureDb.title.delete({ where: { id: title.id } }));

  const metadata = await fetch(`${base}/api/v1/admin/library/${title.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      credits: { cast: "Dev cast" },
      rating: "U",
      descriptors: ["Family", "Hopeful", "Warm"],
      indiaAvailable: true,
      rights: [{ territory: "IN", startsAt: new Date().toISOString() }],
    }),
  });
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json()).rights.length, 1);
  const season = await fetch(`${base}/api/v1/admin/library/${title.id}/seasons`, {
    method: "POST",
    headers,
    body: JSON.stringify({ number: 1, name: "Season one" }),
  });
  assert.equal(season.status, 201);
  const seasonBody = await season.json();
  const episode = await fetch(`${base}/api/v1/admin/library/seasons/${seasonBody.id}/episodes`, {
    method: "POST",
    headers,
    body: JSON.stringify({ number: 1, name: "Episode one" }),
  });
  assert.equal(episode.status, 201);
  const episodeBody = await episode.json();
  const second = await fetch(`${base}/api/v1/admin/library/seasons/${seasonBody.id}/episodes`, {
    method: "POST",
    headers,
    body: JSON.stringify({ number: 2, name: "Next" }),
  });
  assert.equal(second.status, 201);
  const move = await fetch(`${base}/api/v1/admin/library/episodes/${episodeBody.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ number: 2 }),
  });
  assert.equal(move.status, 200);
  assert.equal(
    (await fixtureDb.episode.findUniqueOrThrow({ where: { id: (await second.json()).id } })).number,
    1,
  );
  const asset = await fetch(`${base}/api/v1/admin/library/episodes/${episodeBody.id}/assets`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      providerLibraryId: "dev",
      providerVideoId: "episode-1",
      captions: { en: "https://captions.example/episode-1.vtt" },
    }),
  });
  assert.equal(asset.status, 201);
  const assetBody = await asset.json();
  assert.deepEqual(assetBody.captions, { en: "https://captions.example/episode-1.vtt" });
  const editedCaptions = await fetch(`${base}/api/v1/admin/library/assets/${assetBody.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      captions: {
        en: "https://captions.example/episode-1-revised.vtt",
        hi: "https://captions.example/episode-1-hi.vtt",
      },
    }),
  });
  assert.equal(editedCaptions.status, 200);
  assert.deepEqual((await editedCaptions.json()).captions, {
    en: "https://captions.example/episode-1-revised.vtt",
    hi: "https://captions.example/episode-1-hi.vtt",
  });

  const trailer = await fetch(`${base}/api/v1/admin/library/${title.id}/trailers`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      providerLibraryId: "dev",
      providerVideoId: "trailer-1",
    }),
  });
  assert.equal(trailer.status, 201);
  const trailerBody = await trailer.json();
  assert.equal(trailerBody.approvedForPreview, false);
  const prematureApproval = await fetch(`${base}/api/v1/admin/library/trailers/${trailerBody.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ approvedForPreview: true }),
  });
  assert.equal(prematureApproval.status, 400);
  await fixtureDb.playableAsset.update({
    where: { id: trailerBody.asset.id },
    data: { state: "READY", durationSeconds: 30 },
  });
  await fixtureDb.title.update({ where: { id: title.id }, data: { state: "READY" } });
  const approvedTrailer = await fetch(`${base}/api/v1/admin/library/trailers/${trailerBody.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ approvedForPreview: true }),
  });
  assert.equal(approvedTrailer.status, 200);
  assert.equal((await approvedTrailer.json()).approvedForPreview, true);

  const list = await fetch(`${base}/api/v1/admin/library`, {
    headers: { cookie },
  });
  assert.equal(list.status, 200);
  const row = (await list.json()).items.find((item) => item.id === title.id);
  assert.equal(row.name, "Library test");
  assert.equal(row._count.seasons, 1);
  const artwork = await sharp({
    create: {
      width: 32,
      height: 32,
      channels: 3,
      background: { r: 255, g: 80, b: 20 },
    },
  })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("altText", "A warm test square");
  form.set("file", new File([artwork], "test.png", { type: "image/png" }));
  const uploaded = await fetch(`${base}/api/v1/admin/library/${title.id}/artwork`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  assert.equal(uploaded.status, 201);
  const art = await uploaded.json();
  assert.equal(art.crops.length, 4);
  const image = await fetch(`${base}${art.crops[0].url}`, {
    headers: { cookie },
  });
  assert.equal(image.status, 200);
  assert.match(image.headers.get("cache-control"), /no-store/);
});
