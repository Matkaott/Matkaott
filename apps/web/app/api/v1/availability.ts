import "server-only";
import type { TitleCard, TitleDetail, TitlesQuery } from "@matka/contracts/v1";
import { watchableUntil } from "./commerce";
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
// Closing credits need not play out for something to count as finished.
export function watchedPercent(seconds: number, duration: number | null) {
  if (!duration) return null;
  return seconds >= duration * 0.95 ? 100 : Math.floor((seconds / duration) * 100);
}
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

// Titles like this one that the viewer may watch now. Null when the title is not available.
export async function similarTitles(db: Prisma.TransactionClient, id: string, time = new Date(), limit = 20) {
  const available = await availableTitles(db, time);
  const cards = new Map(available.map((card) => [card.id, card]));
  if (!cards.has(id)) return null;
  const { rankSimilar } = await import("@matka/database");
  const ranked = await rankSimilar(db, id, [...cards.keys()], limit);
  return ranked.flatMap((other) => cards.get(other) ?? []);
}

// Only the simulation can deliver video until signed streaming exists, so outside
// development no trailer is offered or served.
export const deliversTrailers = () => process.env.MATKA_ENV === "development";
export const deliverableTrailer = {
  approvedForPreview: true,
  asset: { state: "READY", providerLibraryId: "matka-demo" },
} as const;

// The asset a title or episode plays, with where this viewer stopped in it.
export const viewerMedia = (profileId: string) =>
  ({
    where: readyAsset,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 1,
    select: { id: true, durationSeconds: true, progress: { where: { profileId }, select: { seconds: true } } },
  }) satisfies Prisma.PlayableAssetFindManyArgs;

// One available title with what this viewer may do with it. Null when the title is not available.
export async function titleDetail(
  db: Prisma.TransactionClient, accountId: string, id: string, time = new Date(),
): Promise<TitleDetail | null> {
  const media = viewerMedia(accountId);
  const title = await db.title.findFirst({
    where: { ...availableAt(time), id },
    select: {
      ...cardFields, rating: true, ratingAdvice: true, descriptors: true, languages: true,
      assets: media,
      seasons: {
        orderBy: { number: "asc" },
        select: {
          number: true, name: true,
          episodes: { orderBy: { number: "asc" }, select: { number: true, name: true, synopsis: true, assets: media } },
        },
      },
      trailers: {
        where: deliverableTrailer,
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!title) return null;
  const playable = (assets: typeof title.assets) => {
    const [asset] = assets;
    return asset
      ? {
          assetId: asset.id,
          minutes: asset.durationSeconds ? Math.max(1, Math.round(asset.durationSeconds / 60)) : null,
          seconds: asset.progress[0]?.seconds ?? 0,
          percent: watchedPercent(asset.progress[0]?.seconds ?? 0, asset.durationSeconds),
        }
      : null;
  };
  const series = title.format === "SERIES";
  return {
    ...toCard(title),
    genres: title.genres,
    rating: title.rating ?? "",
    advice: title.ratingAdvice,
    descriptors: title.descriptors,
    languages: title.languages,
    feature: series ? null : playable(title.assets),
    seasons: series
      ? title.seasons
          .filter((season) => season.episodes.length)
          .map(({ number, name, episodes }) => ({
            number, name,
            episodes: episodes.map(({ assets, ...episode }) => ({ ...episode, media: playable(assets) })),
          }))
      : [],
    trailer: deliversTrailers() && title.trailers.length > 0,
    canPlay: Boolean(await watchableUntil(db, accountId, time)),
  };
}
