import { verifyRequest } from "@matka/contracts/v1";
import { apiError } from "../../errors";
import { completeStaffMfa } from "../staff";

export async function POST(request: Request) {
  const input = verifyRequest.safeParse(await request.json().catch(() => null));
  if (!input.success || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return apiError({ code: "INVALID_REQUEST" });
  }
  try {
    return await completeStaffMfa(input.data.challengeId, input.data.code);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P2002") return apiError({ code: "FORBIDDEN" });
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
