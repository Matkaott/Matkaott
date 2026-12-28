import type { Prisma } from "./generated/client.js";
import { lockTitle, returnReplacedVideo } from "./title.js";

type Tx = Prisma.TransactionClient;
type State = Prisma.PlayableAssetGetPayload<{ select: { state: true } }>["state"];
export type VideoReport = "UPLOADING" | "PROCESSING" | "READY" | "FAILED" | "DELETED";

// Applies what the provider says about a video. Callbacks can arrive late, so one that
// happened before the last applied callback changes nothing. A status check has no time
// because it is current. A ready video stays ready unless it is deleted, and staff
// withdrawal always stands.
// Staff approve what they have seen, but an upload permission still works after its video is
// ready. A ready video whose file changed therefore sends its title back for review.
// Nothing else here touches a title.
// Returns null when no asset uses the video.
export async function reportVideo(
  tx: Tx, video: { libraryId: string; videoId: string }, report: VideoReport | null,
  { at, durationSeconds, fileHash }: { at?: Date; durationSeconds?: number; fileHash?: string | null } = {},
) {
  // Staff edits lock the title before its assets, so this does too.
  const titleId = fileHash ? await owner(tx, video) : null;
  if (titleId) await lockTitle(tx, titleId);
  // Locked so callbacks, status checks and staff edits take turns.
  const [asset] = await tx.$queryRaw<{
    id: string; state: State; providerEventAt: Date | null; durationSeconds: number | null; providerFileHash: string | null;
  }[]>`
    SELECT id, state, "providerEventAt", "durationSeconds", "providerFileHash" FROM "PlayableAsset"
    WHERE "providerLibraryId" = ${video.libraryId} AND "providerVideoId" = ${video.videoId} FOR UPDATE`;
  if (!asset) return null;
  const { id, state } = asset;
  const late = at !== undefined && asset.providerEventAt !== null && at < asset.providerEventAt;
  const settled = state === "WITHDRAWN" || (state === "READY" && report !== "DELETED");
  const applied = report !== null && !late && !settled;
  const next = !applied ? state : report === "DELETED" ? "FAILED" : report;
  const measured = next === "READY" && durationSeconds && durationSeconds !== asset.durationSeconds;
  const becameReady = next === "READY" && state !== "READY";
  // News about a finished video may mean a new file, which only a status check can tell.
  const recheck = becameReady || (state === "READY" && at !== undefined && report !== null && !late);
  const identified = next === "READY" && Boolean(fileHash) && fileHash !== asset.providerFileHash;
  const replaced = identified && !becameReady && asset.providerFileHash !== null;
  if (applied || measured || recheck || identified)
    await tx.playableAsset.update({
      where: { id },
      data: {
        state: next,
        ...(applied && at ? { providerEventAt: at } : {}),
        // Callbacks carry no running time or file hash, so the video is checked at once.
        ...(recheck ? { providerCheckedAt: null } : {}),
        ...(becameReady || identified ? { providerFileHash: fileHash ?? null } : {}),
        ...(measured ? { durationSeconds } : {}),
      },
    });
  if (replaced && titleId) await returnReplacedVideo(tx, titleId, id);
  return { assetId: id, state: next, applied };
}

async function owner(tx: Tx, { libraryId, videoId }: { libraryId: string; videoId: string }) {
  const asset = await tx.playableAsset.findUnique({
    where: { providerLibraryId_providerVideoId: { providerLibraryId: libraryId, providerVideoId: videoId } },
    select: { titleId: true, episode: { select: { season: { select: { titleId: true } } } } },
  });
  return asset?.titleId ?? asset?.episode?.season.titleId ?? null;
}

const recheckMs = 5 * 60_000;

// Videos to ask the provider about: unfinished ones, in case a callback was lost, and ready
// ones, in case their file was replaced. Each is claimed for five minutes.
export async function claimVideoChecks(tx: Tx, libraryId: string, now = new Date()) {
  const rows = await tx.$queryRaw<{ videoId: string }[]>`
    UPDATE "PlayableAsset" SET "providerCheckedAt" = ${now}
    WHERE id IN (
      SELECT id FROM "PlayableAsset"
      WHERE "providerLibraryId" = ${libraryId} AND "providerVideoId" IS NOT NULL
        AND state IN ('PENDING', 'UPLOADING', 'PROCESSING', 'READY')
        AND ("providerCheckedAt" IS NULL OR "providerCheckedAt" <= ${new Date(now.getTime() - recheckMs)})
      ORDER BY "providerCheckedAt" NULLS FIRST, id
      LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING "providerVideoId" AS "videoId"`;
  return rows.map(({ videoId }) => videoId);
}
