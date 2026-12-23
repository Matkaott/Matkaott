import { randomUUID, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { challengeRequest, challengeResponse } from "@matka/contracts/v1";
import { apiError } from "../../errors";

const cooldown = 30;
const windowMs = 15 * 60_000;

export async function POST(request: Request) {
  const input = challengeRequest.safeParse(await request.json().catch(() => null));
  if (!input.success || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return apiError({ code: "INVALID_REQUEST" });
  }

  // Local mock delivery uses the developer's preset code. Never expose it over HTTP.
  const code = process.env.MATKA_MOCK_OTP;
  if (process.env.MATKA_ENV !== "development" || !code || !/^\d{6}$/.test(code)) {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
  const { phone } = input.data;
  try {
    const { db } = await import("@matka/database");
    return await db.$transaction(async tx => {
      // Serialize all spellings of a number, including its first request.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${phone}, 0))`;
      const now = Date.now();
      const recent = await tx.loginChallenge.findMany({
        where: { phone, createdAt: { gt: new Date(now - windowMs) } },
        orderBy: { createdAt: "desc" }, take: 3,
        select: { createdAt: true, retryAt: true },
      });
      const retryAt = Math.max(recent[0]?.retryAt.getTime() ?? 0,
        recent.length === 3 ? recent[2].createdAt.getTime() + windowMs : 0);
      if (retryAt > now) {
        return apiError({ code: "RATE_LIMITED", retryAfterSeconds: Math.ceil((retryAt - now) / 1000) });
      }
      const id = randomUUID();
      const digest = await promisify(scrypt)(code, id, 32) as Buffer;
      const createdAt = new Date(now);
      await tx.loginChallenge.updateMany({
        where: { phone, consumedAt: null }, data: { consumedAt: createdAt },
      });
      await tx.loginChallenge.create({ data: {
        id, phone, createdAt, codeDigest: digest.toString("hex"),
        retryAt: new Date(now + cooldown * 1000), expiresAt: new Date(now + 300_000),
      } });
      return Response.json(challengeResponse.parse({ challengeId: id, retryAfterSeconds: cooldown }),
        { status: 201, headers: { "Cache-Control": "no-store" } });
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
