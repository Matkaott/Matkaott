import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID, scryptSync } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const statuses = (results) => results.map((r) => r.status).sort();
process.env.MATKA_ENV = "development";
process.env.MATKA_MOCK_OTP = "123456";

test("an account never holds more than two devices", async (t) => {
  const base = await webServer(t);
  const post = (path, body, cookie = "", agent = "") => fetch(`${base}/api/v1/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", cookie, "User-Agent": agent }, body: JSON.stringify(body),
  });
  const cookieOf = (response) => response.headers.get("set-cookie")?.split(";")[0] ?? "";

  // An account with this many devices, each signed in and last used at a known time.
  async function viewer(count) {
    const phone = `+917${randomInt(100000000, 999999999)}`;
    const account = await db.account.create({ data: { phone } });
    const devices = [];
    for (let i = 0; i < count; i++) {
      const token = randomBytes(32).toString("base64url");
      const { id } = await db.deviceSession.create({ data: {
        accountId: account.id, tokenDigest: digest(token), deviceLabel: `Device ${i}`,
        createdAt: new Date(Date.now() - 86400000), lastSeenAt: new Date(Date.now() - (i + 1) * 3600000),
        expiresAt: new Date(Date.now() + 86400000),
      } });
      devices.push({ id, cookie: `__Host-matka=${token}` });
    }
    const code = async () => {
      const id = randomUUID();
      await db.loginChallenge.create({ data: {
        id, phone, codeDigest: scryptSync("123456", id, 32).toString("hex"),
        createdAt: new Date(Date.now() - 60000), retryAt: new Date(Date.now() - 30000), expiresAt: new Date(Date.now() + 240000),
      } });
      return id;
    };
    const signIn = async (cookie, agent) => post("otp/verify", { challengeId: await code(), code: "123456" }, cookie, agent);
    const active = () => db.deviceSession.findMany({ where: { accountId: account.id, revokedAt: null }, orderBy: { createdAt: "asc" } });
    return { accountId: account.id, phone, devices, code, signIn, active };
  }

  await t.test("five sign-ins at once admit two and ask the rest to choose", async () => {
    const { code, active } = await viewer(0);
    const ids = await Promise.all([1, 2, 3, 4, 5].map(code));
    const replies = await Promise.all(ids.map((challengeId) => post("otp/verify", { challengeId, code: "123456" })));
    assert.deepEqual(statuses(replies), [200, 200, 200, 200, 200]);
    const next = await Promise.all(replies.map(async (r) => (await r.json()).next));
    assert.deepEqual(next.sort(), ["plans", "plans", "replace", "replace", "replace"]);
    assert.equal((await active()).length, 2);
  });

  await t.test("the prompt shows each device's last activity and which one is streaming", async () => {
    const { accountId, devices, signIn } = await viewer(2);
    const asset = await db.playableAsset.create({ data: { state: "READY", title: { create: { name: "Lease", format: "MOVIE" } } } });
    await db.playbackLease.create({ data: {
      accountId, sessionId: devices[1].id, assetId: asset.id, generation: randomUUID(), tokenDigest: digest("lease"),
      heartbeatAt: new Date(), expiresAt: new Date(Date.now() + 60000),
    } });
    const prompt = await (await signIn()).json();
    const seen = await db.deviceSession.findMany({ where: { accountId }, orderBy: { lastSeenAt: "desc" } });
    assert.deepEqual(prompt.devices.map(({ id, lastSeenAt, streaming }) => ({ id, lastSeenAt, streaming })), [
      { id: devices[0].id, lastSeenAt: seen[0].lastSeenAt.toISOString(), streaming: false },
      { id: devices[1].id, lastSeenAt: seen[1].lastSeenAt.toISOString(), streaming: true },
    ]);
    assert.ok(!JSON.stringify(prompt).includes("Lease"), "the title being watched stays private");
    await db.playbackLease.update({ where: { accountId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.ok((await (await signIn()).json()).devices.every((device) => !device.streaming));
  });

  await t.test("walking away or signing out of the prompt leaves both devices signed in", async () => {
    const { devices, signIn, active } = await viewer(2);
    const before = await active();
    const pending = cookieOf(await signIn());
    assert.match(pending, /^__Host-matka-replace=/);
    assert.equal((await post("logout", {}, pending)).status, 200);
    assert.equal((await post("devices/replace", { deviceId: devices[0].id }, pending)).status, 403);
    assert.deepEqual((await active()).map((d) => d.id), before.map((d) => d.id));
    for (const { cookie } of devices) assert.equal((await fetch(`${base}/api/v1/session`, { headers: { cookie } })).status, 200);
  });

  await t.test("a replacement expires, cannot reach another account and gives no other access", async () => {
    const one = await viewer(2);
    const other = await viewer(2);
    const pending = cookieOf(await one.signIn());
    assert.equal((await post("devices/replace", { deviceId: other.devices[0].id }, pending)).status, 403);
    assert.equal((await fetch(`${base}/api/v1/session`, { headers: { cookie: pending } })).status, 403);
    assert.equal((await post("devices/remove", { deviceId: one.devices[0].id }, pending)).status, 403);
    await db.loginChallenge.updateMany({
      where: { phone: one.phone, replacementDigest: { not: null } }, data: { consumedAt: new Date(Date.now() - 300000) },
    });
    assert.equal((await post("devices/replace", { deviceId: one.devices[0].id }, pending)).status, 403);
    assert.equal((await one.active()).length, 2);
    assert.equal((await other.active()).length, 2);
  });

  await t.test("two waiting devices cannot take the same place", async () => {
    const { devices, signIn, active } = await viewer(2);
    const waiting = [cookieOf(await signIn()), cookieOf(await signIn())];
    const same = await Promise.all(waiting.map((cookie) => post("devices/replace", { deviceId: devices[0].id }, cookie)));
    assert.deepEqual(statuses(same), [200, 403]);
    const loser = waiting[same.findIndex((r) => r.status === 403)];
    assert.equal((await post("devices/replace", { deviceId: devices[1].id }, loser)).status, 200);
    assert.equal((await active()).length, 2);
    for (const { cookie } of devices) assert.equal((await fetch(`${base}/api/v1/session`, { headers: { cookie } })).status, 403);
  });

  await t.test("signed-out and expired devices free their place, and a suspended account gets none", async () => {
    const { accountId, devices, signIn, active } = await viewer(2);
    await db.deviceSession.update({ where: { id: devices[0].id }, data: { expiresAt: new Date() } });
    assert.deepEqual(await (await signIn("", "Mozilla/5.0 (Linux; Android 15) Chrome/140")).json(), { next: "plans" });
    assert.equal((await active()).at(-1).deviceLabel, "Chrome · Android");
    const pending = cookieOf(await signIn());
    await db.account.update({ where: { id: accountId }, data: { suspendedAt: new Date() } });
    assert.equal((await post("devices/replace", { deviceId: devices[1].id }, pending)).status, 403);
    assert.equal((await signIn()).status, 403);
  });

  await t.test("a viewer can remove only their own other device", async () => {
    const one = await viewer(2);
    const other = await viewer(1);
    const remove = (deviceId, cookie = one.devices[0].cookie) => post("devices/remove", { deviceId }, cookie);
    assert.equal((await remove(one.devices[0].id)).status, 403);
    assert.equal((await remove(other.devices[0].id)).status, 403);
    assert.equal((await remove("x")).status, 400);
    assert.equal((await remove(one.devices[1].id, "")).status, 403);
    assert.equal((await one.active()).length, 2);
    assert.equal((await remove(one.devices[1].id)).status, 200);
    assert.equal((await remove(one.devices[1].id)).status, 403);
    assert.equal((await one.active()).length, 1);
  });
});
