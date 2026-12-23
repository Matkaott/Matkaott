import { cookieDigest, sessionCookie, viewerAccount } from "../viewer";
import { apiError } from "../errors";
import { paidThrough } from "../commerce";

export async function GET(request: Request) {
  try {
    const accountId = await viewerAccount(request);
    if (!accountId) return apiError({ code: "FORBIDDEN" });
    const { db } = await import("@matka/database");
    const now = new Date();
    const [until, sessions, pending] = await Promise.all([
      paidThrough(db, accountId, now),
      db.deviceSession.findMany({ where: { accountId, revokedAt: null, expiresAt: { gt: now } } }),
      db.order.findFirst({ where: { accountId, status: "PENDING" }, select: { id: true } }),
    ]);
    const current = cookieDigest(request, sessionCookie);
    return Response.json(
      {
        next: until ? "home" : "plans",
        paidThrough: until,
        pendingOrderId: pending?.id ?? null,
        devices: sessions.map((s) => ({
          id: s.id,
          label: s.deviceLabel,
          signedInAt: s.createdAt,
          lastSeenAt: s.lastSeenAt ?? s.createdAt,
          current: s.tokenDigest === current,
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
