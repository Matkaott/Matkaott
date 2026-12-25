import { apiError } from "../../errors";
import { authorize } from "../staff";
import { overview } from "./service";

export async function GET(request: Request) {
  const auth = await authorize(request, null, "staff.overview");
  if (auth instanceof Response) return auth;
  try {
    return Response.json(await overview(auth.db, auth.permissions), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
