import "server-only";
import type { ContinueWatchingItem } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { availableAt, readyAsset, viewerMedia, watchedPercent } from "../availability";

// Older progress than this never reaches the row, which keeps the query bounded.
const recentProgress = 200;

// The viewer's part-watched titles, latest first, as both devices see them.
export async function continueWatching(
  db: Prisma.TransactionClient, profileId: string, time = new Date(),
): Promise<ContinueWatchingItem[]> {
  const rows = await db.viewingProgress.findMany({
    where: { profileId, asset: readyAsset },
    orderBy: [{ updatedAt: "desc" }, { assetId: "asc" }],
    take: recentProgress,
    select: {
      seconds: true,
      updatedAt: true,
      asset: { select: { id: true, titleId: true, episode: { select: { season: { select: { titleId: true } } } } } },
    },
  });
  // The first row met for a title is the one watched last.
  const latest = new Map<string, (typeof rows)[number]>();
  const started = new Set<string>();
  for (const row of rows) {
    const titleId = row.asset.titleId ?? row.asset.episode?.season.titleId;
    if (!titleId) continue;
    if (!latest.has(titleId)) latest.set(titleId, row);
    // A restarted episode sits at 0, which still counts for a title watched before.
    if (row.seconds > 0) started.add(titleId);
  }
  const hidden = new Map(
    (await db.continueWatchingDismissal.findMany({ where: { profileId, titleId: { in: [...latest.keys()] } } }))
      .map(({ titleId, hiddenAt }) => [titleId, hiddenAt]),
  );
  const media = viewerMedia(profileId);
  const titles = await db.title.findMany({
    where: { ...availableAt(time), id: { in: [...latest.keys()] } },
    select: {
      id: true, format: true, assets: media,
      seasons: {
        orderBy: { number: "asc" },
        select: { number: true, episodes: { orderBy: { number: "asc" }, select: { number: true, name: true, assets: media } } },
      },
    },
  });
  const available = new Map(titles.map((title) => [title.id, title]));

  return [...latest].flatMap(([titleId, { updatedAt, asset }]) => {
    const title = available.get(titleId);
    const hiddenAt = hidden.get(titleId);
    if (!title || !started.has(titleId) || (hiddenAt && hiddenAt >= updatedAt)) return [];
    const playable = title.format === "SERIES"
      ? title.seasons.flatMap((season) =>
          season.episodes.map(({ number, name, assets }) => ({ episode: { season: season.number, number, name }, assets })),
        )
      : [{ episode: null, assets: title.assets }];
    const ready = playable.flatMap(({ episode, assets: [media] }) => (media ? [{ episode, media }] : []));
    const at = ready.findIndex(({ media }) => media.id === asset.id);
    if (at < 0) return [];
    const percentOf = ({ media }: (typeof ready)[number]) =>
      watchedPercent(media.progress[0]?.seconds ?? 0, media.durationSeconds);
    // A finished episode hands over to the next unfinished one. None left drops the title.
    const next = percentOf(ready[at]) === 100 ? ready.slice(at + 1).find((item) => percentOf(item) !== 100) : ready[at];
    return next ? [{ titleId, episode: next.episode, percent: percentOf(next) }] : [];
  });
}

export async function hideFromContinueWatching(
  db: Prisma.TransactionClient, profileId: string, titleId: string, time = new Date(),
) {
  const watched = await db.viewingProgress.findFirst({
    where: { profileId, asset: { OR: [{ titleId }, { episode: { season: { titleId } } }] } },
    select: { assetId: true },
  });
  // Nothing watched means nothing to hide, and no row for an unknown title.
  if (!watched) return;
  await db.continueWatchingDismissal.upsert({
    where: { profileId_titleId: { profileId, titleId } },
    create: { profileId, titleId, hiddenAt: time },
    update: { hiddenAt: time },
  });
}
