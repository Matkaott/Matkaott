import { z } from "zod";
import { authorize } from "../staff";
import { apiError } from "../../errors";
import { layouts, sources } from "../../../../admin/home-model";

const date = z.iso.datetime().nullable();
const section = z
  .strictObject({
    name: z.string().trim().min(1).max(80),
    layout: z.enum(layouts),
    source: z.enum(sources),
    limit: z.int().min(1).max(100),
    visible: z.boolean(),
    filter: z.string().trim().max(2000),
    startsAt: date.optional(),
    endsAt: date.optional(),
  })
  .refine((s) => !s.startsAt || !s.endsAt || Date.parse(s.startsAt) < Date.parse(s.endsAt));
const draft = z.strictObject({
  revision: z.int().positive(),
  scheduledAt: date,
  sections: z.array(section).min(1).max(50),
});

export async function GET(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.read");
  if (auth instanceof Response) return auth;
  return Response.json(await auth.db.homeVersion.findFirstOrThrow({ orderBy: { revision: "desc" } }), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const auth = await authorize(request, "homepage.edit", "home.save");
  if (auth instanceof Response) return auth;
  const input = draft.safeParse(await request.json().catch(() => null));
  if (!input.success) return apiError({ code: "INVALID_REQUEST" });
  const { revision, sections, scheduledAt } = input.data;
  return auth.db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(24010000)`;
    const current = await tx.homeVersion.findFirstOrThrow({ orderBy: { revision: "desc" } });
    if (current.revision !== revision)
      return Response.json({ error: { code: "STALE_REVISION" } }, { status: 409 });
    const saved = await tx.homeVersion.create({
      data: {
        revision: revision + 1,
        sections,
        scheduledAt,
        authorId: auth.staffId,
      },
    });
    await tx.staffAuditRecord.create({
      data: {
        actorStaffId: auth.staffId,
        action: "home.save",
        resourceType: "homepage",
        resourceId: String(saved.revision),
        reason: "Saved draft",
        outcome: "SUCCESS",
      },
    });
    return Response.json(saved, { status: 201 });
  });
}
