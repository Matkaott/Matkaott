import { similarResponse } from "@matka/contracts/v1";
import { z } from "zod";
import { similarTitles } from "../../../availability";
import { apiError } from "../../../errors";
import { viewerAccount } from "../../../viewer";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const id = z.uuid().safeParse((await params).id);
    if (!id.success) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    const items = await similarTitles(db, id.data);
    if (!items) return apiError({ code: "NOT_FOUND" });
    return Response.json(similarResponse.parse({ items }), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
