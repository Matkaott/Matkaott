import { availableTitles } from "../availability";
import { homeLayout, homeResponse } from "@matka/contracts/v1";
import { apiError } from "../errors";
import { resolveSections } from "./sources";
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
    const rows = await resolveSections(db, layout.sections, titles, time);
    return Response.json(homeResponse.parse({ revision: layout.revision, titles, ...rows }), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
