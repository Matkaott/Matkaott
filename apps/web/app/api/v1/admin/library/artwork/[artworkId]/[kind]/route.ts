import { z } from "zod";
import { authorize } from "../../../../staff";
import { invalid } from "../../../_lib";

const kinds = new Set(["poster", "landscape", "hero_mobile", "square"]);

export async function GET(
  request: Request,
  context: { params: Promise<{ artworkId: string; kind: string }> },
) {
  const permission = await authorize(request, "catalogue.read", "admin.library.artwork.read");
  if (permission instanceof Response) return permission;
  const { artworkId, kind } = await context.params;
  if (!z.uuid().safeParse(artworkId).success || (kind !== "original" && !kinds.has(kind))) return invalid();
  try {
    const artwork = await permission.db.artwork.findUnique({
      where: { id: artworkId },
      include: { crops: true },
    });
    if (!artwork) return invalid();
    const crop = kind === "original" ? null : artwork.crops.find((item) => item.kind.toLowerCase() === kind);
    if (kind !== "original" && !crop) return invalid();
    const bytes = crop?.bytes ?? artwork.original;
    const mime = crop?.mime ?? artwork.originalMime;
    return new Response(bytes, {
      headers: {
        "Content-Type": mime,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, no-store, max-age=0",
        Vary: "Cookie",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return invalid();
  }
}
