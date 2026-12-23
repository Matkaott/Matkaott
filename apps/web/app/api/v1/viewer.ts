import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";

export const sessionCookie = "__Host-matka";
export const replacementCookie = "__Host-matka-replace";

export function tokenDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken() {
  const value = randomBytes(32).toString("base64url");
  return { value, digest: tokenDigest(value) };
}

export function cookieDigest(request: Request, name: string) {
  const token = new NextRequest(request.url, { headers: request.headers }).cookies.get(name)?.value;
  return token && /^[\w-]{43}$/.test(token) ? tokenDigest(token) : null;
}

export async function viewerAccount(request: Request) {
  const digest = cookieDigest(request, sessionCookie);
  if (!digest) return null;
  const { db } = await import("@matka/database");
  const session = await db.deviceSession.findUnique({
    where: { tokenDigest: digest, revokedAt: null, expiresAt: { gt: new Date() }, account: { suspendedAt: null } },
    select: { accountId: true, lastSeenAt: true },
  });
  if (session && (!session.lastSeenAt || Date.now() - session.lastSeenAt.getTime() >= 60000)) {
    await db.deviceSession.updateMany({ where: { tokenDigest: digest, revokedAt: null }, data: { lastSeenAt: new Date() } });
  }
  return session?.accountId ?? null;
}
