import "server-only";
import { type ReadinessItem, readinessItems } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";

export const eligibleTitle = { state: "PUBLISHED", indiaAvailable: true, rating: "U" } as const;
export const readyAsset = { state: "READY", trailers: { none: {} } } as const;

export function currentRights(now: Date) {
  return { territory: "IN", startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
}

// Lists what still blocks publication. Stricter than viewer eligibility for series:
// every episode needs media, so encoding alone cannot release an unfinished episode.
export async function missingRequirements(db: Prisma.TransactionClient, titleId: string, now = new Date()) {
  const ready = { where: readyAsset, select: { id: true }, take: 1 };
  const title = await db.title.findUniqueOrThrow({
    where: { id: titleId },
    select: {
      format: true, rating: true, descriptors: true, indiaAvailable: true, assets: ready,
      rights: { where: currentRights(now), select: { id: true }, take: 1 },
      seasons: { select: { episodes: { select: { assets: ready } } } },
    },
  });
  const playables = title.format === "SERIES" ? title.seasons.flatMap((season) => season.episodes) : [title];
  const met: Record<ReadinessItem, boolean> = {
    MEDIA: playables.length > 0 && playables.every(({ assets }) => assets.length > 0),
    RIGHTS: title.rights.length > 0,
    RATING: title.rating === eligibleTitle.rating,
    DESCRIPTORS: title.descriptors.length > 0,
    INDIA_AVAILABILITY: title.indiaAvailable === eligibleTitle.indiaAvailable,
  };
  return readinessItems.filter((item) => !met[item]);
}

export async function availableTitles(db: Prisma.TransactionClient, time = new Date()) {
  const rows = await db.title.findMany({
    where: {
      ...eligibleTitle,
      rights: { some: currentRights(time) },
      OR: [
        { assets: { some: readyAsset } },
        { seasons: { some: { episodes: { some: { assets: { some: readyAsset } } } } } },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, format: true, genres: true, synopsis: true, credits: true },
  });
  return rows.map(({ id, name, format, genres, synopsis, credits }) => {
    const cast = credits && typeof credits === "object" && "cast" in credits ? credits.cast : null;
    return {
      id,
      name,
      format: { MOVIE: "Film", SERIES: "Series", SHORT_FILM: "Short film" }[format],
      genre: genres[0] ?? "",
      story: synopsis ?? "",
      cast:
        typeof cast === "string"
          ? cast
              .split(",")
              .map((person) => person.trim())
              .filter(Boolean)
          : [],
    };
  });
}
