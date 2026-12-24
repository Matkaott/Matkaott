import { z } from "zod";
import { authorize } from "../../staff";
import { apiError } from "../../../errors";
import { publishHome } from "../service";

const input = z.strictObject({ revision: z.int().positive() });

export async function POST(request: Request) {
  const auth = await authorize(request, "homepage.publish", "home.publish");
  if (auth instanceof Response) return auth;
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError({ code: "INVALID_REQUEST" });
  const result = await publishHome(auth.db, auth.staffId, parsed.data.revision).catch(() => null);
  if (!result) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  if (result.stale)
    return Response.json(
      { error: { code: "STALE_REVISION", message: "Homepage changed. Reload before publishing." } },
      { status: 409 },
    );
  return Response.json({
    ...result.draft,
    publishedRevision: result.published.revision,
    publishedAt: result.published.publishedAt,
  });
}
