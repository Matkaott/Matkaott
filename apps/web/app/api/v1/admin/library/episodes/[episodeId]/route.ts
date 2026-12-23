import { z } from "zod";
import { auth, episodeInput, invalid, json, response, unavailable } from "../../_lib";

export async function PATCH(request: Request, context: { params: Promise<{ episodeId: string }> }) {
  const permission = await auth(request, "admin.library.episode.update");
  if (permission instanceof Response) return permission;
  const { episodeId } = await context.params;
  if (!z.uuid().safeParse(episodeId).success) return invalid();
  const parsed = episodeInput.partial().safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const episode = await permission.db.$transaction(async (tx) => {
      const current = await tx.episode.findUniqueOrThrow({ where: { id: episodeId } });
      const number = parsed.data.number;
      if (number && number !== current.number) {
        const seasonId = current.seasonId;
        const other = await tx.episode.findUnique({ where: { seasonId_number: { seasonId, number } } });
        if (other) {
          const last = await tx.episode.aggregate({ where: { seasonId }, _max: { number: true } });
          await tx.episode.update({ where: { id: other.id }, data: { number: (last._max.number ?? 0) + 1 } });
          await tx.episode.update({ where: { id: episodeId }, data: parsed.data });
          await tx.episode.update({ where: { id: other.id }, data: { number: current.number } });
          return { ...current, ...parsed.data };
        }
      }
      return tx.episode.update({
        where: { id: episodeId },
        data: parsed.data,
      });
    });
    return response(episode);
  } catch {
    return unavailable();
  }
}
