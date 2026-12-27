import { z } from "zod";
import { apiError } from "../../../errors";
import { trailerClip } from "../../../trailers/service";
import { viewerAccount } from "../../../viewer";

// A trailer needs sign-in only: no plan, age declaration or playback lease.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    const clip = await trailerClip(db, id.data);
    if (!clip) return apiError({ code: "NOT_FOUND" });
    return new Response(clip, { headers: { "Content-Type": "video/webm", "Cache-Control": "private, no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
