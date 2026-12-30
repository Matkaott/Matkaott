import { bunnyLibrary } from "@matka/bunny";
import { authorize } from "../staff";
import { apiError } from "../../errors";

async function workspace(request: Request) {
  const auth = await authorize(request, null, "staff.workspace");
  if (auth instanceof Response) return auth;
  let theme = auth.theme;
  if (request.method === "POST") {
    const body = await request.json().catch(() => null);
    if (body?.theme !== "light" && body?.theme !== "dark") return apiError({ code: "INVALID_REQUEST" });
    theme = body.theme;
    await auth.db.staffIdentity.update({ where: { id: auth.staffId }, data: { theme } });
  }
  return Response.json(
    {
      development: process.env.MATKA_ENV === "development",
      uploads: bunnyLibrary() !== null,
      theme,
      name: auth.displayName,
      permissions: [...auth.permissions],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
export { workspace as GET, workspace as POST };
