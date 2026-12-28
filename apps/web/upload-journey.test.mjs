import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { fakeBunny } from "./fake-bunny.mjs";
import { staffServer } from "./test-server.mjs";

test("staff upload a video, lose the connection and continue after a reload", async (t) => {
  const bunny = await fakeBunny(t);
  const { base, cookie } = await staffServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  const [name, value] = cookie.split("=");
  await context.addCookies([{ name, value, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true }]);
  const title = await fixtureDb.title.create({ data: { name: `Upload ${randomUUID()}`, format: "MOVIE" } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const button = (label) => page.getByRole("button", { name: label, exact: true });
  await page.goto(`${base}/admin/library/${title.id}#video`);
  await button("Add video").click();

  // Large enough for three pieces. The stand-in never looks inside.
  const piece = 8 * 1024 * 1024;
  const size = 2.5 * piece;
  const folder = mkdtempSync(join(tmpdir(), "matka-upload-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "film.webm");
  writeFileSync(file, Buffer.alloc(size));
  const choose = () => page.getByLabel("Video file").setInputFiles(file);
  await page.getByLabel("Video file").waitFor();
  assert.ok(await button("Start upload").isDisabled());
  bunny.failCreate = true;
  await choose();
  await button("Start upload").click();
  await page.getByText("The upload service is unavailable. Retry soon.").waitFor();
  bunny.failCreate = false;

  // Bunny drops the connection part way and stays away, then the page is reloaded.
  bunny.cutAfter = 1.5 * piece;
  await button("Retry upload").click();
  while (bunny.cutAfter) await page.waitForTimeout(50);
  await button("Pause upload").click();
  await button("Resume upload").waitFor();
  const [video] = bunny.videos.values();
  assert.equal(video.offset, piece, "the first piece is safe");
  bunny.offline = false;
  await page.reload();
  const tab = (label) => page.getByRole("tab", { name: label, exact: true }).click();
  const synopsis = page.getByLabel("Synopsis");
  await tab("Details");
  await synopsis.fill("Typed during the upload");
  await tab("Video and captions");
  await choose();
  await button("Start upload").click();
  await page.getByText("The provider is processing the video.").waitFor();
  assert.deepEqual(video.pieces, [0, piece, piece, 2 * piece], "only the missing pieces are sent");
  assert.equal(video.offset, size);
  assert.equal(bunny.videos.size, 1);

  const asset = await fixtureDb.playableAsset.findFirstOrThrow({ where: { titleId: title.id } });
  assert.equal(asset.providerVideoId, video.guid);
  // Neither the end of an upload nor a status check may discard unsaved details.
  await button("Check status").click();
  await page.getByText("Save your changes before checking the video.").waitFor();
  assert.equal(await synopsis.inputValue(), "Typed during the upload");
  await tab("Details");
  await button("Update metadata").click();
  await page.getByText("Metadata updated.").waitFor();
  await tab("Video and captions");

  // A video that fails processing can be replaced without a reload.
  await fixtureDb.playableAsset.update({ where: { id: asset.id }, data: { state: "FAILED" } });
  await button("Check status").click();
  await page.getByText("The provider could not process this video. Try again or choose another file.").waitFor();
  // One that outlasts the permission it began with is lost, so staff are told before it starts again.
  await page.route("**/tusupload/**", async (route) => {
    const second = [...bunny.videos.values()].at(-1);
    if (second.offset === piece) second.keptUntil = 0;
    await route.continue();
  });
  await button("Retry upload").click();
  await page.getByText("This upload took longer than an hour and has to start again. Try a faster connection.").waitFor();
  await page.unroute("**/tusupload/**");
  await button("Retry upload").click();
  await page.getByText("The provider is processing the video.").waitFor();
  assert.deepEqual([...bunny.videos.values()].at(-1).pieces, [0, 0, piece, 2 * piece]);
  const replaced = await fixtureDb.playableAsset.findUniqueOrThrow({ where: { id: asset.id } });
  assert.notEqual(replaced.providerVideoId, video.guid);
  assert.equal(bunny.videos.get(replaced.providerVideoId).offset, size);
  assert.equal((await fixtureDb.title.findUniqueOrThrow({ where: { id: title.id } })).state, "DRAFT");
});
