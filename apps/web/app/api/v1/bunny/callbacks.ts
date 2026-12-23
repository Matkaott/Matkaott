import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@matka/database";
import { z } from "zod";
import { apiError } from "../errors";

const callback = z.strictObject({
  VideoLibraryId: z.string().trim().min(1).max(300),
  VideoGuid: z.string().trim().min(1).max(300),
  Status: z.int().min(0).max(32),
  EventId: z.string().trim().min(1).max(300),
});

const invalid = () => apiError({ code: "INVALID_REQUEST" });
const denied = () => apiError({ code: "FORBIDDEN" });

function targetState(status: number) {
  if (status === 3) return "READY";
  if (status === 5 || status === 8) return "FAILED";
  if (status === 6) return "UPLOADING";
  if ([0, 1, 2, 4, 7].includes(status)) return "PROCESSING";
  return null;
}

export async function bunnyCallback(request: Request) {
  const secret = process.env.MATKA_TEST_BUNNY_SECRET;
  const signature = request.headers.get("X-BunnyStream-Signature");
  if (process.env.MATKA_ENV !== "development" || !secret || !signature || !/^[a-f0-9]{64}$/i.test(signature))
    return denied();
  const raw = Buffer.from(await request.arrayBuffer());
  const expected = createHmac("sha256", secret).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return denied();

  let payload: z.infer<typeof callback>;
  try {
    payload = callback.parse(JSON.parse(raw.toString("utf8")));
  } catch {
    return invalid();
  }
  const { VideoLibraryId: library, VideoGuid: video, EventId: eventId, Status: status } = payload;
  const provider = "bunny";
  try {
    const { db } = await import("@matka/database");
    return await db.$transaction(async tx => {
      // Lock the asset through reconciliation, including concurrent staff withdrawals.
      const [asset] = await tx.$queryRaw<Prisma.PlayableAssetGetPayload<{ select: { id: true, state: true } }>[]>`
        SELECT id, state FROM "PlayableAsset"
        WHERE "providerLibraryId" = ${library} AND "providerVideoId" = ${video} FOR UPDATE`;
      if (!asset) return invalid();
      const saved = await tx.providerEvent.createMany({
        data: [{ provider, eventId, payload, processedAt: new Date() }],
        skipDuplicates: true,
      });
      const duplicate = saved.count === 0;
      if (duplicate) {
        const previous = await tx.providerEvent.findUniqueOrThrow({
          where: { provider_eventId: { provider, eventId } },
        });
        const prior = callback.safeParse(previous.payload);
        if (!prior.success || prior.data.VideoLibraryId !== library || prior.data.VideoGuid !== video ||
            prior.data.Status !== status) return invalid();
      }
      const target = targetState(status);
      let state = asset.state;
      if (!duplicate && target && target !== state &&
          (state === "PENDING" || state === "UPLOADING" || (state === "PROCESSING" && target !== "UPLOADING"))) {
        await tx.playableAsset.update({ where: { id: asset.id }, data: { state: target } });
        state = target;
      }
      return Response.json({
        eventId, assetId: asset.id, state, duplicate, outOfOrder: !duplicate && !!target && state !== target,
      }, { headers: { "Cache-Control": "no-store" } });
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
