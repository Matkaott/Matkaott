import { z } from "zod";
import { viewerAccount } from "../viewer";
import { apiError } from "../errors";
import { paidThrough } from "../commerce";

async function list(request: Request) {
  try {
    return await change(request);
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}

async function change(request: Request) {
  const profileId = await viewerAccount(request);
  if (!profileId) return apiError({ code: "FORBIDDEN" });
  const { db } = await import("@matka/database");
  const now = new Date();
  const visible = {
    state: "PUBLISHED" as const,
    indiaAvailable: true,
    rights: {
      some: {
        territory: "IN",
        startsAt: { lte: now },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      },
    },
  };
  if (request.method !== "DELETE" && !(await paidThrough(db, profileId, now)))
    return apiError({ code: "FORBIDDEN" });
  if (request.method === "GET") {
    const items = await db.watchlistEntry.findMany({
      where: { profileId, title: visible },
      select: { titleId: true, addedAt: true },
      orderBy: { addedAt: "desc" },
    });
    return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
  }
  const data = z.strictObject({ titleId: z.uuid() }).safeParse(await request.json().catch(() => null));
  if (!data.success) return apiError({ code: "INVALID_REQUEST" });
  const { titleId } = data.data;
  if (request.method === "DELETE") await db.watchlistEntry.deleteMany({ where: { profileId, titleId } });
  else {
    if (!(await db.title.findFirst({ where: { id: titleId, ...visible } })))
      return apiError({ code: "FORBIDDEN" });
    await db.watchlistEntry.createMany({ data: [{ profileId, titleId }], skipDuplicates: true });
  }
  return new Response(null, { status: 204 });
}

export { list as GET, list as POST, list as DELETE };
