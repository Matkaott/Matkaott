import assert from "node:assert/strict";
import { randomUUID, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { test } from "node:test";
import next from "next";
import { generateSecret, generate } from "otplib";
import { fixtureDb } from "../../packages/database/fixtures.mjs";
import { db } from "@matka/database";

const scryptAsync = promisify(scrypt);
async function passwordDigest(password) {
  const salt = "staff-test-salt";
  const key = await scryptAsync(password, salt, 32, { N: 16_384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt}$${key.toString("hex")}`;
}
test("staff password, per-staff MFA, permission denial and grant revocation", async t => {
  const email = `staff-${randomUUID()}@example.test`;
  const secret = generateSecret();
  const role = await fixtureDb.staffRole.findUnique({ where: { key: "content" } });
  assert.ok(role);
  const staff = await fixtureDb.staffIdentity.create({ data: {
    email, displayName: "Content Test", passwordDigest: await passwordDigest("correct horse battery staple"),
    mfaEnabled: true, mfaSecret: secret,
  } });
  await fixtureDb.staffRoleGrant.create({ data: { staffId: staff.id, roleId: role.id } });

  const app = next({ dev: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await app.close();
    await fixtureDb.staffIdentity.delete({ where: { id: staff.id } });
    await fixtureDb.$disconnect();
    await db.$disconnect();
  });

  const signIn = password => fetch(`${base}/api/v1/admin/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal((await signIn("incorrect password")).status, 403);
  const login = await signIn("correct horse battery staple");
  assert.equal(login.status, 202);
  const challengeId = (await login.json()).challengeId;
  const submit = code => fetch(`${base}/api/v1/admin/mfa`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId, code }),
  });
  const code = await generate({ secret });
  assert.equal((await submit(code === "000000" ? "111111" : "000000")).status, 403);
  const mfa = await submit(code);
  assert.equal(mfa.status, 200);
  assert.equal((await submit(code)).status, 403);
  assert.match(mfa.headers.get("set-cookie"), /Secure/i);
  const cookie = mfa.headers.get("set-cookie").split(";", 1)[0];

  const deniedAdmin = await fetch(`${base}/admin`, { headers: { cookie } });
  assert.equal(deniedAdmin.status, 403);
  const upload = await fetch(`${base}/api/v1/admin/uploads`, { method: "POST", headers: { cookie } });
  assert.equal(upload.status, 503);
  assert.equal((await upload.json()).error.retryAfterSeconds, 60);
  await assert.rejects(db.staffRoleGrant.delete({
    where: { staffId_roleId: { staffId: staff.id, roleId: role.id } },
  }), /permission denied/i);

  await fixtureDb.staffRoleGrant.delete({ where: { staffId_roleId: { staffId: staff.id, roleId: role.id } } });
  const revoked = await fetch(`${base}/api/v1/admin/uploads`, { method: "POST", headers: { cookie } });
  assert.equal(revoked.status, 403);
  const audit = await fixtureDb.staffAuditRecord.findMany({ where: { actorStaffId: staff.id } });
  assert.ok(audit.some(record => record.outcome === "DENIED"));
  assert.ok(audit.some(record => record.action === "admin.upload.request" && record.outcome === "FAILURE"));
  for (const sensitive of [email, secret, cookie, "correct horse battery staple", staff.passwordDigest]) {
    assert.ok(!JSON.stringify(audit).includes(sensitive));
  }
});
