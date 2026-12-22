import { pageQuery, plansResponse } from "@matka/contracts/v1";
import { apiError } from "../errors";

export function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const params = Object.fromEntries(query);
  const page = pageQuery.safeParse(params);
  if (!page.success || query.size !== Object.keys(params).length) {
    return apiError({ code: "INVALID_REQUEST" });
  }

  // The catalog has no published offers until plan publishing is connected.
  const body = plansResponse.safeParse({ items: [], page: { ...page.data, nextOffset: null } });
  if (!body.success) return apiError({ code: "INTERNAL_ERROR" });
  return Response.json(body.data, { headers: { "Cache-Control": "no-store" } });
}
