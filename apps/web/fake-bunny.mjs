import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

// A local stand-in for Bunny Stream's video API and resumable uploads, following
// https://bunny.net/docs/stream/tus-resumable-uploads. It never contacts Bunny.
export async function fakeBunny(t) {
  const library = String(Math.floor(Math.random() * 1e9) + 1);
  const key = randomUUID();
  const videos = new Map();
  const bunny = { library, key, videos, failCreate: false, cutAfter: 0, offline: false, deleted: [], delay: 0 };

  const server = createServer(async (request, response) => {
    const { method, url, headers } = request;
    const reply = (status, extra = {}, body) => {
      response.writeHead(status, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*, authorizationsignature, authorizationexpire, libraryid, videoid, tus-resumable, upload-length, upload-offset, upload-metadata, content-type",
        "Access-Control-Allow-Methods": "POST, HEAD, PATCH, OPTIONS",
        "Access-Control-Expose-Headers": "Location, Upload-Offset, Upload-Length, Tus-Resumable",
        "Tus-Resumable": "1.0.0",
        ...extra,
      });
      response.end(body && JSON.stringify(body));
    };
    if (bunny.offline && url.startsWith("/tusupload")) return request.destroy();
    if (method === "OPTIONS") return reply(204);

    const api = url.match(/^\/library\/(\d+)\/videos(?:\/([\w-]+))?$/);
    if (api) {
      if (headers.accesskey !== key || api[1] !== library) return reply(401);
      if (method === "POST") {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        if (bunny.failCreate) return reply(500);
        const guid = randomUUID();
        videos.set(guid, { guid, title: JSON.parse(Buffer.concat(chunks)).title, status: 0, length: 0, offset: 0, originalHash: null });
        return reply(200, { "Content-Type": "application/json" }, videos.get(guid));
      }
      const video = videos.get(api[2]);
      if (!video) return reply(404);
      if (bunny.delay) await new Promise((resolve) => setTimeout(resolve, bunny.delay));
      if (method === "GET") return reply(200, { "Content-Type": "application/json" }, video);
      videos.delete(api[2]);
      bunny.deleted.push(api[2]);
      return reply(200);
    }

    const { videoid, libraryid, authorizationexpire, authorizationsignature } = headers;
    const video = videos.get(videoid);
    if (!(Number(authorizationexpire) > Date.now() / 1000)) return reply(400);
    const expected = createHash("sha256").update(`${library}${key}${authorizationexpire}${videoid}`).digest("hex");
    if (!video || libraryid !== library || authorizationsignature !== expected) return reply(401);
    if (method === "POST") {
      video.size = Number(headers["upload-length"]);
      video.offset = 0;
      video.keptUntil = Number(authorizationexpire);
      return reply(201, { Location: `/tusupload/${videoid}` });
    }
    // A newer permission does not keep an unfinished upload past the one it began with.
    if (!(video.keptUntil > Date.now() / 1000)) return reply(404);
    if (method === "HEAD") return reply(200, { "Upload-Offset": video.offset, "Upload-Length": video.size });
    if (Number(headers["upload-offset"]) !== video.offset) return reply(409);
    video.pieces = [...(video.pieces ?? []), video.offset];
    let received = video.offset;
    // Pausing drops the connection too, which loses the unfinished piece.
    request.on("error", () => {});
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      received += chunk.length;
      // Loses the connection part way until a test restores it. Bunny keeps completed pieces only.
      if (bunny.cutAfter && received >= bunny.cutAfter) {
        bunny.cutAfter = 0;
        bunny.offline = true;
        return request.destroy();
      }
    }
    video.offset = received;
    if (video.offset === video.size) video.status = 1;
    return reply(204, { "Upload-Offset": video.offset });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  process.env.MATKA_BUNNY_LIBRARY_ID = library;
  process.env.MATKA_BUNNY_API_KEY = key;
  process.env.MATKA_TEST_BUNNY_API_URL = `http://127.0.0.1:${server.address().port}`;
  return bunny;
}
