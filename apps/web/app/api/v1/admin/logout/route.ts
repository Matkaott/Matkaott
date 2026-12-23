import { apiError } from "../../errors";
import { sessionCookie, revokeCurrentStaffSession } from "../staff";

export async function POST(request: Request) {
  try {
    await revokeCurrentStaffSession(request);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "Set-Cookie": sessionCookie("") } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
