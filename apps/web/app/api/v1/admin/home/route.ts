import { availableTitles } from "../../availability";
import { saveHomeRequest, editorHomeResponse, homePreviewTime } from "@matka/contracts/v1";
import { authorize } from "../staff";
import { apiError } from "../../errors";

export async function GET(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.read");
  if (auth instanceof Response) return auth;
  const preview = homePreviewTime.nullable().safeParse(new URL(request.url).searchParams.get("previewAt"));
  if (!preview.success) return apiError({ code: "INVALID_REQUEST" });
  const time = preview.data ? new Date(preview.data) : new Date();
  const { editorHome } = await import("@matka/database");
  try {
    const { revision, sections, scheduledAt, editor, history, scheduled } =
      await auth.db.$transaction(editorHome);
    const titles = process.env.MATKA_ENV === "development" ? await availableTitles(auth.db, time) : [];
    const body = editorHomeResponse.parse({
      revision,
      sections,
      editor,
      history,
      scheduled,
      titles,
      scheduledAt: scheduledAt?.toISOString() ?? null,
    });
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.save");
  if (auth instanceof Response) return auth;
  const input = saveHomeRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const { saveHome } = await import("@matka/database");
  const result = await saveHome(auth.db, auth.staffId, input.data).catch(() => null);
  if (!result) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  if (result.stale) return apiError({ code: "STALE_REVISION" });
  return Response.json(result.saved, { status: 201, headers: { "Cache-Control": "no-store" } });
}
