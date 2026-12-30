import { z } from "zod";
import { auth, invalid, json, response, unavailable } from "../../_lib";

const input = z.strictObject({ approvedForPreview: z.boolean() });

export async function PATCH(request: Request, context: { params: Promise<{ trailerId: string }> }) {
  const permission = await auth(request, "admin.library.trailer.approve");
  if (permission instanceof Response) return permission;
  const { trailerId } = await context.params;
  if (!z.uuid().safeParse(trailerId).success) return invalid();
  const parsed = input.safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const trailer = await permission.db.$transaction(async (tx) => {
      const current = await tx.trailer.findUnique({
        where: { id: trailerId },
        include: { asset: true, title: { select: { state: true } } },
      });
      if (!current) return null;
      if (
        parsed.data.approvedForPreview &&
        (current.asset.state !== "READY" ||
          !current.asset.providerLibraryId ||
          !current.asset.providerVideoId ||
          !["READY", "SCHEDULED", "PUBLISHED"].includes(current.title.state))
      )
        return null;
      return tx.trailer.update({
        where: { id: trailerId },
        data: parsed.data,
        include: { asset: true },
      });
    });
    return trailer ? response(trailer) : invalid();
  } catch {
    return unavailable();
  }
}
