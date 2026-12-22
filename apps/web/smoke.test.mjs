import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import next from "next";

test("viewer is public and staff access is closed", async (t) => {
  process.env.MATKA_ENV ??= "development";
  const app = next({ dev: false });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  t.after(async () => {
    server.close();
    await app.close();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const viewer = await fetch(base);
  assert.equal(viewer.status, 200);
  assert.match(await viewer.text(), /Matka/);
  const staff = await fetch(`${base}/admin`);
  assert.equal(staff.status, 403);
  assert.match(staff.headers.get("cache-control"), /no-store/);
});
