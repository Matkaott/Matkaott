import { z } from "zod";
import { apiError } from "../../../errors";
import { trailerClip } from "../../../trailers/service";
import { viewerAccount } from "../../../viewer";

// Some browsers only play video served in the ranges they ask for.
function videoResponse(clip: Uint8Array<ArrayBuffer>, range: string | null) {
  const headers = { "Content-Type": "video/webm", "Cache-Control": "private, no-store", "Accept-Ranges": "bytes" };
  const size = clip.byteLength;
  const [, from, to] = range?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!from && !to) return new Response(clip, { headers });
  // Without a start, the number counts back from the end.
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
  return new Response(clip.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` },
  });
}

// A trailer needs sign-in only: no plan, age declaration or playback lease.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    const clip = await trailerClip(db, id.data);
    if (!clip) return apiError({ code: "NOT_FOUND" });
    return videoResponse(clip, request.headers.get("range"));
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
