import { continueWatchingResponse, hideContinueWatching } from "@matka/contracts/v1";
import { paidThrough } from "../commerce";
import { apiError } from "../errors";
import { viewerAccount } from "../viewer";
import { continueWatching, hideFromContinueWatching } from "./service";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    const profileId = await viewerAccount(request);
    if (!profileId) return apiError({ code: "FORBIDDEN" });
    const { db } = await import("@matka/database");
    if (!(await paidThrough(db, profileId, new Date()))) return apiError({ code: "FORBIDDEN" });
    const items = await continueWatching(db, profileId);
    return Response.json(continueWatchingResponse.parse({ items }), { headers });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

// Like My List removal, hiding stays possible after paid access ends.
export async function DELETE(request: Request) {
  try {
    const profileId = await viewerAccount(request);
    if (!profileId) return apiError({ code: "FORBIDDEN" });
    const input = hideContinueWatching.safeParse(await request.json().catch(() => null));
    if (!input.success) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    await hideFromContinueWatching(db, profileId, input.data.titleId);
    return new Response(null, { status: 204, headers });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
