import { z } from "zod";
import { assetInput, auth, invalid, json, jsonValue, response, unavailable } from "../../_lib";
import { editTitle } from "../../publication";

export async function PATCH(request: Request, context: { params: Promise<{ assetId: string }> }) {
  const permission = await auth(request, "admin.library.asset.update");
  if (permission instanceof Response) return permission;
  const { assetId } = await context.params;
  if (!z.uuid().safeParse(assetId).success) return invalid();
  const parsed = assetInput.omit({ titleId: true, episodeId: true }).safeParse(await json(request));
  if (!parsed.success) return invalid();
  if (parsed.data.state === "READY") return invalid();
  try {
    const { captions, ...input } = parsed.data;
    const owner = await permission.db.playableAsset.findUnique({
      where: { id: assetId },
      select: { titleId: true, episode: { select: { season: { select: { titleId: true } } } } },
    });
    const titleId = owner?.titleId ?? owner?.episode?.season.titleId;
    const asset = await editTitle(permission, titleId, "asset.update", (tx) =>
      tx.playableAsset.update({
        where: { id: assetId, state: { not: "READY" } },
        data: {
          ...input,
          ...(captions !== undefined ? { captions: jsonValue(captions) } : {}),
        },
      }),
    );
    return asset instanceof Response ? asset : response(asset);
  } catch {
    return unavailable();
  }
}
