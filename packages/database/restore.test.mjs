// Backs up the disposable test database and restores it into a new one on the same server.
// Needs the PostgreSQL 18 client programs, and PGHOST, PGPORT, PGUSER and PGPASSWORD for an
// administrator who can create the new database.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fixtureDb } from "./fixtures.mjs";

const program = fileURLToPath(new URL("backup.mjs", import.meta.url));
const source = process.env.MIGRATION_DATABASE_URL;
const key = randomBytes(32).toString("hex");
const { PGHOST, PGPORT, PGUSER, PGPASSWORD } = process.env;
assert.ok(PGHOST && PGPORT && PGUSER && PGPASSWORD, "Set PGHOST, PGPORT, PGUSER and PGPASSWORD");

const psql = (database, text) =>
  execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-d", database], {
    input: text,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).replaceAll("\r", "").trim();
const on = (url, database) => Object.assign(new URL(url), { pathname: `/${database}` }).href;
const cli = (command, path, url, withKey = key) =>
  spawnSync(process.execPath, [program, command, path], {
    env: { ...process.env, MIGRATION_DATABASE_URL: url, MATKA_BACKUP_KEY: withKey },
    encoding: "utf8",
  });

// Everything except the rows: tables, checks, triggers, functions and every permission.
const structure = (url) =>
  execFileSync("pg_dump", ["--schema-only", "--restrict-key=test", "--dbname", url], { encoding: "utf8" });
const tables = `SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`;
function contents(database) {
  const names = psql(database, tables).split("\n");
  const rows = psql(
    database,
    names
      .map((name) => `SELECT count(*) || ' ' || md5(coalesce(string_agg(r::text, '|' ORDER BY r::text), '')) FROM "${name}" r;`)
      .join("\n"),
  ).split("\n");
  return Object.fromEntries(names.map((name, i) => [name, rows[i]]));
}

test("an encrypted backup restores accounts, payments, access and permissions", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "matka-restore-"));
  const path = join(dir, "backup");
  const created = [];
  t.after(async () => {
    for (const name of created) psql("postgres", `DROP DATABASE "${name}" WITH (FORCE)`);
    await rm(dir, { recursive: true });
    await fixtureDb.$disconnect();
  });
  function emptyDatabase() {
    const name = `restore_${randomUUID().replaceAll("-", "")}`;
    psql("postgres", `CREATE DATABASE "${name}" TEMPLATE template0`);
    created.push(name);
    psql(name, "GRANT USAGE, CREATE ON SCHEMA public TO matka_migrate; GRANT USAGE ON SCHEMA public TO matka_app;");
    return name;
  }

  // A viewer who paid, a signed-in device and a signed-in staff member.
  const expiresAt = new Date(Date.now() + 3600000);
  const { id: accountId } = await fixtureDb.account.create({
    data: {
      sessions: { create: { tokenDigest: randomUUID(), deviceLabel: "Phone", expiresAt } },
      challenges: {
        create: {
          phone: "+919876500000",
          codeDigest: randomUUID(),
          retryAt: new Date(Date.now() + 30000),
          expiresAt: new Date(Date.now() + 300000),
        },
      },
    },
  });
  const staff = await fixtureDb.staffIdentity.create({
    data: {
      email: `${randomUUID()}@example.test`,
      displayName: "Restore test",
      passwordDigest: "unused",
      sessions: { create: { tokenDigest: randomUUID(), authzVersion: 1, expiresAt } },
      mfaChallenges: { create: { authzVersion: 1, expiresAt } },
    },
  });
  const plan = await fixtureDb.plan.create({ data: { code: `restore-${randomUUID()}` } });
  const version = await fixtureDb.planVersion.create({ data: { planId: plan.id, version: 1, name: "Month", terms: {} } });
  const money = { amountMinor: 9900, currency: "INR" };
  const length = { durationDays: 30, billingMethod: "PREPAID" };
  const offer = await fixtureDb.offer.create({
    data: { planId: plan.id, planVersionId: version.id, market: "IN", ...money, ...length, terms: {} },
  });
  const quote = await fixtureDb.priceQuote.create({ data: { accountId, offerId: offer.id, ...money, expiresAt } });
  const declaration = await fixtureDb.ageDeclaration.create({ data: { accountId, copyVersion: "age-v1" } });
  const order = await fixtureDb.order.create({
    data: {
      accountId,
      planId: plan.id,
      offerId: offer.id,
      quoteId: quote.id,
      ageDeclarationId: declaration.id,
      requestKey: randomUUID(),
      offerVersion: offer.id,
      acceptedTerms: {},
      status: "PAID",
      paidAt: new Date(),
      ...money,
      ...length,
      paymentAttempts: { create: { attemptNumber: 1, provider: "simulated", status: "SUCCEEDED", ...money } },
      accessGrant: {
        create: { accountId, reason: "PURCHASE", startsAt: new Date(), endsAt: new Date(Date.now() + 30 * 86400000) },
      },
    },
  });

  const saved = cli("backup", path, source);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal((await readFile(path)).includes("+919876500000"), false);
  const sourceName = new URL(source).pathname.slice(1);
  const before = contents(sourceName);

  await t.test("a wrong key or a damaged file changes nothing", async () => {
    const target = emptyDatabase();
    const wrong = cli("restore", path, on(source, target), randomBytes(32).toString("hex"));
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /key is wrong or the backup is damaged/);
    const bad = await readFile(path);
    bad[Math.floor(bad.length / 2)] ^= 1;
    await writeFile(join(dir, "damaged"), bad);
    assert.equal(cli("restore", join(dir, "damaged"), on(source, target)).status, 1);
    assert.equal(psql(target, tables), "");
  });

  await t.test("a restore that fails part way leaves nothing behind", () => {
    const target = emptyDatabase();
    // An index needs this name, and indexes come after the tables and their rows.
    psql(target, `CREATE SEQUENCE "AccessGrant_orderId_key"`);
    const result = cli("restore", path, on(source, target));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /"AccessGrant_orderId_key" already exists[\s\S]*pg_restore failed/);
    assert.equal(psql(target, tables), "");
  });

  await t.test("a backup from an older version restores and signs people out", () => {
    const older = emptyDatabase();
    assert.equal(cli("restore", path, on(source, older)).status, 0);
    // Before playback was added.
    psql(older, `DROP TABLE "PlaybackLease"; UPDATE "DeviceSession" SET "revokedAt" = NULL`);
    const saved = join(dir, "older");
    assert.equal(cli("backup", saved, on(source, older)).status, 0);
    const target = emptyDatabase();
    const result = cli("restore", saved, on(source, target));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(psql(target, `SELECT count(*) FROM "DeviceSession" WHERE "revokedAt" IS NULL`), "0");
  });

  await t.test("a full restore matches, except that everyone is signed out", () => {
    const target = emptyDatabase();
    const result = cli("restore", path, on(source, target));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(structure(on(source, target)), structure(source));
    const after = contents(target);
    const signedOut = ["DeviceSession", "LoginChallenge", "PlaybackLease", "StaffMfaChallenge", "StaffSession"];
    for (const name of signedOut) delete after[name];
    assert.deepEqual(after, Object.fromEntries(Object.entries(before).filter(([name]) => !signedOut.includes(name))));
    assert.equal(
      psql(
        target,
        `SELECT (SELECT count(*) FROM "DeviceSession" WHERE "revokedAt" IS NULL)
          + (SELECT count(*) FROM "StaffSession" WHERE "revokedAt" IS NULL)
          + (SELECT count(*) FROM "LoginChallenge" WHERE "consumedAt" IS NULL)
          + (SELECT count(*) FROM "StaffMfaChallenge" WHERE "consumedAt" IS NULL)
          + (SELECT count(*) FROM "PlaybackLease")`,
      ),
      "0",
    );
    assert.equal(psql(target, `SELECT count(*) FROM "DeviceSession" WHERE "accountId" = '${accountId}'`), "1");
    assert.equal(psql(target, `SELECT count(*) FROM "StaffSession" WHERE "staffId" = '${staff.id}'`), "1");
    assert.equal(psql(target, `SELECT "accountId" FROM "AccessGrant" WHERE "orderId" = '${order.id}'`), accountId);

    // The limits on the app's own role still hold.
    const app = (text) => psql(target, `SET ROLE matka_app; ${text}`);
    assert.match(app(`SELECT count(*) FROM "Account"`), /^[1-9]/);
    app(`UPDATE "Order" SET "updatedAt" = now() WHERE id = '${order.id}'`);
    for (const text of [
      `UPDATE "Order" SET "amountMinor" = 1 WHERE id = '${order.id}'`,
      `DELETE FROM "AccessGrant"`,
      `SELECT * FROM "_prisma_migrations"`,
      "CREATE TABLE probe (id int)",
    ])
      assert.throws(() => app(text), /permission denied/);

    const again = cli("restore", path, on(source, target));
    assert.equal(again.status, 1);
    assert.match(again.stderr, /not empty/);
  });
});
