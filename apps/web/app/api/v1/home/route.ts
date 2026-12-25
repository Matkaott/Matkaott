import { availableTitles } from "../availability";
import { homeLayout, homeResponse } from "@matka/contracts/v1";
import { apiError } from "../errors";
import { fillSections } from "./sources";
import { viewerAccount } from "../viewer";

export async function GET(request: Request) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const { db } = await import("@matka/database");
    const version = await db.homeVersion.findFirst({
      where: { publishedAt: { not: null } },
      select: { revision: true, sections: true },
    });
    if (!version) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
    // Saved layouts contain rules, never a snapshot of a title's availability.
    const layout = homeLayout.parse(version);
    // One instant for every list, so a release or expiry cannot fall between them.
    const time = new Date();
    const titles = await availableTitles(db, time);
    const ids = new Set(titles.map((title) => title.id));
    const sections = layout.sections.flatMap((section) => {
      if (section.source !== "Manual" || !section.filter.trim()) return [section];
      const allowed = section.filter
        .toLowerCase()
        .split(/[\s,]+/)
        .filter(
          (id) => ids.has(id) || (process.env.MATKA_ENV === "development" && /^(?:[1-9]|1[0-2])$/.test(id)),
        );
      // An empty manual filter means all titles, so omit an exhausted selection.
      return allowed.length ? [{ ...section, filter: allowed.join(",") }] : [];
    });
    const filled = await fillSections(db, sections, time);
    return Response.json(homeResponse.parse({ revision: layout.revision, titles, ...filled }), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
