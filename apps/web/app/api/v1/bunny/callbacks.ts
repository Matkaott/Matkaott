import "server-only";
import { videoReport, verifiedCallback } from "@matka/bunny";
import { z } from "zod";
import { apiError } from "../errors";

const text = z.string().trim().min(1).max(300);
// Bunny adds fields over time. Unknown ones are dropped, not refused, and never stored.
const callback = z.object({
  VideoLibraryId: z.union([z.int().positive().transform(String), text]),
  VideoGuid: text,
  Status: z.int().min(0),
  EventId: text,
  Timestamp: z.iso.datetime({ offset: true }),
});

const invalid = () => apiError({ code: "INVALID_REQUEST" });
const provider = "bunny";

export async function bunnyCallback(request: Request) {
  const raw = Buffer.from(await request.arrayBuffer());
  if (!verifiedCallback(request.headers, raw)) return apiError({ code: "FORBIDDEN" });

  let payload: z.infer<typeof callback>;
  try {
    payload = callback.parse(JSON.parse(raw.toString("utf8")));
  } catch {
    return invalid();
  }
  const { VideoLibraryId: libraryId, VideoGuid: videoId, EventId: eventId, Status, Timestamp } = payload;
  try {
    const { db, reportVideo } = await import("@matka/database");
    return await db.$transaction(async (tx) => {
      const saved = await tx.providerEvent.createMany({
        data: [{ provider, eventId, payload, processedAt: new Date() }],
        skipDuplicates: true,
      });
      const duplicate = saved.count === 0;
      if (duplicate) {
        const previous = await tx.providerEvent.findUniqueOrThrow({ where: { provider_eventId: { provider, eventId } } });
        const prior = callback.safeParse(previous.payload);
        if (!prior.success || prior.data.VideoLibraryId !== libraryId || prior.data.VideoGuid !== videoId ||
            prior.data.Status !== Status) return invalid();
      }
      const report = duplicate ? null : videoReport(Status);
      const result = await reportVideo(tx, { libraryId, videoId }, report, { at: new Date(Timestamp) });
      if (!result) throw new UnknownVideo();
      const { assetId, state, applied } = result;
      return Response.json(
        { eventId, assetId, state, duplicate, outOfOrder: report !== null && !applied && state !== report },
        { headers: { "Cache-Control": "no-store" } },
      );
    });
  } catch (error) {
    // Bunny retries a 503 but not a 400, so a video we do not track is refused once.
    return error instanceof UnknownVideo ? invalid() : apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

// Thrown to undo the recorded event.
class UnknownVideo extends Error {}
