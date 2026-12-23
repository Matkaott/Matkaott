import { z } from "zod";
import { auth, createAsset, invalid } from "../../_lib";

export async function POST(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.asset.create");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!z.uuid().safeParse(titleId).success) return invalid();
  return createAsset(request, permission, { titleId });
}
