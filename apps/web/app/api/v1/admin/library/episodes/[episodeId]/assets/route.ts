import { z } from "zod";
import { auth, createAsset, invalid } from "../../../_lib";

export async function POST(request: Request, context: { params: Promise<{ episodeId: string }> }) {
  const permission = await auth(request, "admin.library.asset.create");
  if (permission instanceof Response) return permission;
  const { episodeId } = await context.params;
  if (!z.uuid().safeParse(episodeId).success) return invalid();
  return createAsset(request, permission, { episodeId });
}
