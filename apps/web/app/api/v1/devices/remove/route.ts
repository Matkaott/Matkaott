import { replaceRequest } from "@matka/contracts/v1";
import { cookieDigest, sessionCookie, viewerAccount } from "../../viewer";
import { apiError } from "../../errors";

export async function POST(request: Request) {
  const input = replaceRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const accountId = await viewerAccount(request);
  const current = cookieDigest(request, sessionCookie);
  if (!accountId || !current) return apiError({ code: "FORBIDDEN" });
  const { db } = await import("@matka/database");
  const result = await db.deviceSession.updateMany({
    where: { id: input.data.deviceId, accountId, tokenDigest: { not: current }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count ? Response.json({ removed: true }) : apiError({ code: "FORBIDDEN" });
}
