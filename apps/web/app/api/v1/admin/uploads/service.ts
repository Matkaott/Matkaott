import "server-only";
import { createVideo, deleteVideo, type Library, signUpload } from "@matka/bunny";
import { uploadRequest, uploadResponse } from "@matka/contracts/v1";
import { auditTitle } from "@matka/database/title";
import { apiError } from "../../errors";
import { denied, invalid, json, response, unavailable } from "../library/_lib";
import { denyRelease, editTitle, needsPublisher } from "../library/publication";
import { authorize } from "../staff";

// Bunny accepts a permission until it expires, even once the video is ready, so it must not last long.
// It also discards an unfinished upload when the permission that began it expires.
const uploadSeconds = 3600;
const action = "asset.upload";

// Authorizes one asset's file. An unfinished upload continues with the same video,
// and a failed one starts again with a new video.
export async function authorizeUpload(request: Request, library: Library) {
  const staff = await authorize(request, "media.upload", "admin.upload.request");
  if (staff instanceof Response) return staff;
  const input = uploadRequest.safeParse(await json(request));
  if (!input.success) return invalid();
  const { db, staffId, permissions } = staff;
  const title = { select: { id: true, state: true, revision: true } };
  try {
    const asset = await db.playableAsset.findUnique({
      where: { id: input.data.assetId },
      include: { title, episode: { select: { season: { select: { title } } } } },
    });
    const owner = asset?.title ?? asset?.episode?.season.title;
    if (!asset || !owner || !["PENDING", "UPLOADING", "FAILED"].includes(asset.state) ||
        (asset.providerLibraryId && asset.providerLibraryId !== library.id)) return invalid();
    if (needsPublisher(owner.state) && !permissions.has("publish.write")) {
      await denyRelease(db, staffId, owner.id, action, owner.revision);
      return denied();
    }
    let videoId = asset.state === "FAILED" ? null : asset.providerVideoId;
    if (videoId) {
      await auditTitle(db, staffId, owner.id, action, "Resumed upload", { revision: owner.revision });
    } else {
      // Titles stay private, so the provider only sees our asset ID.
      const created = await createVideo(library, asset.id).catch(() => null);
      if (!created) {
        await auditTitle(db, staffId, owner.id, action, "Upload provider unavailable",
          { revision: owner.revision }, "FAILURE");
        return unavailable();
      }
      try {
        const linked = await editTitle(staff, owner.id, action, async (tx) => {
          const { state, providerVideoId } = asset;
          const { count } = await tx.playableAsset.updateMany({
            where: { id: asset.id, state, providerVideoId },
            data: { state: "PENDING", providerLibraryId: library.id, providerVideoId: created },
          });
          if (!count) throw new AssetChanged();
        });
        if (linked instanceof Response) {
          await discard(library, created);
          return linked;
        }
      } catch (error) {
        await discard(library, created);
        if (error instanceof AssetChanged) return apiError({ code: "STALE_REVISION" });
        throw error;
      }
      videoId = created;
    }
    const expires = Math.floor(Date.now() / 1000) + uploadSeconds;
    return response(uploadResponse.parse(signUpload(library, videoId, expires)), 201);
  } catch {
    return unavailable();
  }
}

// Someone else linked a video first. Asking again joins their upload.
class AssetChanged extends Error {}

// Removes a video nothing points to. A leftover one costs storage but harms nothing.
const discard = (library: Library, videoId: string) => deleteVideo(library, videoId).catch(() => {});
