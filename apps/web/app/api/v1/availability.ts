import "server-only";
import type { TitleCard, TitlesQuery } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { currentRights, eligibleTitle, readyAsset } from "@matka/database/title";

export { currentRights, eligibleTitle, readyAsset };

export const hasMedia = {
  OR: [
    { assets: { some: readyAsset } },
    { seasons: { some: { episodes: { some: { assets: { some: readyAsset } } } } } },
  ],
};
export const availableAt = (time: Date) => ({
  ...eligibleTitle,
  rights: { some: currentRights(time) },
  ...hasMedia,
});
export const latestArtwork = {
  orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  select: { id: true, altText: true },
} satisfies Prisma.ArtworkFindFirstArgs;
export const cardFields = {
  id: true, name: true, format: true, genres: true, synopsis: true, credits: true,
  artworks: { ...latestArtwork, take: 1 },
} satisfies Prisma.TitleSelect;
const formatNames = { MOVIE: "Film", SERIES: "Series", SHORT_FILM: "Short film" } as const;
const formatCodes = { Film: "MOVIE", Series: "SERIES", "Short film": "SHORT_FILM" } as const;

export function toCard(
  { id, name, format, genres, synopsis, credits, artworks }: Prisma.TitleGetPayload<{ select: typeof cardFields }>,
): TitleCard {
  const cast = credits && typeof credits === "object" && "cast" in credits ? credits.cast : null;
  return {
    id,
    name,
    format: formatNames[format],
    genre: genres[0] ?? "",
    story: synopsis ?? "",
    artwork: artworks[0] ? { id: artworks[0].id, alt: artworks[0].altText } : null,
    cast:
      typeof cast === "string"
        ? cast
            .split(",")
            .map((person) => person.trim())
            .filter(Boolean)
        : [],
  };
}

export async function availableTitles(db: Prisma.TransactionClient, time = new Date()) {
  const rows = await db.title.findMany({
    where: availableAt(time),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: cardFields,
  });
  return rows.map(toCard);
}

export async function searchTitles(
  db: Prisma.TransactionClient,
  { q = "", genre = "", cast = "", format, limit, offset }: TitlesQuery,
  time = new Date(),
) {
  // Text matching only orders candidates. Prisma then applies the shared availability rule.
  // strpos keeps % and _ literal. Names that start with the text come first.
  const matches = await db.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM "Title" t
    CROSS JOIN LATERAL (
      SELECT ARRAY(SELECT lower(btrim(g)) FROM unnest(t.genres) g) AS genres,
        ARRAY(SELECT lower(btrim(c)) FROM unnest(string_to_array(t.credits->>'cast', ',')) c) AS people,
        strpos(lower(t.name), lower(${q})) AS position
    ) m
    WHERE (${q} = '' OR m.position > 0
        OR EXISTS (SELECT 1 FROM unnest(m.genres || m.people) label WHERE strpos(label, lower(${q})) > 0))
      AND (${genre} = '' OR lower(${genre}) = ANY(m.genres))
      AND (${cast} = '' OR lower(${cast}) = ANY(m.people))
    ORDER BY CASE m.position WHEN 1 THEN 0 WHEN 0 THEN 2 ELSE 1 END, lower(t.name), t.id`;
  const available = await db.title.findMany({
    where: {
      ...availableAt(time),
      id: { in: matches.map(({ id }) => id) },
      format: format && formatCodes[format],
    },
    select: { id: true },
  });
  const visible = new Set(available.map(({ id }) => id));
  const ordered = matches.filter(({ id }) => visible.has(id));
  const ids = ordered.slice(offset, offset + limit).map(({ id }) => id);
  const rows = new Map(
    (await db.title.findMany({ where: { ...availableAt(time), id: { in: ids } }, select: cardFields })).map((row) => [row.id, row]),
  );
  return {
    items: ids.flatMap((id) => {
      const row = rows.get(id);
      return row ? [toCard(row)] : [];
    }),
    page: { limit, offset, nextOffset: ordered.length > offset + limit ? offset + limit : null },
  };
}
