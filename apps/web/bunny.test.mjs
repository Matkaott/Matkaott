import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";

import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const secret = randomUUID();
assert.equal(process.env.MATKA_ENV, "development");
process.env.MATKA_TEST_BUNNY_SECRET = secret;

function headers(body, signature = createHmac("sha256", secret).update(body).digest("hex")) {
  return {
    "Content-Type": "application/json",
    "X-BunnyStream-Signature": signature,
  };
}

test("verified Bunny callbacks reconcile encoding without publishing", async (t) => {
  const base = await webServer(t);
  const library = `library-${randomUUID()}`;
  const video = `video-${randomUUID()}`;
  const finishedId = randomUUID();
  const processingId = randomUUID();
  const failedId = randomUUID();
  const title = await fixtureDb.title.create({ data: { name: "Bunny callback test", format: "MOVIE" } });
  const asset = await fixtureDb.playableAsset.create({
    data: { titleId: title.id, providerLibraryId: library, providerVideoId: video },
  });
  const post = (body, signature) => fetch(`${base}/api/v1/bunny/callbacks`, {
    method: "POST",
    headers: headers(body, signature),
    body,
  });
  const finished = JSON.stringify({ VideoLibraryId: library, VideoGuid: video, Status: 3, EventId: finishedId });
  assert.equal((await post(finished, "bad-signature")).status, 403);

  assert.equal((await post(`${finished} `, headers(finished)["X-BunnyStream-Signature"])).status, 403);
  const ready = await post(`{\n  "VideoLibraryId":"${library}",\n  "VideoGuid":"${video}",\n  "Status":3,\n  "EventId":"${finishedId}"\n}`);
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).state, "READY");
  assert.equal((await fixtureDb.title.findUniqueOrThrow({ where: { id: title.id } })).state, "DRAFT");

  const duplicate = await post(finished);
  assert.equal((await duplicate.json()).duplicate, true);

  const oldProcessing = JSON.stringify({ VideoLibraryId: library, VideoGuid: video, Status: 2, EventId: processingId });
  const outOfOrder = await post(oldProcessing);
  assert.equal(outOfOrder.status, 200);
  assert.deepEqual(await outOfOrder.json(), {
    eventId: processingId,
    assetId: asset.id,
    state: "READY",
    duplicate: false,
    outOfOrder: true,
  });

  const lateFailure = await post(JSON.stringify({ VideoLibraryId: library, VideoGuid: video, Status: 5, EventId: failedId }));
  assert.equal((await lateFailure.json()).state, "READY");
  assert.equal(await fixtureDb.providerEvent.count({ where: { provider: "bunny", eventId: { in: [finishedId, processingId, failedId] } } }), 3);
  assert.equal((await fixtureDb.playableAsset.findUniqueOrThrow({ where: { id: asset.id } })).state, "READY");
  assert.equal((await fixtureDb.title.findUniqueOrThrow({ where: { id: title.id } })).state, "DRAFT");
  process.env.MATKA_ENV = "production";
  t.after(() => { process.env.MATKA_ENV = "development"; });
  assert.equal((await post(finished)).status, 403);
});
