import { z } from "zod";
import { auth, episodeInput, invalid, json, response, unavailable } from "../../../_lib";

export async function GET(request: Request, context: { params: Promise<{ seasonId: string }> }) {
  const permission = await auth(request, "admin.library.episode.list");
  if (permission instanceof Response) return permission;
  const { seasonId } = await context.params;
  if (!z.uuid().safeParse(seasonId).success) return invalid();
  try {
    const episodes = await permission.db.episode.findMany({
      where: { seasonId },
      orderBy: { number: "asc" },
      include: { assets: true },
    });
    return response({ items: episodes });
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request, context: { params: Promise<{ seasonId: string }> }) {
  const permission = await auth(request, "admin.library.episode.create");
  if (permission instanceof Response) return permission;
  const { seasonId } = await context.params;
  if (!z.uuid().safeParse(seasonId).success) return invalid();
  const parsed = episodeInput.safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const episode = await permission.db.episode.create({
      data: { seasonId, ...parsed.data },
      include: { assets: true },
    });
    return response(episode, 201);
  } catch {
    return unavailable();
  }
}
