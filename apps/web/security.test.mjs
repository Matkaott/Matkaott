import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID, scryptSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { generate, generateSecret } from "otplib";
import sharp from "sharp";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { staffServer, staffSession } from "./test-server.mjs";

const api = "app/api/v1";
const digest = (value) => createHash("sha256").update(value).digest("hex");

// Every route file, so a new route without a check fails here.
const routes = readdirSync(api, { recursive: true })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith("route.ts"))
  .flatMap((file) => {
    const source = readFileSync(`${api}/${file}`, "utf8");
    const methods = ["GET", "POST", "PATCH", "PUT", "DELETE"].filter((method) =>
      new RegExp(`export (async )?function ${method}\\b|export (const|\\{)[^;]*\\b${method}\\b`).test(source));
    assert.ok(methods.length, `no method found in ${file}`);
    const path = file.replace(/\/route\.ts$/, "").replace(/\[(\w+)\]/g, (_, name) =>
      name === "kind" ? "poster" : name === "action" ? (file.includes("library") ? "submit" : file.includes("home") ? "schedule" : "sessions") : randomUUID());
    return methods.map((method) => ({ method, path }));
  });

test("sign-in, permissions and browser protections", async (t) => {
  const { base, cookie } = await staffServer(t);
  const call = (method, path, { body, cookie = "", headers = {} } = {}) => fetch(`${base}/api/v1/${path}`, {
    method, redirect: "manual",
    headers: { cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...headers },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  // Some routes check the form of a request before the person, so give those a well-formed one.
  const bodies = { "admin/subscribers": { accountId: randomUUID(), action: "suspend", reason: "Security test" } };

  await t.test("every staff route refuses strangers, viewers and staff without permission", async () => {
    const open = new Set(["admin/login", "admin/logout", "admin/mfa"]);
    const own = new Set(["admin/workspace", "admin/overview"]);
    const nobody = await staffSession("content");
    await db.staffRoleGrant.deleteMany({ where: { staffId: nobody.staffId } });
    const { authzVersion } = await db.staffIdentity.findUniqueOrThrow({ where: { id: nobody.staffId } });
    await db.staffSession.updateMany({ where: { staffId: nobody.staffId }, data: { authzVersion, revokedAt: null } });
    const token = randomBytes(32).toString("base64url");
    await db.deviceSession.create({ data: {
      account: { create: {} }, tokenDigest: digest(token), deviceLabel: "viewer", expiresAt: new Date(Date.now() + 3600000),
    } });
    const staffRoutes = routes.filter(({ path }) => path.startsWith("admin/") && !open.has(path));
    assert.ok(staffRoutes.length > 30);
    const wrong = [];
    for (const { method, path } of staffRoutes) {
      const body = bodies[path];
      const people = {
        stranger: "", "viewer cookie": `__Host-matka=${token}`, "viewer token as staff": `__Host-matka-staff=${token}`,
        ...(own.has(path) ? {} : { "no permission": nobody.cookie }),
      };
      for (const [who, cookie] of Object.entries(people)) {
        const { status } = await call(method, path, { body, cookie });
        if (status !== 403) wrong.push(`${method} ${path} gave ${who} ${status}`);
      }
      const { status } = await call(method, path, { body, cookie, headers: { "Sec-Fetch-Site": "cross-site" } });
      if (status !== 403) wrong.push(`${method} ${path} answered another site with ${status}`);
    }
    assert.deepEqual(wrong, []);
    const { permissions } = await (await call("GET", "admin/workspace", { cookie: nobody.cookie })).json();
    assert.deepEqual(permissions, []);
  });

  await t.test("every viewer route needs a signed-in viewer", async () => {
    const open = new Set(["otp/challenges", "otp/verify", "devices/replace", "logout", "bunny/callbacks", "payments/simulated/notify", "plans"]);
    const wrong = [];
    for (const { method, path } of routes.filter(({ path }) => !path.startsWith("admin/") && !open.has(path))) {
      const body = path === "devices/remove" ? { deviceId: randomUUID() } : path === "playback/sessions" ? { assetId: randomUUID() } : undefined;
      for (const cookie of ["", `__Host-matka=${randomBytes(32).toString("base64url")}`]) {
        const { status } = await call(method, path, { body, cookie });
        if (status !== 403) wrong.push(`${method} ${path} ${status}`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  await t.test("a staff session ends when it expires, is revoked, or its owner is disabled", async () => {
    const works = async (staff) => (await call("GET", "admin/workspace", { cookie: staff.cookie })).status;
    for (const end of [
      ({ staffId }) => db.staffSession.updateMany({ where: { staffId }, data: { createdAt: new Date(0), expiresAt: new Date(1) } }),
      ({ staffId }) => db.staffSession.updateMany({ where: { staffId }, data: { revokedAt: new Date() } }),
      ({ staffId }) => db.staffIdentity.update({ where: { id: staffId }, data: { disabledAt: new Date() } }),
      ({ staffId }) => db.staffRoleGrant.deleteMany({ where: { staffId } }),
      ({ cookie }) => call("POST", "admin/logout", { cookie }),
    ]) {
      const staff = await staffSession("support");
      assert.equal(await works(staff), 200);
      await end(staff);
      assert.equal(await works(staff), 403);
    }
  });

  const password = "correct horse battery staple";
  async function staffMember() {
    const mfaSecret = generateSecret();
    const staff = await db.staffIdentity.create({ data: {
      email: `${randomUUID()}@example.test`, displayName: "Guess target", mfaEnabled: true, mfaSecret,
      passwordDigest: `scrypt$16384$8$1$salt$${scryptSync(password, "salt", 32).toString("hex")}`,
    } });
    const login = (attempt = password) => call("POST", "admin/login", { body: { email: staff.email, password: attempt } });
    const code = async (challengeId, code) => (await call("POST", "admin/mfa", { body: { challengeId, code } })).status;
    const age = () => db.staffAuditRecord.updateMany({ where: { actorStaffId: staff.id }, data: { createdAt: new Date(Date.now() - 16 * 60000) } });
    return { ...staff, login, code, age };
  }

  await t.test("password guessing is cut off for a while, without saying so", async () => {
    const staff = await staffMember();
    const other = await staffMember();
    for (let i = 0; i < 10; i++) assert.equal((await staff.login(`wrong password ${i}`)).status, 403);
    const blocked = await staff.login();
    assert.equal(blocked.status, 403);
    assert.deepEqual(await blocked.json(), { error: { code: "FORBIDDEN" } });
    assert.equal((await other.login()).status, 202, "one account's guesses do not lock another");
    // Guesses made while locked do not keep the owner out for longer.
    await staff.age();
    await db.staffAuditRecord.updateMany({
      where: { actorStaffId: staff.id, reason: "Invalid credentials" }, data: { createdAt: new Date(Date.now() - 14 * 60000) },
    });
    for (let i = 0; i < 10; i++) assert.equal((await staff.login(`still guessing ${i}`)).status, 403);
    await db.staffAuditRecord.updateMany({
      where: { actorStaffId: staff.id, createdAt: { lt: new Date(Date.now() - 13 * 60000) } }, data: { createdAt: new Date(Date.now() - 16 * 60000) },
    });
    assert.equal((await staff.login()).status, 202);
    const records = await db.staffAuditRecord.findMany({ where: { actorStaffId: staff.id } });
    assert.ok(records.some(({ reason }) => reason === "Too many attempts"));
    assert.ok(!JSON.stringify(records).includes(staff.email));
  });

  await t.test("authenticator codes cannot be guessed by asking for new challenges", async () => {
    const staff = await staffMember();
    const right = await generate({ secret: staff.mfaSecret });
    const wrong = right === "000000" ? "111111" : "000000";
    const open = async () => (await (await staff.login()).json()).challengeId;
    const challenges = [await open(), await open(), await open()];
    for (const id of challenges.slice(0, 2)) for (let i = 0; i < 5; i++) assert.equal(await staff.code(id, wrong), 403);
    assert.equal(await staff.code(challenges[2], right), 403);
    assert.equal(await staff.code(await open(), right), 403);
    await db.staffMfaChallenge.updateMany({ where: { staffId: staff.id }, data: { createdAt: new Date(Date.now() - 16 * 60000) } });
    assert.equal(await staff.code(await open(), await generate({ secret: staff.mfaSecret })), 200);
  });

  await t.test("pages cannot be framed and responses carry browser protections", async () => {
    for (const path of ["/", "/admin/overview", "/api/v1/plans"]) {
      const { headers } = await fetch(base + path);
      assert.match(headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/, path);
      assert.equal(headers.get("x-frame-options"), "DENY");
      assert.equal(headers.get("x-content-type-options"), "nosniff");
      assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
      assert.match(headers.get("strict-transport-security") ?? "", /max-age=31536000/);
      assert.equal(headers.get("x-powered-by"), null);
    }
  });

  await t.test("artwork must really be the image it claims to be", async () => {
    const title = await db.title.create({ data: { name: "Artwork check", format: "MOVIE" } });
    const upload = async (bytes, type = "image/png") => {
      const form = new FormData();
      form.set("file", new File([bytes], "art.png", { type }));
      form.set("altText", "Test");
      return (await fetch(`${base}/api/v1/admin/library/${title.id}/artwork`, { method: "POST", headers: { cookie }, body: form })).status;
    };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900"/></svg>`;
    assert.equal(await upload(svg), 400, "an SVG named PNG");
    const png = (size) => sharp({ create: { width: size, height: size, channels: 3, background: "red" } }).png().toBuffer();
    assert.equal(await upload(await png(9000)), 400, "a small file that unpacks to 81 megapixels");
    assert.equal(await upload(await png(900)), 201);
    assert.equal(await upload(await png(900), "image/jpeg"), 400, "a PNG named JPEG");
  });

  await t.test("a database failure in My List is reported as unavailable", async () => {
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    await db.account.create({ data: {
      phone: `+918${randomInt(100000000, 999999999)}`,
      sessions: { create: { tokenDigest: digest(token), deviceLabel: "list", expiresAt: new Date(now + 3600000) } },
      grants: { create: { reason: "MANUAL", startsAt: new Date(now - 1000), endsAt: new Date(now + 3600000) } },
    } });
    const title = await db.title.create({ data: {
      name: "List failure", format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
      rights: { create: { territory: "IN", startsAt: new Date(now - 1000) } },
    } });
    await db.$executeRaw`ALTER TABLE "WatchlistEntry" ADD CONSTRAINT "test_list_failure" CHECK (false) NOT VALID`;
    try {
      const response = await call("POST", "watchlist", { body: { titleId: title.id }, cookie: `__Host-matka=${token}` });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error.code, "UNAVAILABLE");
    } finally {
      await db.$executeRaw`ALTER TABLE "WatchlistEntry" DROP CONSTRAINT "test_list_failure"`;
    }
  });
});
