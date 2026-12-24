import { titlesQuery, titlesResponse } from "@matka/contracts/v1";
import { searchTitles } from "../availability";
import { apiError } from "../errors";
import { viewerAccount } from "../viewer";

export async function GET(request: Request) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const query = new URL(request.url).searchParams;
    const params = Object.fromEntries(query);
    const input = titlesQuery.safeParse(params);
    if (!input.success || query.size !== Object.keys(params).length) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    return Response.json(titlesResponse.parse(await searchTitles(db, input.data)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
