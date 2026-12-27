import type { HomeSection } from "@matka/contracts/v1";

export const formats = ["All", "Series", "Film", "Short film"] as const;
export type Format = (typeof formats)[number];
export type Title = {
  id: number | string;
  name: string;
  format: Exclude<Format, "All">;
  genre: string;
  cast: string[];
  minutes?: number;
  story: string;
  // Catalogue titles only. Samples use the shared poster sheet.
  artwork?: { id: string; alt: string } | null;
};
// Development fixtures follow the approved poster sheet, left to right.
const samples: [string, Title["format"], string, string, string, number, string][] = [
  [
    "Raat Rani",
    "Series",
    "Mystery",
    "Mira Sen",
    "Arjun Rao",
    42,
    "A night radio host hears a caller describe a crime that has yet to happen.",
  ],
  [
    "The Last Train",
    "Film",
    "Thriller",
    "Kabir Das",
    "Mira Sen",
    108,
    "A stranger boards the last local carrying a ticket dated twenty years ago.",
  ],
  [
    "Baarish",
    "Short film",
    "Romance",
    "Tara Roy",
    "Neel Shah",
    18,
    "A sudden monsoon brings two former friends back to the same tea stall.",
  ],
  [
    "Aakhri Daav",
    "Film",
    "Crime",
    "Arjun Rao",
    "Kabir Das",
    121,
    "A card dealer stakes his freedom on one last hand.",
  ],
  [
    "Mirage",
    "Series",
    "Thriller",
    "Ira Bose",
    "Tara Roy",
    37,
    "A photographer follows a trail of impossible portraits into the desert.",
  ],
  [
    "The Guest",
    "Film",
    "Mystery",
    "Neel Shah",
    "Ira Bose",
    94,
    "An unexpected guest knows every secret in the house.",
  ],
  [
    "Ruhani",
    "Series",
    "Drama",
    "Mira Sen",
    "Tara Roy",
    35,
    "Three sisters return to their childhood home for one extraordinary summer.",
  ],
  [
    "City of Glass",
    "Film",
    "Drama",
    "Kabir Das",
    "Ira Bose",
    113,
    "An architect discovers the hidden cost of the city she helped build.",
  ],
  [
    "Midnight Taxi",
    "Short film",
    "Crime",
    "Neel Shah",
    "Arjun Rao",
    22,
    "A cab driver takes a detour that changes two lives.",
  ],
  [
    "Kohra",
    "Series",
    "Mystery",
    "Ira Bose",
    "Mira Sen",
    48,
    "A mountain town wakes to find its only road has disappeared.",
  ],
  [
    "Ek Pal",
    "Short film",
    "Romance",
    "Tara Roy",
    "Kabir Das",
    16,
    "Two commuters have one stop to decide whether to meet again.",
  ],
  [
    "Dusk",
    "Film",
    "Thriller",
    "Arjun Rao",
    "Neel Shah",
    102,
    "A journalist races the sunset to reach a witness on an isolated island.",
  ],
];
export const catalogue: Title[] = samples.map(([name, format, genre, a, b, minutes, story], i) => ({
  id: i + 1,
  name,
  format,
  genre,
  cast: [a, b],
  minutes,
  story,
}));
export function findTitles(query: string, format: Format, items = catalogue) {
  const q = query.trim().toLowerCase();
  return items.filter(
    (t) =>
      (format === "All" || t.format === format) &&
      [t.name, t.genre, ...t.cast].some((value) => value.toLowerCase().includes(q)),
  );
}
export function resolveSection(
  section: HomeSection, time: number, saved: Title["id"][], returning = false, items = catalogue,
  upcoming: Title[] = [],
  // A signed-in viewer's own titles. Previews fall back to samples for a returning subscriber.
  resumable: Title["id"][] = returning ? [5, 7] : [],
) {
  const { visible, startsAt, endsAt, source, filter, limit } = section;
  if (!visible || (startsAt && Date.parse(startsAt) > time) || (endsAt && Date.parse(endsAt) <= time))
    return [];
  function ordered(ids: Title["id"][], from = items) {
    return [...new Set(ids)].flatMap((id) => from.filter((t) => t.id === id));
  }
  // The server already chose and limited this row from the catalogue.
  if (section.items) return ordered(section.items, [...items, ...upcoming]);
  // The same whole-name rule the server uses. An empty filter matches every title.
  const wanted = filter.trim().toLowerCase();
  const matches = (s: string) => !wanted || s.trim().toLowerCase() === wanted;
  function candidates() {
    switch (source) {
      case "Manual":
        return filter.trim()
          ? ordered(
              filter
                .trim()
                .split(/[\s,]+/)
                .map(id => /^\d+$/.test(id) ? Number(id) : id.toLowerCase()),
            )
          : items;
      case "My list":
        return ordered(saved);
      case "Continue watching":
        return ordered(resumable);
      case "Because you watched":
        return returning ? ordered([2, 12, 6]) : [];
      case "By genre":
        return items.filter((t) => matches(t.genre));
      case "By cast":
        return items.filter((t) => t.cast.some(matches));
      case "Recently added episodes":
        return items.filter((t) => t.format === "Series").reverse();
      case "Coming soon":
        return [];
      case "New releases":
        return [...items].reverse();
      case "Top 10":
      case "Trending now":
        return ordered([5, 1, 9, 3, 2, 6, 10, 8, 4, 7]);
    }
  }
  return candidates().slice(0, limit);
}
function row(
  name: string,
  layout: HomeSection["layout"],
  source: HomeSection["source"],
  filter = "",
  limit = 10,
): HomeSection {
  return { name, layout, source, filter, visible: true, limit };
}
export const sampleHome = [
  row("In the spotlight", "Hero carousel", "Manual", "1,5,2"),
  row("My List", "Portrait", "My list"),
  row("New releases", "Portrait", "New releases"),
  row("Explore by genre", "Categories", "Manual"),
  row("Top 10 on Matka", "Top 10", "Top 10"),
  row("Fresh episodes", "Landscape", "Recently added episodes"),
  row("The weekend pick", "Featured", "Manual", "6"),
  row("Explore by cast", "Cast", "Manual"),
  row("Short on time?", "Banner", "Manual", "3"),
];
