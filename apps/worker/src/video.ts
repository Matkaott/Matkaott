import { bunnyLibrary, findVideo } from "@matka/bunny";
import { claimVideoChecks, db, reportVideo } from "@matka/database";

// Asks Bunny about its videos, so a lost callback cannot leave one stuck or hide a replaced file.
// Requests run outside transactions, and one failure does not hold back the rest. They run
// together because the worker's other duties wait for the slowest one.
export async function runVideoReconciliation() {
  const library = bunnyLibrary();
  if (!library) return;
  const check = async (videoId: string) => {
    try {
      const { report, seconds, fileHash } = await findVideo(library, videoId);
      await db.$transaction((tx) =>
        reportVideo(tx, { libraryId: library.id, videoId }, report, { durationSeconds: seconds, fileHash }),
      );
    } catch {
      console.error(JSON.stringify({ event: "video.reconcile.failed", videoId }));
    }
  };
  await Promise.all((await claimVideoChecks(db, library.id)).map(check));
}
