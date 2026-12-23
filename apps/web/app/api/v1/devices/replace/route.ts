import { replaceRequest } from "@matka/contracts/v1";
import { replace } from "../../admission";
import { apiError } from "../../errors";

export async function POST(request: Request) {
  const input = replaceRequest.safeParse(await request.json().catch(() => null));
  if (!input.success || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return apiError({ code: "INVALID_REQUEST" });
  }
  try {
    return await replace(request, input.data.deviceId);
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
