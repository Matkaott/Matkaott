import { z } from "zod";
import { assetInput, auth, invalid, json, jsonValue, response, unavailable } from "../../_lib";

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
    const asset = await permission.db.playableAsset.update({
      where: { id: assetId, state: { not: "READY" } },
      data: {
        ...input,
        ...(captions !== undefined ? { captions: jsonValue(captions) } : {}),
      },
    });
    return response(asset);
  } catch {
    return unavailable();
  }
}
