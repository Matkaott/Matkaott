import { titleDetail as detailResponse } from "@matka/contracts/v1";
import { z } from "zod";
import { titleDetail } from "../../availability";
import { apiError } from "../../errors";
import { viewerAccount } from "../../viewer";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const accountId = await viewerAccount(request);
    if (!accountId) return apiError({ code: "FORBIDDEN" });
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    // Unpublished, withdrawn and out-of-rights titles look the same as titles that do not exist.
    const title = await titleDetail(db, accountId, id.data);
    if (!title) return apiError({ code: "NOT_FOUND" });
    return Response.json(detailResponse.parse(title), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
