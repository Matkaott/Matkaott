// Server-only access to one Bunny Stream video library. Never import this from client code.
import { createHash } from "node:crypto";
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
