import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { uploadResponse } from "@matka/contracts/v1";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { fakeBunny } from "./fake-bunny.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

test("staff get an upload authorization for one asset at a time", async (t) => {
  const bunny = await fakeBunny(t);
  const { base, cookie, staffId } = await staffServer(t, "content");
  const post = async (body, as = cookie) => {
    const result = await fetch(`${base}/api/v1/admin/uploads`, {
      method: "POST", headers: { "Content-Type": "application/json", cookie: as }, body: JSON.stringify(body),
    });
    assert.equal(result.headers.get("cache-control"), "no-store");
    return { status: result.status, body: await result.json() };
  };
  const newTitle = (state, asset = {}) => fixtureDb.title.create({
    data: {
      name: `Secret name ${randomUUID()}`, format: "MOVIE", state, assets: { create: asset },
      rating: "U", descriptors: ["Family"], indiaAvailable: true,
      rights: { create: { territory: "IN", startsAt: new Date(Date.now() - 60000) } },
    },
    include: { assets: true },
  });
  const read = (id) => fixtureDb.playableAsset.findUniqueOrThrow({ where: { id } });

  const title = await newTitle("READY");
  const assetId = title.assets[0].id;

  const { cookie: publisher } = await staffSession("publisher");
  assert.equal((await post({ assetId }, publisher)).status, 403, "publishers cannot upload");
  assert.equal((await post({ assetId }, "")).status, 403);
  for (const body of [{}, { assetId: "x" }, { assetId, videoId: randomUUID() }, { assetId: randomUUID() }])
    assert.equal((await post(body)).status, 400);
  assert.equal(bunny.videos.size, 0, "a refused request creates nothing at the provider");

  bunny.failCreate = true;
  assert.equal((await post({ assetId })).status, 503);
  assert.equal((await read(assetId)).providerVideoId, null);
  const refused = await fixtureDb.staffAuditRecord.findFirstOrThrow({
    where: { actorStaffId: staffId, resourceId: title.id }, orderBy: { createdAt: "desc" },
  });
  assert.deepEqual([refused.outcome, refused.reason], ["FAILURE", "Upload provider unavailable"]);
  bunny.failCreate = false;

  const first = await post({ assetId });
  assert.equal(first.status, 201);
  const grant = uploadResponse.parse(first.body);
  assert.equal(grant.libraryId, bunny.library);
  assert.equal(grant.signature,
    createHash("sha256").update(`${bunny.library}${bunny.key}${grant.expires}${grant.videoId}`).digest("hex"));
  assert.ok(grant.expires > Date.now() / 1000 && grant.expires <= Date.now() / 1000 + 3600);
  assert.ok(!JSON.stringify(first.body).includes(bunny.key));
  assert.equal(bunny.videos.get(grant.videoId).title, assetId, "the provider is not told the title name");
  const saved = await read(assetId);
  assert.deepEqual([saved.providerLibraryId, saved.providerVideoId, saved.state], [bunny.library, grant.videoId, "PENDING"]);
  const edited = await fixtureDb.title.findUniqueOrThrow({ where: { id: title.id }, include: { revisions: true } });
  assert.equal(edited.state, "DRAFT", "new video needs approval again");
  assert.deepEqual(edited.revisions.map((r) => r.action), ["asset.upload"]);

  // An interrupted upload continues with the same video and adds no revision.
  await fixtureDb.playableAsset.update({ where: { id: assetId }, data: { state: "UPLOADING" } });
  assert.equal((await post({ assetId })).body.videoId, grant.videoId);
  assert.equal(await fixtureDb.titleRevision.count({ where: { titleId: title.id } }), 1);

  await fixtureDb.playableAsset.update({ where: { id: assetId }, data: { state: "FAILED" } });
  const replaced = (await post({ assetId })).body;
  assert.notEqual(replaced.videoId, grant.videoId, "a failed video is replaced");
  assert.equal((await read(assetId)).state, "PENDING");

  for (const state of ["PROCESSING", "READY", "WITHDRAWN"]) {
    await fixtureDb.playableAsset.update({ where: { id: assetId }, data: { state } });
    assert.equal((await post({ assetId })).status, 400, `${state} accepts no upload`);
  }
  const elsewhere = await newTitle("DRAFT", { providerLibraryId: "matka-demo", providerVideoId: randomUUID() });
  assert.equal((await post({ assetId: elsewhere.assets[0].id })).status, 400, "other libraries are left alone");

  // Two people starting at once share one video, and the spare is removed.
  const shared = (await newTitle("DRAFT")).assets[0].id;
  const before = bunny.videos.size;
  const race = await Promise.all([post({ assetId: shared }), post({ assetId: shared })]);
  const { providerVideoId } = await read(shared);
  for (const { status, body } of race)
    if (status === 201) assert.equal(body.videoId, providerVideoId);
    else assert.deepEqual([status, body.error.code], [409, "STALE_REVISION"]);
  assert.ok(race.some(({ status }) => status === 201));
  assert.equal(bunny.videos.size, before + 1);

  // Video on a released title goes live by itself, so it needs publishing permission.
  const live = await newTitle("PUBLISHED");
  const count = bunny.videos.size;
  assert.equal((await post({ assetId: live.assets[0].id })).status, 403);
  assert.equal(bunny.videos.size, count);
  const { cookie: admin } = await staffSession("super_admin");
  assert.equal((await post({ assetId: live.assets[0].id }, admin)).status, 201);
  assert.equal((await post({ assetId: live.assets[0].id })).status, 403, "nor can an upload to it be resumed");

  const audit = JSON.stringify(await fixtureDb.staffAuditRecord.findMany({ where: { actorStaffId: staffId } }));
  for (const secret of [bunny.key, grant.signature, title.name]) assert.ok(!audit.includes(secret));
  assert.match(audit, /Resumed upload/);
});
