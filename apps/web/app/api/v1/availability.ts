import "server-only";
import type { Prisma } from "@matka/database";

export const eligibleTitle = { state: "PUBLISHED", indiaAvailable: true, rating: "U" } as const;
export const readyAsset = { state: "READY", trailers: { none: {} } } as const;

export function currentRights(now: Date) {
  return { territory: "IN", startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] };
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
