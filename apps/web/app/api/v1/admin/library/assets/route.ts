import { auth, createAsset } from "../_lib";

export async function POST(request: Request) {
  const permission = await auth(request, "admin.library.asset.create");
  if (permission instanceof Response) return permission;
  return createAsset(request, permission);
}
