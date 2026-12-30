import { z } from "zod";
import { apiError } from "../../errors";
import { startStaffLogin } from "../staff";

const credentials = z.strictObject({ email: z.email().max(320).toLowerCase(), password: z.string().min(8).max(200) });

export async function POST(request: Request) {
  const input = credentials.safeParse(await request.json().catch(() => null));
  if (!input.success || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return apiError({ code: "INVALID_REQUEST" });
  }
  try {
    return await startStaffLogin(input.data.email, input.data.password);
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
