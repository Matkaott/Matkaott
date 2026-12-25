import "server-only";
import type { Section, TitleCard } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { availableAt, cardFields, currentRights, eligibleTitle, hasMedia, readyAsset, toCard } from "../availability";

type Db = Prisma.TransactionClient;

const sameName = (value: string, filter: string) => value.trim().toLowerCase() === filter.toLowerCase();

async function released(db: Db, time: Date) {
  const rows = await db.title.findMany({
    where: availableAt(time),
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: {
      ...cardFields,
      createdAt: true,
      revisions: { where: { action: "publish" }, orderBy: { revision: "asc" }, take: 1, select: { createdAt: true } },
      seasons: {
        select: { episodes: { where: { assets: { some: readyAsset } }, select: { createdAt: true } } },
      },
    },
  });
  return rows.map((row) => ({
    card: toCard(row),
    genres: row.genres,
    // Editing and publishing again does not make a title new.
    releasedAt: (row.revisions[0]?.createdAt ?? row.createdAt).getTime(),
    episodeAt: Math.max(0, ...row.seasons.flatMap((season) => season.episodes.map((e) => e.createdAt.getTime()))),
  }));
}

// Scheduled releases and titles whose India rights start later, soonest first.
async function comingSoon(db: Db, time: Date) {
  const rows = await db.title.findMany({
    where: {
      indiaAvailable: eligibleTitle.indiaAvailable,
      rating: eligibleTitle.rating,
      // hasMedia is itself an OR, so it sits beside the state rule.
      AND: hasMedia,
      OR: [
        { state: "SCHEDULED", publishAt: { gt: time } },
        { state: "PUBLISHED", rights: { none: currentRights(time) } },
      ],
    },
    select: {
      ...cardFields,
      publishAt: true,
      rights: { where: { territory: "IN" }, select: { startsAt: true, endsAt: true } },
    },
  });
  return rows
    .flatMap((row) => {
      // Only a scheduled title keeps a release time.
      const releases = row.publishAt
        ? [row.publishAt]
        : row.rights.map((right) => right.startsAt).filter((start) => start > time);
      const open = releases.filter((release) =>
        row.rights.some((r) => r.startsAt <= release && (!r.endsAt || r.endsAt > release)),
      );
      return open.length ? [{ card: toCard(row), releaseAt: Math.min(...open.map(Number)) }] : [];
    })
    .sort((a, b) => a.releaseAt - b.releaseAt || a.card.name.localeCompare(b.card.name));
}

const inWindow = ({ visible, startsAt, endsAt }: Section, time: Date) =>
  visible && !(startsAt && Date.parse(startsAt) > +time) && !(endsAt && Date.parse(endsAt) <= +time);

// Fills the rows whose titles come from the catalogue. Other sources are left to the viewer.
export async function fillSections(db: Db, sections: Section[], time: Date) {
  const wants = (source: Section["source"]) => sections.some((s) => s.source === source && inWindow(s, time));
  const needsReleased = (["New releases", "Recently added episodes", "By genre", "By cast"] as const).some(wants);
  const titles = needsReleased ? await released(db, time) : [];
  const soon = wants("Coming soon") ? await comingSoon(db, time) : [];
  const upcoming = new Map<string, TitleCard>();

  function candidates({ source, filter }: Section) {
    switch (source) {
      case "New releases":
        return titles.toSorted((a, b) => b.releasedAt - a.releasedAt);
      case "Recently added episodes":
        return titles.filter((t) => t.card.format === "Series" && t.episodeAt).toSorted((a, b) => b.episodeAt - a.episodeAt);
      case "By genre":
        return titles.filter((t) => !filter || t.genres.some((genre) => sameName(genre, filter)));
      case "By cast":
        return titles.filter((t) => !filter || t.card.cast.some((person) => sameName(person, filter)));
      case "Coming soon":
        return soon;
      default:
        return null;
    }
  }

  const filled = sections.map((section) => {
    const found = candidates(section);
    if (!found) return section;
    // Hidden rows carry nothing, so an unannounced title stays private.
    const chosen = inWindow(section, time) ? found.slice(0, section.limit) : [];
    if (section.source === "Coming soon") for (const { card } of chosen) upcoming.set(card.id, card);
    return { ...section, items: chosen.map(({ card }) => card.id) };
  });
  return { sections: filled, upcoming: [...upcoming.values()] };
}
