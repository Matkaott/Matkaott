import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

// A local stand-in for a Bunny storage zone, following https://bunny.net/docs/storage/http.
// It never contacts Bunny.
export async function fakeStorage(t) {
  const storage = { zone: `matka-${randomUUID()}`, key: randomUUID(), files: new Map(), failAfter: Infinity };
  const server = createServer(async (request, response) => {
    const reply = (status, headers, body) => response.writeHead(status, headers).end(body);
    const { method, url, headers } = request;
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (headers.accesskey !== storage.key || !url.startsWith(`/${storage.zone}/`)) return reply(401);
    const path = url.slice(storage.zone.length + 1);
    if (method === "PUT") {
      if (storage.failAfter-- <= 0) return reply(500);
      if (headers.checksum !== createHash("sha256").update(body).digest("hex").toUpperCase()) return reply(400);
      storage.files.set(path, { body, mime: headers["content-type"] });
      return reply(201);
    }
    const file = storage.files.get(path);
    if (!file) return reply(404);
    if (method === "GET") return reply(200, { "Content-Type": file.mime }, file.body);
    storage.files.delete(path);
    return reply(200);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  Object.assign(process.env, {
    MATKA_BUNNY_STORAGE_ZONE: storage.zone,
    MATKA_BUNNY_STORAGE_KEY: storage.key,
    MATKA_TEST_BUNNY_STORAGE_URL: `http://127.0.0.1:${server.address().port}`,
  });
  return storage;
}
