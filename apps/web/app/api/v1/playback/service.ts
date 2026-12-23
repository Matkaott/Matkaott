import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@matka/database";
import { z } from "zod";
import { paidThrough } from "../commerce";
import { apiError } from "../errors";
import { cookieDigest, newToken, sessionCookie, tokenDigest } from "../viewer";

const asset = { assetId: z.uuid() };
const current = { generation: z.uuid(), token: z.string().regex(/^[\w-]{43}$/) };
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("sessions"), ...asset }),
  z.strictObject({ action: z.literal("transfer"), ...asset, generation: z.uuid(), confirmed: z.literal(true) }),
  z.strictObject({ action: z.literal("heartbeat"), ...current }),
  z.strictObject({ action: z.literal("stop"), ...current }),
]);

const denied = () => apiError({ code: "FORBIDDEN" });
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function playback(request: Request, action: string) {
  const digest = cookieDigest(request, sessionCookie);
  if (process.env.MATKA_ENV !== "development" || !digest) return denied();
  const body = /^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")
    ? await request.json().catch(() => null) : null;
  const input = command.safeParse(body && { ...body, action });
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const op = input.data;
  try {
    const { db } = await import("@matka/database");
    const identity = await db.deviceSession.findUnique({
      where: { tokenDigest: digest }, select: { account: { select: { phone: true } } },
    });
    const phone = identity?.account.phone;
    if (!phone) return denied();
    return await db.$transaction(async tx => {
      // Share the device admission lock and recheck the session after waiting.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${phone}, 0))`;
      const now = new Date();
      const session = await tx.deviceSession.findUnique({
        where: { tokenDigest: digest, revokedAt: null, expiresAt: { gt: now }, account: { phone, suspendedAt: null } },
      });
      if (!session) return denied();
      const { accountId } = session;
      const where = { accountId };
      const lease = await tx.playbackLease.findUnique({
        where, include: { session: { select: { deviceLabel: true, revokedAt: true, expiresAt: true } } },
      });
      const active = lease && lease.expiresAt > now && !lease.session.revokedAt && lease.session.expiresAt > now;
      const conflict = () => reply(active
        ? { generation: lease.generation, deviceLabel: lease.session.deviceLabel }
        : { error: "LEASE_EXPIRED" }, 409);
      let assetId: string;
      let generation: string;
      if ("token" in op) {
        if (!active || lease.sessionId !== session.id || lease.generation !== op.generation ||
            lease.tokenDigest !== tokenDigest(op.token)) return conflict();
        if (op.action === "stop") {
          await tx.playbackLease.delete({ where });
          return reply({ stopped: true });
        }
        assetId = lease.assetId;
        generation = lease.generation;
      } else {
        assetId = op.assetId;
        generation = randomUUID();
      }
      const expiresAt = await authorizedUntil(tx, accountId, assetId, session.expiresAt, now);
      if (!expiresAt) return denied();
      if (op.action === "sessions" && active) return conflict();
      if (op.action === "transfer" && (!active || lease.generation !== op.generation)) return conflict();
      const token = newToken();
      const data = { sessionId: session.id, generation, assetId, tokenDigest: token.digest, heartbeatAt: now, expiresAt };
      await tx.playbackLease.upsert({ where, create: { accountId, ...data }, update: data });
      return reply({ generation, token: token.value, expiresAt }, op.action === "heartbeat" ? 200 : 201);
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

async function authorizedUntil(
  tx: Prisma.TransactionClient, accountId: string, assetId: string, sessionExpiry: Date, now: Date,
) {
  const until = await paidThrough(tx, accountId, now);
  if (!until || !await tx.ageDeclaration.findFirst({
    where: { accountId, copyVersion: "age-v1", declared: true, declaredAt: { lte: now } },
  })) return null;
  const playable = await tx.playableAsset.findUnique({
    where: { id: assetId, state: "READY", trailers: { none: {} } },
    select: { titleId: true, episode: { select: { season: { select: { titleId: true } } } } },
  });
  const titleId = playable?.titleId ?? playable?.episode?.season.titleId;
  if (!titleId) return null;
  const right = await tx.titleRight.findFirst({
    where: {
      titleId, territory: "IN", startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      title: { state: "PUBLISHED", indiaAvailable: true, rating: "U" },
    },
  });
  if (!right) return null;
  return new Date(Math.min(now.getTime() + 60000, until.getTime(),
    sessionExpiry.getTime(), right.endsAt?.getTime() ?? Infinity));
}
