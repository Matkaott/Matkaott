import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import next from "next";

test("viewer is public and staff access is closed", async (t) => {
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
  await t.test("OTP rejects invalid input and refuses unconfigured delivery", async () => {
    assert.equal((await challenge("bad")).status, 400);
    assert.equal((await challenge("9876543210")).status, 503);
    const verify = await fetch(`${base}/api/v1/otp/verify`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeId: crypto.randomUUID(), code: "123456" }),
    });
    assert.equal(verify.status, 503);
    assert.equal(verify.headers.get("set-cookie"), null);
  });

  const viewer = await fetch(base);
  assert.equal(viewer.status, 200);
  assert.match(await viewer.text(), /Matka/);
  const staff = await fetch(`${base}/admin`);
  assert.equal(staff.status, 403);
  assert.match(staff.headers.get("cache-control"), /no-store/);

  await t.test("v1 lists only published plans with bounded pagination", async () => {
    const response = await fetch(`${base}/api/v1/plans?limit=5&offset=10`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), {
      items: [], page: { limit: 5, offset: 10, nextOffset: null },
    });
  });

  await t.test("v1 rejects ambiguous or invalid pagination without reflecting input", async () => {
    for (const query of ["limit=0", "limit=101", "limit=1&limit=2", "offset=-1", "offset=1e3", "token=secret"]) {
      const response = await fetch(`${base}/api/v1/plans?${query}`);
      assert.equal(response.status, 400);
      assert.equal(response.headers.get("retry-after"), null);
      assert.deepEqual(await response.json(), { error: { code: "INVALID_REQUEST" } });
    }
  });

  await t.test("v1 never trusts a caller-supplied staff role", async () => {
    const response = await fetch(`${base}/api/v1/admin/uploads`, {
      method: "POST", headers: { "X-Role": "admin" },
    });
    assert.equal(response.status, 403);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), { error: { code: "FORBIDDEN" } });
  });
});

test("the server response helper is unavailable outside the React server", async () => {
  await assert.rejects(import("./app/api/v1/errors.ts"), /Client Component/);
});
