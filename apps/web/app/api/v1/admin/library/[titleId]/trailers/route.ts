import { z } from "zod";
import { auth, invalid, json, jsonValue, response, trailerInput, unavailable } from "../../_lib";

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
    const trailer = await permission.db.$transaction(async (tx) => {
      const title = await tx.title.findUnique({
        where: { id: titleId },
        select: { id: true },
      });
      if (!title) return null;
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
    return trailer ? response(trailer, 201) : invalid();
  } catch {
    return unavailable();
  }
}
