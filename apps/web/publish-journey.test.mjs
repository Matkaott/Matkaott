import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { staffSession, webServer } from "./test-server.mjs";

test("an editor submits a film and a publisher releases it", { timeout: 60000 }, async (t) => {
  const base = await webServer(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const title = await fixtureDb.title.create({
    data: {
      name: `Release ${randomUUID()}`,
      format: "MOVIE",
      rating: "A",
      descriptors: ["Gentle tones"],
      indiaAvailable: true,
      rights: { create: { territory: "IN", startsAt: new Date(Date.now() - 60000) } },
      assets: { create: { state: "READY", providerLibraryId: "development", providerVideoId: randomUUID() } },
    },
  });
  t.after(() => fixtureDb.title.delete({ where: { id: title.id } }));

  async function open(role) {
    const [name, value] = (await staffSession(role)).cookie.split("=");
    const context = await browser.newContext();
    await context.addCookies([
      { name, value, domain: new URL(base).hostname, path: "/", secure: true, httpOnly: true },
    ]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(`${base}/admin/workspace#catalogue.read`);
    await page.getByText(title.name, { exact: true }).click();
    await page.getByRole("heading", { name: "Publication" }).waitFor();
    return { page, button: (label) => page.getByRole("button", { name: label, exact: true }) };
  }

  const editor = await open("content");
  await editor.page.getByText("U rating: missing").waitFor();
  assert.equal(await editor.button("Publish").count(), 0);
  await editor.page.getByLabel("Rating").fill("U");
  assert.ok(await editor.button("Submit for review").isDisabled());
  await editor.button("Update metadata").click();
  await editor.page.getByText("U rating: ready").waitFor();
  await editor.page.getByLabel("Publication note").fill("Ready for release");
  await editor.button("Submit for review").click();
  await editor.page.getByText("Submitted for review.").waitFor();

  const publisher = await open("publisher");
  await publisher.page.getByText("Ready for release").waitFor();
  assert.equal(await publisher.button("Submit for review").count(), 0);

  // The editor changes the title after the publisher opened it.
  await editor.page.getByLabel("Synopsis").fill("A late change");
  await editor.button("Update metadata").click();
  await editor.page.getByText("Metadata updated.").waitFor();
  await publisher.button("Publish").click();
  await publisher.page.getByText(/changed after you opened it/).waitFor();
  await publisher.page.getByText("A late change").waitFor();
  assert.ok(await publisher.button("Schedule release").isDisabled());
  await publisher.page.getByLabel(/Release time/).fill("2099-01-01T10:00");
  await publisher.button("Schedule release").click();
  await publisher.page.getByText("Release scheduled.").waitFor();
  const { publishAt } = await fixtureDb.title.findUniqueOrThrow({ where: { id: title.id } });
  assert.equal(publishAt.toISOString(), "2099-01-01T04:30:00.000Z");
  await publisher.page.getByText(/^Releases .*10:00.* IST$/).waitFor();

  await publisher.button("Publish").click();
  await publisher.page.getByText("Title published.").waitFor();
  assert.equal(await publisher.button("Publish").count(), 0);

  await editor.page.reload();
  await editor.page.getByText(title.name, { exact: true }).click();
  await editor.page.getByText(/Only staff with publishing permission can edit/).waitFor();
  assert.equal(await editor.button("Update metadata").count(), 0);

  await publisher.button("Withdraw").click();
  await publisher.page.getByText("Title withdrawn.").waitFor();
});
