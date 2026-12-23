import { apiError } from "../../errors";
import { viewerAccount } from "../../viewer";
import { paidThrough } from "../../commerce";

export async function GET(request: Request) {
  if (process.env.MATKA_ENV !== "development") return apiError({ code: "FORBIDDEN" });
  try {
    const profileId = await viewerAccount(request);
    if (!profileId) return apiError({ code: "FORBIDDEN" });
    const { db } = await import("@matka/database");
    const now = new Date();
    if (!(await paidThrough(db, profileId, now))) return apiError({ code: "FORBIDDEN" });
    const title = await db.title.findUnique({
      where: {
        id: "17d81900-3082-45ed-a862-01718d221700",
        state: "PUBLISHED",
        rating: "U",
        indiaAvailable: true,
        rights: {
          some: { territory: "IN", startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        },
      },
      select: {
        name: true,
        rating: true,
        descriptors: true,
        seasons: {
          select: {
            episodes: {
              orderBy: { number: "asc" },
              select: {
                number: true,
                name: true,
                assets: {
                  where: { providerLibraryId: "matka-demo", state: "READY" },
                  select: { id: true, progress: { where: { profileId }, select: { seconds: true } } },
                },
              },
            },
          },
        },
      },
    });
    const episodes = title?.seasons[0]?.episodes.flatMap((episode) => {
      const asset = episode.assets[0];
      return asset
        ? [
            {
              assetId: asset.id,
              name: episode.name,
              number: episode.number,
              seconds: asset.progress[0]?.seconds ?? 0,
            },
          ]
        : [];
    });
    return Response.json(
      title && episodes?.length
        ? {
            name: title.name,
            rating: title.rating,
            descriptors: title.descriptors,
            episodes,
          }
        : null,
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
