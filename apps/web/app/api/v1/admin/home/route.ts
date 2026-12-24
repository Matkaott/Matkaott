import { availableTitles } from "../../availability";
import { homeDraft, editorHomeResponse } from "@matka/contracts/v1";
import { authorize } from "../staff";
import { apiError } from "../../errors";

export async function GET(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.read");
  if (auth instanceof Response) return auth;
  const { editorHome } = await import("@matka/database");
  try {
    const { revision, sections, scheduledAt, history, scheduled } = await auth.db.$transaction(editorHome);
    const titles = process.env.MATKA_ENV === "development" ? await availableTitles(auth.db) : [];
    const body = editorHomeResponse.parse({
      revision, sections, history, scheduled, titles, scheduledAt: scheduledAt?.toISOString() ?? null,
    });
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.save");
  if (auth instanceof Response) return auth;
  const input = homeDraft.safeParse(await request.json().catch(() => null));
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const { revision, sections, scheduledAt } = input.data;
  const { saveHome } = await import("@matka/database");
  const result = await saveHome(auth.db, auth.staffId, { revision, sections, scheduledAt });
  if (result.stale) return apiError({ code: "STALE_REVISION" });
  return Response.json(result.saved, { status: 201, headers: { "Cache-Control": "no-store" } });
}
