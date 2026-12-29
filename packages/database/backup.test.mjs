import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { access, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { backupKey, decryptFrom, encryptTo } from "./backup.mjs";

const key = randomBytes(32);
const content = randomBytes(300000);

async function* chunks(data = content) {
  for (let i = 0; i < data.length; i += 70000) yield data.subarray(i, i + 70000);
}

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), "matka-backup-"));
  t.after(() => rm(path, { recursive: true }));
  return path;
}

async function read(path, withKey = key) {
  const received = [];
  await decryptFrom(path, withKey, (send) =>
    send(async (data) => {
      for await (const chunk of data) received.push(chunk);
    }),
  );
  return Buffer.concat(received);
}

test("a backup comes back whole and never repeats its encryption", async (t) => {
  const dir = await folder(t);
  await encryptTo(join(dir, "a"), key, chunks());
  await encryptTo(join(dir, "b"), key, chunks());
  assert.ok(content.equals(await read(join(dir, "a"))));
  const [a, b] = await Promise.all(["a", "b"].map((name) => readFile(join(dir, name))));
  assert.equal(a.includes(content.subarray(0, 16)), false);
  assert.equal(a.subarray(8).equals(b.subarray(8)), false);
});

test("a wrong key and any damage are refused before data is used", async (t) => {
  const path = join(await folder(t), "backup");
  await encryptTo(path, key, chunks());
  const good = await readFile(path);
  let used = false;
  const refused = (withKey = key) =>
    assert.rejects(
      decryptFrom(path, withKey, () => {
        used = true;
      }),
      /wrong or the backup is damaged|not a/,
    );
  await refused(randomBytes(32));
  // The format name, the nonce, the first and a later byte of data, and the tag.
  for (const at of [0, 8, 20, 200000, good.length - 1]) {
    const bad = Buffer.from(good);
    bad[at] ^= 1;
    await writeFile(path, bad);
    await refused();
  }
  await writeFile(path, good);
  for (const size of [good.length - 1, 100000, 36, 5, 0]) {
    await truncate(path, size);
    await refused();
  }
  assert.equal(used, false);
});

test("a failed backup leaves no file, and an existing file is never replaced", async (t) => {
  const path = join(await folder(t), "backup");
  await assert.rejects(
    encryptTo(
      path,
      key,
      (async function* () {
        yield content;
        throw new Error("dump failed");
      })(),
    ),
    /dump failed/,
  );
  await assert.rejects(access(path), { code: "ENOENT" });
  await writeFile(path, "earlier backup");
  await assert.rejects(encryptTo(path, key, chunks()), { code: "EEXIST" });
  assert.equal(await readFile(path, "utf8"), "earlier backup");
});

test("a missing or malformed key is refused without repeating it", () => {
  for (const value of [undefined, "", "secret-value", `${"a".repeat(63)}g`])
    assert.throws(
      () => backupKey(value),
      (error) => /64 hex/.test(error.message) && !(value && error.message.includes(value)),
    );
  assert.equal(backupKey("ab".repeat(32)).length, 32);
});
