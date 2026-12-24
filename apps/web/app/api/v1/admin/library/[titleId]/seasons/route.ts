import { z } from "zod";
import { auth, invalid, json, response, seasonInput, unavailable } from "../../_lib";
import { editTitle } from "../../publication";

export async function GET(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.season.list");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!z.uuid().safeParse(titleId).success) return invalid();
  try {
    const seasons = await permission.db.season.findMany({
      where: { titleId },
      orderBy: { number: "asc" },
      include: {
        episodes: { orderBy: { number: "asc" }, include: { assets: true } },
      },
    });
    return response({ items: seasons });
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.season.create");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!z.uuid().safeParse(titleId).success) return invalid();
  const parsed = seasonInput.safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const season = await editTitle(permission, titleId, "season.create", (tx) =>
      tx.season.create({
        data: { titleId, ...parsed.data },
        include: { episodes: true },
      }),
    );
    return season instanceof Response ? season : response(season, 201);
  } catch {
    return unavailable();
  }
}
