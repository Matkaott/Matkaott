import "server-only";
import type { ContinueWatchingItem } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { availableAt, readyAsset, watchedPercent } from "../availability";

// Older progress than this never reaches the row, which keeps the query bounded.
const recentProgress = 200;

// The viewer's part-watched titles, latest first, as both devices see them.
export async function continueWatching(
  db: Prisma.TransactionClient, profileId: string, time = new Date(),
): Promise<ContinueWatchingItem[]> {
  const rows = await db.viewingProgress.findMany({
    where: { profileId, seconds: { gt: 0 }, asset: readyAsset },
    orderBy: [{ updatedAt: "desc" }, { assetId: "asc" }],
    take: recentProgress,
    select: {
      updatedAt: true,
      asset: { select: { id: true, titleId: true, episode: { select: { season: { select: { titleId: true } } } } } },
    },
  });
  // The first row met for a title is the one watched last.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const titleId = row.asset.titleId ?? row.asset.episode?.season.titleId;
    if (titleId && !latest.has(titleId)) latest.set(titleId, row);
  }
  const hidden = new Map(
    (await db.continueWatchingDismissal.findMany({ where: { profileId, titleId: { in: [...latest.keys()] } } }))
      .map(({ titleId, hiddenAt }) => [titleId, hiddenAt]),
  );
  const media = {
    where: readyAsset,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 1,
    select: { id: true, durationSeconds: true, progress: { where: { profileId }, select: { seconds: true } } },
  } satisfies Prisma.PlayableAssetFindManyArgs;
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
    if (!title || (hiddenAt && hiddenAt >= updatedAt)) return [];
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
    // A finished episode hands over to the next one. Nothing left to watch drops the title.
    const next = percentOf(ready[at]) === 100 ? ready[at + 1] : ready[at];
    if (!next) return [];
    const percent = percentOf(next);
    return [{ titleId, episode: next.episode, percent: percent === 100 ? 0 : percent }];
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
