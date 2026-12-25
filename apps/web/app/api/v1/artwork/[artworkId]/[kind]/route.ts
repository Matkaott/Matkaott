import { artworkKinds } from "@matka/contracts/v1";
import { z } from "zod";
import { apiError } from "../../../errors";
import { viewerAccount } from "../../../viewer";
import { viewerCrop } from "../../service";

const params = z.strictObject({ artworkId: z.uuid(), kind: z.enum(artworkKinds) });

export async function GET(request: Request, context: { params: Promise<{ artworkId: string; kind: string }> }) {
  try {
    if (!(await viewerAccount(request))) return apiError({ code: "FORBIDDEN" });
    const input = params.safeParse(await context.params);
    if (!input.success) return apiError({ code: "INVALID_REQUEST" });
    const { db } = await import("@matka/database");
    const crop = await viewerCrop(db, input.data.artworkId, input.data.kind);
    if (!crop) return apiError({ code: "INVALID_REQUEST" });
    return new Response(crop.bytes, {
      headers: { "Content-Type": crop.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  }
}
