import sharp from "sharp";
import { z } from "zod";
import { auth, invalid, response, unavailable } from "../../_lib";
import { editTitle } from "../../publication";

const MAX_BYTES = 10 * 1024 * 1024;
// A small file can unpack to an enormous picture.
const MAX_PIXELS = 50_000_000;
// The file's own format must match its label. sharp reports AVIF as "heif".
const imageTypes = new Map([["image/jpeg", "jpeg"], ["image/png", "png"], ["image/webp", "webp"], ["image/avif", "heif"]]);
const cropSpecs = [
  ["POSTER", 600, 900],
  ["LANDSCAPE", 1280, 720],
  ["HERO_MOBILE", 720, 1280],
  ["SQUARE", 800, 800],
] as const;

export async function POST(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.artwork.upload");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!z.uuid().safeParse(titleId).success) return invalid();
  try {
    const form = await request.formData();
    const file = form.get("file");
    const altText = z
      .string()
      .trim()
      .min(1)
      .max(500)
      .safeParse(form.get("altText") ?? "");
    if (
      !(file instanceof File) ||
      !altText.success ||
      !imageTypes.has(file.type) ||
      file.size <= 0 ||
      file.size > MAX_BYTES
    ) {
      return invalid();
    }
    const original = Buffer.from(await file.arrayBuffer());
    const source = sharp(original, { failOn: "none" });
    const metadata = await source.metadata().catch(() => null);
    if (!metadata?.width || !metadata.height || metadata.format !== imageTypes.get(file.type) ||
        metadata.width * metadata.height > MAX_PIXELS) return invalid();
    const crops = await Promise.all(
      cropSpecs.map(async ([kind, width, height]) => ({
        kind,
        width,
        height,
        bytes: await sharp(original, { failOn: "none" })
          .rotate()
          .resize(width, height, {
            fit: "cover",
            position: "attention",
          })
          .webp({ quality: 82 })
          .toBuffer(),
      })),
    );
    const { width, height } = metadata;
    const artwork = await editTitle(permission, titleId, "artwork.create", (tx) =>
      tx.artwork.create({
        data: {
          titleId,
          altText: altText.data,
          original,
          originalMime: file.type,
          width,
          height,
          crops: {
            create: crops.map((crop) => ({
              ...crop,
              altText: altText.data,
              mime: "image/webp",
            })),
          },
        },
        include: { crops: true },
      }),
    );
    if (artwork instanceof Response) return artwork;
    return response(
      {
        id: artwork.id,
        altText: artwork.altText,
        originalMime: artwork.originalMime,
        width: artwork.width,
        height: artwork.height,
        originalUrl: `/api/v1/admin/library/artwork/${artwork.id}/original`,
        crops: artwork.crops.map((crop) => ({
          id: crop.id,
          kind: crop.kind,
          altText: crop.altText,
          width: crop.width,
          height: crop.height,
          mime: crop.mime,
          url: `/api/v1/admin/library/artwork/${artwork.id}/${crop.kind.toLowerCase()}`,
        })),
      },
      201,
    );
  } catch {
    return unavailable();
  }
}
