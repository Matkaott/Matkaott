import { setTimeout as delay } from "node:timers/promises";
import { format } from "node:util";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import next from "next";
import { createHash, randomUUID, scryptSync } from "node:crypto";
import { fixtureDb } from "../../packages/database/fixtures.mjs";

test("simultaneous requests share a cooldown and resends supersede old codes", async (t) => {
  const app = next({ dev: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  t.after(async () => {
    server.close();
    await app.close();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const challenge = phone => fetch(`${base}/api/v1/otp/challenges`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }),
  });
  const { db } = await import("@matka/database");
  const local = `98765${Math.floor(10000 + Math.random() * 90000)}`;
  const phone = `+91${local}`;
  assert.equal(await db.loginChallenge.count({ where: { phone } }), 0);
  t.after(() => db.$disconnect());
  t.after(() => fixtureDb.$disconnect());
  const prior = {
    phone, createdAt: new Date(Date.now() - 60000), retryAt: new Date(Date.now() - 30000),
    expiresAt: new Date(Date.now() + 240000), codeDigest: "test-digest",
  };
  const previous = await db.loginChallenge.create({ data: prior });
  process.env.MATKA_MOCK_OTP = "123456";

  const rejectedPhone = `+918876${Math.floor(100000 + Math.random() * 900000)}`;
  const previousSms = process.env.MATKA_MOCK_SMS;
  const failedPhones = [rejectedPhone];
  const output = [];
  const originals = { info: console.info, debug: console.debug, log: console.log, warn: console.warn, error: console.error };
  for (const method of Object.keys(originals)) console[method] = (...args) => output.push(format(...args));
  try {
    process.env.MATKA_MOCK_SMS = "reject";
    const rejected = await challenge(rejectedPhone);
    assert.equal(rejected.status, 503);
    assert.equal(rejected.headers.get("retry-after"), "30");
    assert.deepEqual(await rejected.json(), { error: { code: "UNAVAILABLE", retryAfterSeconds: 30 } });

    const failed = await db.loginChallenge.findFirstOrThrow({
      where: { phone: rejectedPhone }, orderBy: { createdAt: "desc" },
    });
    assert.ok(failed.consumedAt, "a rejected delivery must not leave a usable challenge");
    const verifyFailed = await fetch(`${base}/api/v1/otp/verify`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId: failed.id, code: "123456" }),
    });
    assert.equal(verifyFailed.status, 403);

    const tooSoon = await challenge(rejectedPhone);
    assert.equal(tooSoon.status, 429);
    assert.ok(Number(tooSoon.headers.get("retry-after")) > 0);

    // Exercise a retry after its cooldown without sleeping in the test.
    await fixtureDb.loginChallenge.update({ where: { id: failed.id }, data: { createdAt: new Date(Date.now() - 31000), consumedAt: new Date(Date.now() - 31000), retryAt: new Date(Date.now() - 1000) } });
    delete process.env.MATKA_MOCK_SMS;
    const retried = await challenge(rejectedPhone);
    assert.equal(retried.status, 201);
    assert.deepEqual(Object.keys(await retried.json()).sort(), ["challengeId", "retryAfterSeconds"]);

    // A provider that fails or never answers leaves no usable code and holds nobody else up.
    for (const mode of ["error", "timeout"]) {
      process.env.MATKA_MOCK_SMS = mode;
      const failing = `+918875${Math.floor(100000 + Math.random() * 900000)}`;
      failedPhones.push(failing);
      const pending = challenge(failing);
      if (mode === "timeout") {
        while (!(await db.loginChallenge.count({ where: { phone: failing } }))) await delay(20);
        assert.equal((await challenge(failing)).status, 429, "a second request is answered while the first still waits");
      }
      const failure = await pending;
      assert.equal(failure.status, 503);
      assert.deepEqual(await failure.json(), { error: { code: "UNAVAILABLE", retryAfterSeconds: 30 } });
      const [unsent, ...others] = await db.loginChallenge.findMany({ where: { phone: failing } });
      assert.ok(unsent.consumedAt, `${mode} must not leave a usable challenge`);
      assert.equal(others.length, 0);
    }
  } finally {
    for (const [method, original] of Object.entries(originals)) console[method] = original;
    if (previousSms === undefined) delete process.env.MATKA_MOCK_SMS;
    else process.env.MATKA_MOCK_SMS = previousSms;
  }
  assert.ok(output.every(line => !failedPhones.some(phone => line.includes(phone)) && !line.includes("123456")),
    "OTP and phone values must not be logged during delivery success or failure");

  const responses = await Promise.all([challenge(phone), challenge(local)]);
  const [ok, limited] = responses.sort((a, b) => a.status - b.status);
  assert.equal(ok.status, 201);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  const body = await ok.json();
  assert.deepEqual(Object.keys(body).sort(), ["challengeId", "retryAfterSeconds"]);
  assert.equal(body.retryAfterSeconds, 30);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  const where = { id: body.challengeId };
  const row = await db.loginChallenge.findUniqueOrThrow({ where });
  assert.equal(row.phone, phone);
  assert.notEqual(row.codeDigest, process.env.MATKA_MOCK_OTP);
  assert.equal(row.expiresAt - row.createdAt, 300000);
  assert.ok((await db.loginChallenge.findUniqueOrThrow({ where: { id: previous.id } })).consumedAt);
  await db.loginChallenge.create({ data: { ...prior, createdAt: new Date(Date.now() - 120000) } });
  const capped = await challenge(phone);
  assert.equal(capped.status, 429);
  assert.ok(Number(capped.headers.get("retry-after")) > 30);

  const post = (path, body, cookie = "") => fetch(`${base}/api/v1/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  const verify = (challengeId, code = "123456", cookie) =>
    post("otp/verify", { challengeId, code }, cookie);
  const cookieOf = response => response.headers.get("set-cookie").split(";")[0];
  const digest = cookie => createHash("sha256").update(cookie.split("=")[1]).digest("hex");
  const seed = async (expired = false) => {
    const id = randomUUID();
    await db.loginChallenge.create({ data: {
      ...prior, id, codeDigest: scryptSync("123456", id, 32).toString("hex"),
      expiresAt: new Date(Date.now() + (expired ? -1000 : 240000)),
    } });
    return id;
  };
  assert.equal((await verify("invalid")).status, 400);
  assert.equal((await verify(previous.id)).status, 403);
  assert.equal((await verify(await seed(true))).status, 403);
  const locked = await seed();
  for (let i = 0; i < 5; i++) assert.equal((await verify(locked, "000000")).status, 403);
  assert.equal((await verify(locked)).status, 403);
  assert.equal((await db.loginChallenge.findUniqueOrThrow({ where: { id: locked } })).attempts, 5);
  assert.equal(await db.account.count({ where: { phone } }), 0);

  const [first, replay] = (await Promise.all([verify(row.id), verify(row.id)]))
    .sort((a, b) => a.status - b.status);
  assert.equal(replay.status, 403);
  assert.equal(replay.headers.get("set-cookie"), null);
  assert.deepEqual(await first.json(), { next: "plans" });
  assert.equal(first.headers.get("cache-control"), "no-store");
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) {
    assert.ok(first.headers.get("set-cookie").toLowerCase().includes(flag.toLowerCase()));
  }
  const firstCookie = cookieOf(first);
  const accountId = (await db.account.findUniqueOrThrow({ where: { phone } })).id;
  const active = () => db.deviceSession.findMany({ where: { accountId, revokedAt: null } });
  assert.equal((await active())[0].tokenDigest, digest(firstCookie));
  const rotated = await verify(await seed(), "123456", firstCookie);
  assert.equal(rotated.status, 200);
  assert.notEqual(cookieOf(rotated), firstCookie);
  assert.equal((await active()).length, 1);

  const ids = await Promise.all([seed(), seed()]);
  const admissions = await Promise.all(ids.map(id => verify(id)));
  const pending = admissions.find(r => cookieOf(r).startsWith("__Host-matka-replace="));
  const prompt = await pending.json();
  assert.equal(prompt.next, "replace");
  assert.equal(prompt.devices.length, 2);
  assert.ok(prompt.devices.every(device => !("tokenDigest" in device)));
  assert.equal((await active()).length, 2);
  assert.equal((await post("devices/replace", { deviceId: prompt.devices[0].id }, firstCookie)).status, 403);
  const replace = deviceId => post("devices/replace", { deviceId }, cookieOf(pending));
  assert.equal((await replace(randomUUID())).status, 403);
  const target = prompt.devices[0].id;
  const results = await Promise.all([replace(target), replace(target)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
  assert.ok((await db.deviceSession.findUniqueOrThrow({ where: { id: target } })).revokedAt);
  assert.equal((await active()).length, 2);
  await fixtureDb.accessGrant.create({ data: {
    accountId, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 60000), reason: "MANUAL",
  } });
  const returning = cookieOf(results.find(r => r.ok));
  const other = (await active()).find(device => device.tokenDigest !== digest(returning));
  const renewed = await verify(await seed(), "123456", returning);
  assert.deepEqual(await renewed.json(), { next: "home" });
  assert.deepEqual((await active()).map(device => device.tokenDigest).sort(),
    [other.tokenDigest, digest(cookieOf(renewed))].sort());
  const cookie = cookieOf(renewed);
  const read = path => fetch(`${base}/api/v1/${path}`, { headers: {cookie} });
  const session = await (await read("session")).json();
  assert.equal(session.devices.length, 2);
  assert.equal(session.devices.filter(d=>d.current).length, 1);
  assert.equal((await post("devices/remove",{deviceId: other.id},cookie)).status,200);
  assert.equal((await active()).length,1);
  const title = await fixtureDb.title.create({data:{
    name:"List test",format:"MOVIE",state:"PUBLISHED",indiaAvailable:true,
    rights:{create:{territory:"IN",startsAt:new Date(Date.now()-1000)}},
  }});
  for(let i=0;i<2;i++) assert.equal((await post("watchlist",{titleId:title.id},cookie)).status,204);
  assert.equal((await (await read("watchlist")).json()).items.length,1);
  await fixtureDb.title.update({where:{id:title.id},data:{state:"WITHDRAWN"}});
  assert.equal((await (await read("watchlist")).json()).items.length,0);
  assert.equal((await fetch(`${base}/api/v1/watchlist`,{
    method:"DELETE",headers:{cookie,"Content-Type":"application/json"},body:JSON.stringify({titleId:title.id}),
  })).status,204);
  assert.equal((await post("logout",{},cookie)).status,200);
  assert.equal((await read("session")).status,403);
});
