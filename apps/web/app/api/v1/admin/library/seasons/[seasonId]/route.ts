import { z } from "zod";
import { auth, invalid, json, response, seasonInput, seasonTitle, unavailable } from "../../_lib";
import { editTitle } from "../../publication";

export async function PATCH(request: Request, context: { params: Promise<{ seasonId: string }> }) {
  const permission = await auth(request, "admin.library.season.update");
  if (permission instanceof Response) return permission;
  const { seasonId } = await context.params;
  if (!z.uuid().safeParse(seasonId).success) return invalid();
  const parsed = seasonInput.partial().safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const titleId = await seasonTitle(permission, seasonId);
    const season = await editTitle(permission, titleId, "season.update", (tx) =>
      tx.season.update({
        where: { id: seasonId },
        data: parsed.data,
      }),
    );
    return season instanceof Response ? season : response(season);
  } catch {
    return unavailable();
  }
}
