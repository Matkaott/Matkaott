import { publishHomeRequest, restoreHomeRequest } from "@matka/contracts/v1";
import { authorize } from "../../staff";
import { apiError } from "../../../errors";

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (action !== "restore" && action !== "schedule") return apiError({ code: "INVALID_REQUEST" });
  const auth = await authorize(request, "homepage.publish", `home.${action}`);
  if (auth instanceof Response) return auth;
  const schema = action === "restore" ? restoreHomeRequest : publishHomeRequest;
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const { revision } = input.data;
  const source =
    "sourceRevision" in input.data && typeof input.data.sourceRevision === "number"
      ? input.data.sourceRevision
      : undefined;
  const { planHome } = await import("@matka/database");
  const result = await auth.db
    .$transaction((tx) => planHome(tx, auth.staffId, revision, source))
    .catch(() => null);
  if (!result) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  if (result.error) return apiError({ code: result.error });
  return Response.json(result.body, { status: 201, headers: { "Cache-Control": "no-store" } });
}
