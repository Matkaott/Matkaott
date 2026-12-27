import { featuredTrailerResponse } from "@matka/contracts/v1";
import { apiError } from "../errors";
import { viewerAccount } from "../viewer";
import { featuredTrailer } from "./service";

export async function GET(request: Request) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const { db } = await import("@matka/database");
    const trailer = await featuredTrailer(db);
    return Response.json(featuredTrailerResponse.parse({ trailer }), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
