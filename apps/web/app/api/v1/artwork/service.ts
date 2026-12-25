import "server-only";
import type { ArtworkKind } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { availableAt, latestArtwork } from "../availability";
import { announced } from "../home/sources";

// One crop of a title's current artwork, only while the viewer may see the title:
// watchable now, or announced on the live homepage. Replaced uploads are not served.
export async function viewerCrop(db: Prisma.TransactionClient, artworkId: string, kind: ArtworkKind, time = new Date()) {
  const artwork = await db.artwork.findUnique({ where: { id: artworkId }, select: { titleId: true } });
  if (!artwork) return null;
  const { titleId } = artwork;
  const current = await db.artwork.findFirst({ where: { titleId }, ...latestArtwork });
  if (current?.id !== artworkId) return null;
  if (!(await db.title.count({ where: { ...availableAt(time), id: titleId } })) && !(await announced(db, titleId, time)))
    return null;
  return db.artworkCrop.findUnique({
    where: { artworkId_kind: { artworkId, kind: kind.toUpperCase() as Uppercase<ArtworkKind> } },
    select: { bytes: true, mime: true },
  });
}
