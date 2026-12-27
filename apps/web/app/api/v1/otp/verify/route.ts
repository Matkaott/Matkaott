import { verifyRequest } from "@matka/contracts/v1";
import { verify } from "../../admission";
import { apiError } from "../../errors";
import { smsSender } from "../sms";

export async function POST(request: Request) {
  const input = verifyRequest.safeParse(await request.json().catch(() => null));
  if (!input.success || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return apiError({ code: "INVALID_REQUEST" });
  }
  if (!smsSender()) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  try {
    return await verify(request, input.data.challengeId, input.data.code);
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
