// Server-only access to one Bunny Stream video library. Never import this from client code.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export type Library = { id: string; key: string; url: string };

// Null until the library is configured, which keeps every provider feature off.
export function bunnyLibrary(): Library | null {
  const { MATKA_BUNNY_LIBRARY_ID: id, MATKA_BUNNY_API_KEY: key } = process.env;
  if (!id || !/^\d+$/.test(id) || !key) return null;
  // Tests point development at a local stand-in. Other profiles always use Bunny.
  const local = process.env.MATKA_ENV === "development" && process.env.MATKA_TEST_BUNNY_API_URL;
  return { id, key, url: local || "https://video.bunnycdn.com" };
}

async function call({ id, key, url }: Library, method: string, video = "", body?: object) {
  return fetch(`${url}/library/${id}/videos${video && `/${video}`}`, {
    method,
    headers: { AccessKey: key, Accept: "application/json", "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
}

export async function createVideo(library: Library, title: string) {
  const result = await call(library, "POST", "", { title });
  if (!result.ok) throw new Error(`Bunny refused a new video (${result.status})`);
  return z.object({ guid: z.uuid() }).parse(await result.json()).guid;
}

export async function deleteVideo(library: Library, videoId: string) {
  const result = await call(library, "DELETE", videoId);
  if (!result.ok && result.status !== 404) throw new Error(`Bunny refused a deletion (${result.status})`);
}

// Lets a browser send one video's file straight to Bunny. The API key only goes into the hash.
export function signUpload({ id, key, url }: Library, videoId: string, expires: number) {
  const signature = createHash("sha256").update(`${id}${key}${expires}${videoId}`).digest("hex");
  return { endpoint: `${url}/tusupload`, libraryId: id, videoId, expires, signature };
}

export type Report = "UPLOADING" | "PROCESSING" | "READY" | "FAILED" | "DELETED";

// Callback status codes. The rest concern captions and generated text.
export function videoReport(status: number): Report | null {
  if (status === 3) return "READY";
  if (status === 5 || status === 8) return "FAILED";
  if (status === 6) return "UPLOADING";
  if (status === 32) return "DELETED";
  return [0, 1, 2, 4, 7].includes(status) ? "PROCESSING" : null;
}

// The video API numbers its statuses differently from callbacks: here 4 is finished.
// 0 means nothing was uploaded yet.
function apiReport(status: number): Report | null {
  if (status === 0) return null;
  if (status === 4) return "READY";
  return status === 5 || status === 6 ? "FAILED" : "PROCESSING";
}

export async function findVideo(library: Library, videoId: string) {
  const result = await call(library, "GET", videoId);
  if (result.status === 404) return { report: "DELETED" as const, seconds: 0, fileHash: null };
  if (!result.ok) throw new Error(`Bunny refused a status check (${result.status})`);
  const video = z.object({ status: z.int(), length: z.int(), originalHash: z.string().nullish() })
    .parse(await result.json());
  return { report: apiReport(video.status), seconds: video.length, fileHash: video.originalHash || null };
}

// Bunny signs the exact body with the library's read-only key. Development may use a test
// secret instead to simulate callbacks.
export function verifiedCallback(headers: Headers, body: Uint8Array) {
  const { MATKA_BUNNY_READ_ONLY_KEY, MATKA_TEST_BUNNY_SECRET, MATKA_ENV } = process.env;
  const secret = MATKA_BUNNY_READ_ONLY_KEY || (MATKA_ENV === "development" && MATKA_TEST_BUNNY_SECRET);
  const signature = headers.get("X-BunnyStream-Signature") ?? "";
  if (!secret || !/^[a-f0-9]{64}$/.test(signature) ||
      headers.get("X-BunnyStream-Signature-Version") !== "v1" ||
      headers.get("X-BunnyStream-Signature-Algorithm") !== "hmac-sha256") return false;
  return timingSafeEqual(createHmac("sha256", secret).update(body).digest(), Buffer.from(signature, "hex"));
}

// Null until signed delivery is configured. The host is the library's pull zone, which must
// have token authentication switched on.
export function bunnyDelivery() {
  const { MATKA_BUNNY_LIBRARY_ID: libraryId, MATKA_BUNNY_CDN_HOST: host, MATKA_BUNNY_CDN_KEY: key } = process.env;
  return libraryId && host && /^[a-z0-9.-]+$/i.test(host) && key ? { libraryId, host, key } : null;
}

// A link to one video's adaptive stream that stops working at the given time. The token sits
// in the path, so the playlists and segments a player asks for next carry it too. It covers
// that video's folder only, and only within India, where our rights apply.
// https://bunny.net/docs/cdn/security/token-authentication/advanced
export function signStream({ host, key }: { host: string; key: string }, videoId: string, expiresAt: Date) {
  const expires = Math.floor(expiresAt.getTime() / 1000);
  const folder = `/${videoId}/`;
  const token = createHmac("sha256", key)
    .update(`${folder}${expires}token_countries=IN&token_path=${folder}`)
    .digest("base64url");
  const path = encodeURIComponent(folder);
  return `https://${host}/bcdn_token=HS256-${token}&token_countries=IN&token_path=${path}&expires=${expires}${folder}playlist.m3u8`;
}

export type Store = { zone: string; key: string; url: string };

// Private storage for artwork files. Null until configured, which keeps images in the database.
export function bunnyStorage(): Store | null {
  const { MATKA_BUNNY_STORAGE_ZONE: zone, MATKA_BUNNY_STORAGE_KEY: key } = process.env;
  const host = process.env.MATKA_BUNNY_STORAGE_HOST || "storage.bunnycdn.com";
  if (!zone || !/^[a-z0-9-]+$/i.test(zone) || !key || !/^([a-z]+\.)?storage\.bunnycdn\.com$/.test(host)) return null;
  const local = process.env.MATKA_ENV === "development" && process.env.MATKA_TEST_BUNNY_STORAGE_URL;
  return { zone, key, url: local || `https://${host}` };
}

function file({ zone, key, url }: Store, path: string, init: RequestInit = {}) {
  return fetch(`${url}/${zone}${path}`, {
    ...init,
    headers: { AccessKey: key, ...init.headers },
    signal: AbortSignal.timeout(10_000),
  });
}

type Picture = { bytes: Uint8Array; mime: string };
export type ArtworkFiles = { original: Picture; crops: (Picture & { kind: string })[] };

// Files never change once stored: every upload is a new artwork with its own folder.
export const artworkPath = (artworkId: string, kind: string) => `/artwork/${artworkId}/${kind.toLowerCase()}`;

// Resolves once Bunny has confirmed every file against its checksum. Repeating it is safe.
export async function storeArtwork(store: Store, artworkId: string, { original, crops }: ArtworkFiles) {
  await Promise.all([{ ...original, kind: "original" }, ...crops].map(async ({ kind, bytes, mime }) => {
    const result = await file(store, artworkPath(artworkId, kind), {
      method: "PUT",
      headers: {
        "Content-Type": mime,
        Checksum: createHash("sha256").update(bytes).digest("hex").toUpperCase(),
      },
      body: new Uint8Array(bytes),
    });
    if (result.status !== 201) throw new Error(`Bunny refused a file (${result.status})`);
  }));
}

export async function readArtwork(store: Store, artworkId: string, kind: string) {
  const result = await file(store, artworkPath(artworkId, kind));
  if (!result.ok) throw new Error(`Bunny refused to return a file (${result.status})`);
  return new Uint8Array(await result.arrayBuffer());
}

export async function removeArtwork(store: Store, artworkId: string, kinds: readonly string[]) {
  await Promise.all(["original", ...kinds].map(async (kind) => {
    const result = await file(store, artworkPath(artworkId, kind), { method: "DELETE" });
    if (!result.ok && result.status !== 404) throw new Error(`Bunny refused a deletion (${result.status})`);
  }));
}

// Null until configured. The host is a pull zone in front of the storage zone. It must have
// token authentication switched on, because the zone also holds originals.
export function bunnyImages() {
  const { MATKA_BUNNY_IMAGE_HOST: host, MATKA_BUNNY_IMAGE_KEY: key } = process.env;
  return host && /^[a-z0-9.-]+$/i.test(host) && key ? { host, key } : null;
}

// A link to one crop. Links issued in the same half hour are identical, so browsers can reuse
// a downloaded image. Each works for between 30 minutes and an hour.
export function signCrop({ host, key }: { host: string; key: string }, artworkId: string, kind: string, now = new Date()) {
  const path = artworkPath(artworkId, kind);
  const expires = (Math.floor(now.getTime() / 1_800_000) + 2) * 1800;
  const token = createHmac("sha256", key).update(`${path}${expires}`).digest("base64url");
  return `https://${host}${path}?token=HS256-${token}&expires=${expires}`;
}
