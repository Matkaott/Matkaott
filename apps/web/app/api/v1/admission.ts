import "server-only";
import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import type { Prisma } from "@matka/database";
import { admissionResponse } from "@matka/contracts/v1";
import { paidThrough } from "./commerce";
import { apiError } from "./errors";
import { cookieDigest, newToken, replacementCookie, sessionCookie } from "./viewer";

const sessionSeconds = 30 * 86400;
const replacementSeconds = 300;
const flags = { secure: true, httpOnly: true, sameSite: "strict", path: "/" } as const;
const denied = () => apiError({ code: "FORBIDDEN" });
const reply = (data: unknown) => NextResponse.json(admissionResponse.parse(data), {
  headers: { "Cache-Control": "no-store" },
});

async function issue(tx: Prisma.TransactionClient, accountId: string, now: Date, request: Request) {
  const token = newToken();
  const agent = request.headers.get("user-agent") ?? "";
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox/.test(agent) ? "Firefox" :
    /Chrome/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "Web browser";
  // Android browsers also say Linux, and say it first.
  const platform = (/Android/.exec(agent) ?? /iPhone|iPad|Windows|Macintosh|Linux/.exec(agent))?.[0];
  await tx.deviceSession.create({ data: {
    accountId, tokenDigest: token.digest, deviceLabel: platform ? `${browser} · ${platform}` : browser,
    expiresAt: new Date(now.getTime() + sessionSeconds * 1000),
  } });
  const until = await paidThrough(tx, accountId, now);
  const response = reply({ next: until && until > now ? "home" : "plans" });
  response.cookies.set(sessionCookie, token.value, { ...flags, maxAge: sessionSeconds });
  response.cookies.set(replacementCookie, "", { ...flags, maxAge: 0 });
  return response;
}

// Match issuance's lock so a resend cannot race a successful verification.
async function lockPhone(tx: Prisma.TransactionClient, phone: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${phone}, 0))`;
}

export async function verify(request: Request, id: string, code: string) {
  const { db } = await import("@matka/database");
  const challenge = await db.loginChallenge.findUnique({ where: { id }, select: { phone: true } });
  if (!challenge) return denied();
  return db.$transaction(async tx => {
    await lockPhone(tx, challenge.phone);
    const row = await tx.loginChallenge.findUnique({ where: { id } });
    if (!row || row.consumedAt || row.attempts >= 5 || row.expiresAt.getTime() <= Date.now()) return denied();
    const candidate = await promisify(scrypt)(code, row.id, 32) as Buffer;
    const expected = Buffer.from(row.codeDigest, "hex");
    const now = new Date();
    if (row.expiresAt <= now) return denied();
    if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
      await tx.loginChallenge.update({ where: { id }, data: { attempts: { increment: 1 } } });
      return denied();
    }

    const { id: accountId } = await tx.account.upsert({
      where: { phone: row.phone }, create: { phone: row.phone }, update: {}, select: { id: true },
    });
    if (!(await tx.account.findFirst({ where: { id: accountId, suspendedAt: null } }))) return denied();
    const current = cookieDigest(request, sessionCookie);
    const devices = await tx.deviceSession.findMany({
      where: { accountId, revokedAt: null, expiresAt: { gt: now } },
      select: {
        id: true, deviceLabel: true, createdAt: true, lastSeenAt: true, tokenDigest: true,
        leases: { where: { expiresAt: { gt: now } }, select: { sessionId: true } },
      }, orderBy: { createdAt: "asc" },
    });
    const returning = devices.find(device => device.tokenDigest === current);
    const replacement = devices.length >= 2 && !returning ? newToken() : null;
    await tx.loginChallenge.update({ where: { id }, data: {
      accountId, consumedAt: now, replacementDigest: replacement?.digest,
      replacementIds: replacement ? devices.map(device => device.id) : [],
    } });
    if (!replacement) {
      if (returning) {
        await tx.deviceSession.update({ where: { id: returning.id }, data: { revokedAt: now } });
      }
      return issue(tx, accountId, now, request);
    }
    const response = reply({
      next: "replace",
      devices: devices.map(device => ({
        id: device.id, label: device.deviceLabel, signedInAt: device.createdAt.toISOString(),
        lastSeenAt: (device.lastSeenAt ?? device.createdAt).toISOString(), streaming: device.leases.length > 0,
      })),
    });
    response.cookies.set(replacementCookie, replacement.value, { ...flags, maxAge: replacementSeconds });
    return response;
  });
}

export async function replace(request: Request, deviceId: string) {
  const replacementDigest = cookieDigest(request, replacementCookie);
  if (!replacementDigest) return denied();
  const { db } = await import("@matka/database");
  const challenge = await db.loginChallenge.findUnique({ where: { replacementDigest }, select: { phone: true } });
  if (!challenge) return denied();
  return db.$transaction(async tx => {
    await lockPhone(tx, challenge.phone);
    const row = await tx.loginChallenge.findUnique({ where: { replacementDigest } });
    const now = new Date();
    if (!row?.accountId || !row.consumedAt || !row.replacementIds.includes(deviceId) ||
        now.getTime() - row.consumedAt.getTime() >= replacementSeconds * 1000) return denied();
    const result = await tx.deviceSession.updateMany({
      where: { id: deviceId, accountId: row.accountId, revokedAt: null, expiresAt: { gt: now }, account: { suspendedAt: null } },
      data: { revokedAt: now },
    });
    if (!result.count) return denied();
    await tx.loginChallenge.update({ where: { id: row.id }, data: { replacementDigest: null } });
    return issue(tx, row.accountId, now, request);
  });
}
