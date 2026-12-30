import { createHmac, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

// stream-clip.mp4 is an original synthetic VP9 clip of one minute. Its first two boxes are
// the setup part. Each pair after that is a two-second segment.
const clip = readFileSync(new URL("./stream-clip.mp4", import.meta.url));
const boxes = [];
for (let at = 0; at < clip.length; at += clip.readUInt32BE(at)) boxes.push(at);
const part = (i) => clip.subarray(boxes[i], boxes[i + 2] ?? clip.length);
const segments = boxes.length / 2 - 1;

const master = ["#EXTM3U", ...[180, 360].flatMap((height) => [
  `#EXT-X-STREAM-INF:BANDWIDTH=${height * 400},RESOLUTION=${(height * 16) / 9}x${height},CODECS="vp09.00.10.08"`,
  `${height}p/video.m3u8`,
])].join("\n");
const playlist = [
  "#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:2", "#EXT-X-PLAYLIST-TYPE:VOD", '#EXT-X-MAP:URI="init.mp4"',
  ...Array.from({ length: segments }, (_, i) => `#EXTINF:2.0,\nvideo${i}.m4s`), "#EXT-X-ENDLIST",
].join("\n");

// A stand-in for a Bunny pull zone with token authentication, for one browser context. It checks
// every request against https://bunny.net/docs/cdn/security/token-authentication/advanced and
// never contacts Bunny. Segments that start at `refuseFrom` seconds or later are refused.
export async function fakeStream(context) {
  const cdn = {
    library: String(randomInt(1, 1e9)), host: "vz-test.b-cdn.net", key: randomUUID(), video: randomUUID(),
    refuseFrom: Infinity, unreachable: false, served: [], refused: [],
  };
  const folder = `/${cdn.video}/`;
  await context.route(`https://${cdn.host}/**`, (route) => {
    // Browsers report a refusal without CORS headers the same way.
    if (cdn.unreachable) return route.abort();
    const url = route.request().url();
    const [, token, expires, path] =
      url.match(/^https:\/\/[^/]+\/bcdn_token=HS256-([\w-]+)&token_countries=IN&token_path=[^&/]+&expires=(\d+)(\/.*)$/) ?? [];
    const expected = createHmac("sha256", cdn.key)
      .update(`${folder}${expires}token_countries=IN&token_path=${folder}`).digest("base64url");
    const file = path?.slice(folder.length) ?? "";
    // The setup part, init.mp4, has no number.
    const segment = Number(file.match(/video(\d+)\.m4s$/)?.[1] ?? -1);
    const headers = { "Access-Control-Allow-Origin": "*" };
    const request = { path, expires: Number(expires) * 1000, at: Date.now() };
    if (segment * 2 >= cdn.refuseFrom || token !== expected || !path.startsWith(folder) || request.expires <= request.at) {
      cdn.refused.push(request);
      return route.fulfill({ status: 403, headers });
    }
    cdn.served.push(request);
    if (file === "playlist.m3u8") return route.fulfill({ headers, contentType: "application/vnd.apple.mpegurl", body: master });
    if (file.endsWith(".m3u8")) return route.fulfill({ headers, contentType: "application/vnd.apple.mpegurl", body: playlist });
    return route.fulfill({ headers, contentType: "video/mp4", body: part((segment + 1) * 2) });
  });
  return cdn;
}
