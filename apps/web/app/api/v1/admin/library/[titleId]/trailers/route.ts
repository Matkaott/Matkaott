import { z } from "zod";
import { auth, invalid, json, jsonValue, response, trailerInput, unavailable } from "../../_lib";
import { editTitle } from "../../publication";

export async function POST(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.trailer.create");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!z.uuid().safeParse(titleId).success) return invalid();
  const parsed = trailerInput.safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const { approvedForPreview, captions, ...assetInput } = parsed.data;
    if (assetInput.state === "READY" || approvedForPreview) return invalid();
    const trailer = await editTitle(permission, titleId, "trailer.create", async (tx) => {
      const asset = await tx.playableAsset.create({
        data: {
          ...assetInput,
          ...(captions !== undefined ? { captions: jsonValue(captions) } : {}),
          titleId,
        },
      });
      return tx.trailer.create({
        data: {
          titleId,
          assetId: asset.id,
          approvedForPreview: approvedForPreview ?? false,
        },
        include: { asset: true },
      });
    });
    return trailer instanceof Response ? trailer : response(trailer, 201);
  } catch {
    return unavailable();
  }
}
