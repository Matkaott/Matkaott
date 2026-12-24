import { homeDraft } from "@matka/contracts/v1";
import { authorize } from "../staff";
import { apiError } from "../../errors";
import { saveHome } from "./service";

export async function GET(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.read");
  if (auth instanceof Response) return auth;
  return Response.json(await auth.db.homeVersion.findFirstOrThrow({ orderBy: { revision: "desc" } }), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.save");
  if (auth instanceof Response) return auth;
  const input = homeDraft.safeParse(await request.json().catch(() => null));
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const { revision, sections, scheduledAt } = input.data;
  const result = await saveHome(auth.db, auth.staffId, { revision, sections, scheduledAt });
  if (result.stale) return apiError({ code: "STALE_REVISION" });
  return Response.json(result.saved, { status: 201, headers: { "Cache-Control": "no-store" } });
}
