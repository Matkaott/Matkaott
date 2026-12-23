export const layouts = [
  "Hero carousel",
  "Portrait",
  "Landscape",
  "Top 10",
  "Featured",
  "Categories",
  "Cast",
  "Banner",
] as const;
export const sources = [
  "Manual",
  "New releases",
  "Trending now",
  "Top 10",
  "Continue watching",
  "Recently added episodes",
  "By genre",
  "By cast",
  "Coming soon",
  "Because you watched",
  "My list",
] as const;
export type Section = {
  name: string;
  layout: (typeof layouts)[number];
  source: (typeof sources)[number];
  limit: number;
  visible: boolean;
  filter: string;
  startsAt?: string | null;
  endsAt?: string | null;
};
