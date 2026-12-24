import { homeResponse } from "@matka/contracts/v1";
import { apiError } from "../errors";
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
    return Response.json(homeResponse.parse(version), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
