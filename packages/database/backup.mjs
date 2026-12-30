// Encrypted backup and restore with the PostgreSQL 18 client programs. See .docs/recovery.md.
//   node packages/database/backup.mjs backup <new file>
//   node packages/database/backup.mjs restore <file>     (into an empty, provisioned database)
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { open, rm } from "node:fs/promises";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { databaseUrl } from "./dist/connection.js";

// File layout: format name, 12-byte nonce, AES-256-GCM data, 16-byte tag.
const format = Buffer.from("MATKABK1");
const start = format.length + 12;
const tagLength = 16;

export function backupKey(value) {
  if (!/^[0-9a-f]{64}$/i.test(value ?? "")) throw new Error("Set MATKA_BACKUP_KEY to 64 hex characters");
  return Buffer.from(value, "hex");
}

export async function encryptTo(path, key, source) {
  // "wx" refuses an existing file, so a backup never replaces another one.
  const file = await open(path, "wx", 0o600);
  try {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(format);
    await file.writeFile(Buffer.concat([format, nonce]));
    await pipeline(source, cipher, async (data) => {
      for await (const chunk of data) await file.writeFile(chunk);
    });
    await file.writeFile(cipher.getAuthTag());
    await file.sync();
    await file.close();
  } catch (error) {
    await file.close();
    await rm(path, { force: true });
    throw error;
  }
}

// Reads the whole file and checks it before `use` receives any of it.
export async function decryptFrom(path, key, use) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(start);
    const tag = Buffer.alloc(tagLength);
    if (size <= start + tagLength) throw new Error("This is not a complete Matka backup");
    await file.read(header, 0, start, 0);
    await file.read(tag, 0, tagLength, size - tagLength);
    if (!header.subarray(0, format.length).equals(format)) throw new Error("This is not a Matka backup");
    const read = (sink) =>
      pipeline(
        file.createReadStream({ start, end: size - tagLength - 1, autoClose: false }),
        createDecipheriv("aes-256-gcm", key, header.subarray(format.length)).setAAD(format).setAuthTag(tag),
        sink,
      );
    await read(new Writable({ write: (_chunk, _encoding, done) => done() })).catch(() => {
      throw new Error("The key is wrong or the backup is damaged. Nothing was restored.");
    });
    await use(read);
  } finally {
    await file.close();
  }
}

// The password goes through the environment, because other users can read a command line.
function run(program, args, stdio) {
  const url = new URL(databaseUrl(process.env.MIGRATION_DATABASE_URL, "matka_migrate"));
  const child = spawn(program, args, {
    stdio,
    env: {
      ...process.env,
      MATKA_BACKUP_KEY: undefined,
      PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
      PGPORT: url.port || "5432",
      PGUSER: url.username,
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      ...(url.searchParams.has("sslmode") && { PGSSLMODE: url.searchParams.get("sslmode") }),
    },
  });
  const done = new Promise((resolve, reject) => {
    child.on("error", () => reject(new Error(`Could not start ${program}`)));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${program} failed`))));
  });
  // Awaited later. This keeps an early failure from ending the process first.
  done.catch(() => {});
  return { child, done };
}

async function sql(text) {
  const { child, done } = run("psql", ["-XAtq", "--single-transaction", "-v", "ON_ERROR_STOP=1", "-c", text], [
    "ignore",
    "pipe",
    "inherit",
  ]);
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  await done;
  return output.trim();
}

async function* dump() {
  const { child, done } = run("pg_dump", ["--format=custom", "--no-password"], ["ignore", "pipe", "inherit"]);
  yield* child.stdout;
  // A dump that fails part way still ends its output, so the exit code decides.
  await done;
}

export const backup = (path, key) => encryptTo(path, key, dump());

// Sign-ins that ended after the backup would otherwise work again. A backup from an older version
// may not have every table yet.
const endSessions = `DO $$
BEGIN
  IF to_regclass('public."PlaybackLease"') IS NOT NULL THEN DELETE FROM public."PlaybackLease"; END IF;
  IF to_regclass('public."DeviceSession"') IS NOT NULL THEN
    UPDATE public."DeviceSession" SET "revokedAt" = now() WHERE "revokedAt" IS NULL;
    UPDATE public."LoginChallenge" SET "consumedAt" = now() WHERE "consumedAt" IS NULL;
  END IF;
  IF to_regclass('public."StaffSession"') IS NOT NULL THEN
    UPDATE public."StaffSession" SET "revokedAt" = now() WHERE "revokedAt" IS NULL;
    UPDATE public."StaffMfaChallenge" SET "consumedAt" = now() WHERE "consumedAt" IS NULL;
  END IF;
END $$`;

export async function restore(path, key) {
  await decryptFrom(path, key, async (read) => {
    const tables = await sql(
      "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm')",
    );
    if (tables !== "0") throw new Error("The database is not empty. Restore into a new one.");
    const { child, done } = run(
      "pg_restore",
      ["--single-transaction", "--exit-on-error", "--no-password", "--dbname", ""],
      ["pipe", "inherit", "inherit"],
    );
    // If pg_restore stops early its own error matters, not the broken pipe.
    const sent = read(child.stdin).catch((error) => error);
    await done;
    const error = await sent;
    if (error) throw error;
  });
  await sql(endSessions);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, path, ...rest] = process.argv.slice(2);
  const action = { backup, restore }[command];
  try {
    if (!action || !path || rest.length) throw new Error("Usage: backup.mjs backup|restore <file>");
    const began = Date.now();
    await action(path, backupKey(process.env.MATKA_BACKUP_KEY));
    console.log(`${command} finished in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
