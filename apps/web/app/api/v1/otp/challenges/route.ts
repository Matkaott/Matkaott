import { randomUUID, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { challengeRequest, challengeResponse } from "@matka/contracts/v1";
import { apiError } from "../../errors";
import { delivered, smsSender } from "../sms";

const cooldown = 30;
const windowMs = 15 * 60_000;

export async function POST(request: Request) {
  const input = challengeRequest.safeParse(await request.json().catch(() => null));
  if (!input.success || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return apiError({ code: "INVALID_REQUEST" });
  }

  const sender = smsSender();
  if (!sender) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  // Never expose the code over HTTP.
  const code = sender.code();
  const { phone } = input.data;
  try {
    const { db } = await import("@matka/database");
    const issued = await db.$transaction(async tx => {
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
      return id;
    });
    if (issued instanceof Response) return issued;
    // Sent after the commit, so a slow provider holds no lock and the cooldown already applies.
    if (!(await delivered(sender, phone, code))) {
      await db.loginChallenge.updateMany({ where: { id: issued, consumedAt: null }, data: { consumedAt: new Date() } });
      return apiError({ code: "UNAVAILABLE", retryAfterSeconds: cooldown });
    }
    return Response.json(challengeResponse.parse({ challengeId: issued, retryAfterSeconds: cooldown }),
      { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 60 });
  }
}
