import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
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

  const file = "media/1-360.webm";
  const { size } = statSync(file);
  const choose = () => page.getByLabel("Video file").setInputFiles(file);
  await page.getByLabel("Video file").waitFor();
  assert.ok(await button("Start upload").isDisabled());
  bunny.failCreate = true;
  await choose();
  await button("Start upload").click();
  await page.getByText("The upload service is unavailable. Retry soon.").waitFor();
  bunny.failCreate = false;

  // Bunny drops the connection part way and stays away, then the page is reloaded.
  await page.route("**/tusupload/**", (route) => (bunny.cutAfter ? route.continue() : route.abort()));
  bunny.cutAfter = Math.floor(size / 2);
  await button("Retry upload").click();
  while (bunny.cutAfter) await page.waitForTimeout(50);
  await button("Pause upload").click();
  await button("Resume upload").waitFor();
  const [video] = bunny.videos.values();
  const received = video.offset;
  assert.ok(received >= size / 2 && received < size);
  await page.unroute("**/tusupload/**");
  await page.reload();
  const tab = (label) => page.getByRole("tab", { name: label, exact: true }).click();
  const synopsis = page.getByLabel("Synopsis");
  await tab("Details");
  await synopsis.fill("Typed during the upload");
  await tab("Video and captions");
  await choose();
  await button("Start upload").click();
  await page.getByText("The provider is processing the video.").waitFor();
  assert.equal(video.resumedAt, received, "only the missing part is sent");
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
  // An upload interrupted for longer than its permission lasts starts again by itself.
  bunny.cutAfter = Math.floor(size / 2);
  await page.route("**/tusupload/**", (route) => (bunny.cutAfter ? route.continue() : route.abort()));
  await button("Retry upload").click();
  while (bunny.cutAfter) await page.waitForTimeout(50);
  const second = [...bunny.videos.values()].at(-1);
  second.keptUntil = 0;
  await page.unroute("**/tusupload/**");
  await page.getByText("The provider is processing the video.").waitFor();
  assert.equal(second.resumedAt, 0);
  const replaced = await fixtureDb.playableAsset.findUniqueOrThrow({ where: { id: asset.id } });
  assert.notEqual(replaced.providerVideoId, video.guid);
  assert.equal(bunny.videos.get(replaced.providerVideoId).offset, size);
  assert.equal((await fixtureDb.title.findUniqueOrThrow({ where: { id: title.id } })).state, "DRAFT");
});
