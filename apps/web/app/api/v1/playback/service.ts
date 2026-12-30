import "server-only";
import { currentRights, eligibleTitle, readyAsset } from "../availability";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@matka/database";
import { bunnyDelivery, signStream } from "@matka/bunny";
import { playbackCommand, streamResponse } from "@matka/contracts/v1";
import { paidThrough, watchableUntil } from "../commerce";
import { apiError } from "../errors";
import { cookieDigest, newToken, sessionCookie, tokenDigest, viewerAccount } from "../viewer";

const denied = () => apiError({ code: "FORBIDDEN" });
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function playback(request: Request, action: string) {
  const digest = cookieDigest(request, sessionCookie);
  if (process.env.MATKA_ENV !== "development" || !digest) return denied();
  const body = /^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")
    ? await request.json().catch(() => null) : null;
  const input = playbackCommand.safeParse(body && { ...body, action });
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
      const conflict = () => active
        ? reply({ generation: lease.generation, deviceLabel: lease.session.deviceLabel }, 409)
        : apiError({ code: "LEASE_EXPIRED" });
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
      const access = await authorize(tx, accountId, assetId, session.expiresAt, now);
      if (!access) return denied();
      const { expiresAt, durationSeconds } = access;
      // Built-in demo clips come through "media". Everything else is streamed from Bunny.
      const delivery = access.providerLibraryId === "matka-demo" ? "CLIP" : "STREAM";
      if (op.action === "media") {
        const { providerLibraryId, providerVideoId } = access;
        if (providerLibraryId !== "matka-demo" || (providerVideoId !== "1" && providerVideoId !== "2")) return denied();
        const bytes = await readFile(`media/${providerVideoId}-${op.quality}.webm`);
        return new Response(new Uint8Array(bytes), {
          headers: { "Content-Type": "video/webm", "Cache-Control": "private, no-store" },
        });
      }
      if (op.action === "stream") {
        const zone = bunnyDelivery();
        if (!lease || !zone || access.providerLibraryId !== zone.libraryId || !access.providerVideoId)
          return denied();
        // A link cannot be called back, so it never outlives the lease it was given for.
        const until = new Date(Math.min(expiresAt.getTime(), lease.expiresAt.getTime()));
        const url = signStream(zone, access.providerVideoId, until);
        return reply(streamResponse.parse({ url, expiresAt: until.toISOString() }));
      }
      const item = { profileId: accountId, assetId };
      const progressKey = { profileId_assetId: item };
      if (op.action === "progress") {
        const { seconds } = op;
        if (durationSeconds !== null && seconds > durationSeconds) return apiError({ code: "INVALID_REQUEST" });
        // Players repeat the position while paused. Writing it again would count as watching,
        // which brings a hidden title back to Continue Watching.
        const saved = await tx.viewingProgress.findUnique({ where: progressKey, select: { seconds: true } });
        if (saved ? saved.seconds !== seconds : seconds > 0)
          await tx.viewingProgress.upsert({
            where: progressKey, create: { ...item, seconds }, update: { seconds },
          });
        return reply({ seconds });
      }
      if (op.action === "sessions" && active) return conflict();
      if (op.action === "transfer" && (!active || lease.generation !== op.generation)) return conflict();
      const token = newToken();
      const data = { sessionId: session.id, generation, assetId, tokenDigest: token.digest, heartbeatAt: now, expiresAt };
      await tx.playbackLease.upsert({ where, create: { accountId, ...data }, update: data });
      const grant = { generation, token: token.value, expiresAt };
      if (op.action === "heartbeat") return reply(grant);
      const progress = await tx.viewingProgress.findUnique({ where: progressKey });
      return reply({ ...grant, resumeSeconds: progress?.seconds ?? 0, durationSeconds, delivery }, 201);
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

export async function demoSeries(request: Request) {
  if (process.env.MATKA_ENV !== "development") return denied();
  try {
    const profileId = await viewerAccount(request);
    if (!profileId) return denied();
    const { db } = await import("@matka/database");
    const now = new Date();
    if (!await paidThrough(db, profileId, now)) return denied();
    const season = await db.season.findFirst({
      where: {
        titleId: "17d81900-3082-45ed-a862-01718d221700", number: 1,
        title: { ...eligibleTitle, rights: { some: currentRights(now) } },
      },
      select: {
        title: { select: { name: true, rating: true, descriptors: true } },
        episodes: {
          orderBy: { number: "asc" },
          select: {
            number: true, name: true,
            assets: {
              where: { ...readyAsset, providerLibraryId: "matka-demo", providerVideoId: { in: ["1", "2"] } },
              select: { id: true, progress: { where: { profileId }, select: { seconds: true } } },
            },
          },
        },
      },
    });
    if (!season) return reply(null);
    const episodes = season.episodes.flatMap(({ number, name, assets: [asset] }) =>
      asset ? [{ number, name, assetId: asset.id, seconds: asset.progress[0]?.seconds ?? 0 }] : [],
    );
    return reply(episodes.length ? { ...season.title, episodes } : null);
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

async function authorize(
  tx: Prisma.TransactionClient, accountId: string, assetId: string, sessionExpiry: Date, now: Date,
) {
  const until = await watchableUntil(tx, accountId, now);
  if (!until) return null;
  const playable = await tx.playableAsset.findUnique({
    where: { id: assetId, ...readyAsset },
    select: {
      providerLibraryId: true, providerVideoId: true, durationSeconds: true, titleId: true,
      episode: { select: { season: { select: { titleId: true } } } },
    },
  });
  const titleId = playable?.titleId ?? playable?.episode?.season.titleId;
  if (!playable || !titleId) return null;
  const right = await tx.titleRight.findFirst({
    where: { titleId, ...currentRights(now), title: eligibleTitle },
  });
  if (!right) return null;
  const expiresAt = new Date(Math.min(now.getTime() + 60000, until.getTime(),
    sessionExpiry.getTime(), right.endsAt?.getTime() ?? Infinity));
  return { expiresAt, ...playable };
}
