import { z } from "zod";
import { auth, episodeInput, episodeTitle, invalid, json, response, unavailable } from "../../_lib";
import { editTitle } from "../../publication";

export async function PATCH(request: Request, context: { params: Promise<{ episodeId: string }> }) {
  const permission = await auth(request, "admin.library.episode.update");
  if (permission instanceof Response) return permission;
  const { episodeId } = await context.params;
  if (!z.uuid().safeParse(episodeId).success) return invalid();
  const parsed = episodeInput.partial().safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const titleId = await episodeTitle(permission, episodeId);
    const episode = await editTitle(permission, titleId, "episode.update", async (tx) => {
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
    return episode instanceof Response ? episode : response(episode);
  } catch {
    return unavailable();
  }
}
