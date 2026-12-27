import type { Prisma } from "./generated/client.js";

type Tx = Prisma.TransactionClient;
type State = Prisma.PlayableAssetGetPayload<{ select: { state: true } }>["state"];
export type VideoReport = "UPLOADING" | "PROCESSING" | "READY" | "FAILED" | "DELETED";

// Applies what the provider says about a video. Callbacks can arrive late, so one that
// happened before the last applied callback changes nothing. A status check has no time
// because it is current. A ready video stays ready unless it is deleted, and staff
// withdrawal always stands. Titles are never touched.
// Returns null when no asset uses the video.
export async function reportVideo(
  tx: Tx, video: { libraryId: string; videoId: string }, report: VideoReport | null,
  { at, durationSeconds }: { at?: Date; durationSeconds?: number } = {},
) {
  // Locked so callbacks, status checks and staff edits take turns.
  const [asset] = await tx.$queryRaw<{ id: string; state: State; providerEventAt: Date | null }[]>`
    SELECT id, state, "providerEventAt" FROM "PlayableAsset"
    WHERE "providerLibraryId" = ${video.libraryId} AND "providerVideoId" = ${video.videoId} FOR UPDATE`;
  if (!asset) return null;
  const { id, state } = asset;
  const late = at !== undefined && asset.providerEventAt !== null && at < asset.providerEventAt;
  const settled = state === "WITHDRAWN" || (state === "READY" && report !== "DELETED");
  const applied = report !== null && !late && !settled;
  const next = !applied ? state : report === "DELETED" ? "FAILED" : report;
  const measured = next === "READY" && durationSeconds;
  if (applied || measured)
    await tx.playableAsset.update({
      where: { id },
      data: {
        state: next,
        ...(applied && at ? { providerEventAt: at } : {}),
        // Callbacks carry no running time, so a newly ready video is checked at once.
        ...(next === "READY" && state !== "READY" ? { providerCheckedAt: null } : {}),
        ...(measured ? { durationSeconds } : {}),
      },
    });
  return { assetId: id, state: next, applied };
}

const recheckMs = 5 * 60_000;

// Videos to ask the provider about: unfinished ones, in case a callback was lost, and ready
// ones whose running time is unknown. Each is claimed for five minutes.
export async function claimVideoChecks(tx: Tx, libraryId: string, now = new Date()) {
  const rows = await tx.$queryRaw<{ videoId: string }[]>`
    UPDATE "PlayableAsset" SET "providerCheckedAt" = ${now}
    WHERE id IN (
      SELECT id FROM "PlayableAsset"
      WHERE "providerLibraryId" = ${libraryId} AND "providerVideoId" IS NOT NULL
        AND (state IN ('PENDING', 'UPLOADING', 'PROCESSING') OR (state = 'READY' AND "durationSeconds" IS NULL))
        AND ("providerCheckedAt" IS NULL OR "providerCheckedAt" <= ${new Date(now.getTime() - recheckMs)})
      ORDER BY "providerCheckedAt" NULLS FIRST, id
      LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING "providerVideoId" AS "videoId"`;
  return rows.map(({ videoId }) => videoId);
}
