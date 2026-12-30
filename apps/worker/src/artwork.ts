import { bunnyStorage, storeArtwork } from "@matka/bunny";
import { db } from "@matka/database";

let retryAt = 0;

// Moves one artwork's files from the database to storage, once storage is configured. The
// database copy goes only after storage has confirmed every file. Two workers may send the
// same files, which is harmless. After a failure it waits five minutes, so that a storage
// outage does not hold up scheduled releases.
export async function runArtworkMove() {
  const store = bunnyStorage();
  if (!store || Date.now() < retryAt) return;
  const artwork = await db.artwork.findFirst({
    where: { storedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { crops: true },
  });
  if (!artwork?.original) return;
  const { id, original, originalMime } = artwork;
  try {
    const crops = artwork.crops.map(({ kind, bytes, mime }) => {
      if (!bytes) throw new Error("Crop has no bytes");
      return { kind, bytes, mime };
    });
    await storeArtwork(store, id, { original: { bytes: original, mime: originalMime }, crops });
    await db.$transaction([
      db.artwork.updateMany({ where: { id, storedAt: null }, data: { storedAt: new Date(), original: null } }),
      db.artworkCrop.updateMany({ where: { artworkId: id }, data: { bytes: null } }),
    ]);
  } catch {
    retryAt = Date.now() + 5 * 60_000;
    console.error(JSON.stringify({ event: "artwork.move.failed", artworkId: id }));
  }
}
