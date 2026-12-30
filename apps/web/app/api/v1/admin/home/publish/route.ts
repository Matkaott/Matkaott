import { publishHomeRequest } from "@matka/contracts/v1";
import { authorize } from "../../staff";
import { apiError } from "../../../errors";

export async function POST(request: Request) {
  const auth = await authorize(request, "homepage.publish", "home.publish");
  if (auth instanceof Response) return auth;
  const parsed = publishHomeRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError({ code: "INVALID_REQUEST" });
  const { publishHome } = await import("@matka/database");
  const result = await auth.db.$transaction(tx => publishHome(tx, auth.staffId, parsed.data.revision))
    .catch(() => null);
  if (!result) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  if (result.stale) return apiError({ code: "STALE_REVISION" });
  return Response.json(result.body, { headers: { "Cache-Control": "no-store" } });
}
