import "server-only";
import type { Prisma } from "@matka/database";
import { z } from "zod";
import { apiError } from "../../errors";
import { authorize } from "../staff";
import { editTitle, type Staff } from "./publication";

export const titleInput = z.strictObject({
  name: z.string().trim().min(1).max(300),
  format: z.enum(["SERIES", "MOVIE", "SHORT_FILM"]),
  synopsis: z.string().trim().max(10000).nullable().optional(),
  rating: z.string().trim().max(40).nullable().optional(),
  ratingAdvice: z.string().trim().max(500).nullable().optional(),
  genres: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  languages: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  descriptors: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  credits: z.record(z.string(), z.string()).nullable().optional(),
  indiaAvailable: z.boolean().optional(),
  rights: z
    .array(
      z
        .strictObject({
          territory: z
            .string()
            .trim()
            .regex(/^[A-Z]{2,3}$/),
          startsAt: z.coerce.date(),
          endsAt: z.coerce.date().nullable().optional(),
        })
        .refine((r) => !r.endsAt || r.endsAt > r.startsAt),
    )
    .max(100)
    .optional(),
});

export const seasonInput = z.strictObject({
  number: z.int().positive(),
  name: z.string().trim().max(300).nullable().optional(),
});

export const episodeInput = z.strictObject({
  number: z.int().positive(),
  name: z.string().trim().max(300).nullable().optional(),
  synopsis: z.string().trim().max(10000).nullable().optional(),
});

export const assetInput = z.strictObject({
  titleId: z.uuid().optional(),
  episodeId: z.uuid().optional(),
  providerLibraryId: z.string().trim().min(1).max(300).nullable().optional(),
  providerVideoId: z.string().trim().min(1).max(300).nullable().optional(),
  state: z.enum(["PENDING", "UPLOADING", "PROCESSING", "READY", "FAILED", "WITHDRAWN"]).optional(),
  captions: z.record(z.string(), z.string()).nullable().optional(),
  durationSeconds: z.int().positive().nullable().optional(),
});

export const trailerInput = z.strictObject({
  providerLibraryId: z.string().trim().min(1).max(300).nullable().optional(),
  providerVideoId: z.string().trim().min(1).max(300).nullable().optional(),
  state: z.enum(["PENDING", "UPLOADING", "PROCESSING", "READY", "FAILED", "WITHDRAWN"]).optional(),
  captions: z.record(z.string(), z.string()).nullable().optional(),
  durationSeconds: z.int().positive().nullable().optional(),
  approvedForPreview: z.boolean().optional(),
});

export async function episodeTitle({ db }: Staff, id: string | undefined) {
  const episode = await db.episode.findUnique({
    where: { id },
    select: { season: { select: { titleId: true } } },
  });
  return episode?.season.titleId;
}

export async function seasonTitle({ db }: Staff, id: string) {
  return (await db.season.findUnique({ where: { id }, select: { titleId: true } }))?.titleId;
}

export async function createAsset(
  request: Request,
  permission: Staff,
  fixed: { titleId?: string; episodeId?: string } = {},
) {
  const parsed = assetInput.safeParse(await json(request));
  if (!parsed.success) return invalid();
  if (parsed.data.state === "READY") return invalid();
  const { captions, ...assetData } = parsed.data;
  const input = {
    ...assetData,
    ...(captions !== undefined ? { captions: jsonValue(captions) } : {}),
    ...fixed,
  };
  if (Boolean(input.titleId) === Boolean(input.episodeId)) return invalid();
  try {
    const titleId = input.titleId ?? (await episodeTitle(permission, input.episodeId));
    const asset = await editTitle(permission, titleId, "asset.create", (tx) =>
      tx.playableAsset.create({ data: input }),
    );
    return asset instanceof Response ? asset : response(asset, 201);
  } catch {
    return unavailable();
  }
}

export const invalid = () => apiError({ code: "INVALID_REQUEST" });
export const unavailable = () => apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
export const denied = () => apiError({ code: "FORBIDDEN" });

export function jsonValue(value: Record<string, string> | null | undefined) {
  return value as unknown as Prisma.InputJsonObject | undefined;
}

export async function json(request: Request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return null;
  return request.json().catch(() => null);
}

export async function auth(request: Request, action: string) {
  return authorize(request, request.method === "GET" ? "catalogue.read" : "catalogue.write", action);
}

export function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

type LibraryCrop = {
  id: string;
  kind: string;
  altText: string;
  mime: string;
  width: number;
  height: number;
};
type LibraryArtwork = {
  id: string;
  altText: string;
  originalMime: string;
  width: number;
  height: number;
  createdAt: Date;
  crops?: LibraryCrop[];
};
type LibraryEpisode = {
  id: string;
  number: number;
  name: string | null;
  synopsis: string | null;
  assets?: unknown[];
};
type LibrarySeason = {
  id: string;
  number: number;
  name: string | null;
  episodes?: LibraryEpisode[];
};
type LibraryTitle = {
  id: string;
  name: string;
  format: string;
  synopsis: string | null;
  rating: string | null;
  ratingAdvice: string | null;
  genres: string[];
  languages: string[];
  descriptors: string[];
  credits: unknown;
  indiaAvailable: boolean;
  state: string;
  revision: number;
  publishAt: Date | null;
  revisions?: {
    revision: number;
    action: string;
    note: string | null;
    createdAt: Date;
    staff: { displayName: string } | null;
  }[];
  seasons?: LibrarySeason[];
  assets?: unknown[];
  trailers?: unknown[];
  rights?: unknown[];
  artworks?: LibraryArtwork[];
  createdAt: Date;
  updatedAt: Date;
};

export function titleSummary(input: unknown) {
  const title = input as LibraryTitle;
  return {
    id: title.id,
    name: title.name,
    format: title.format,
    synopsis: title.synopsis,
    rating: title.rating,
    ratingAdvice: title.ratingAdvice,
    genres: title.genres,
    languages: title.languages,
    descriptors: title.descriptors,
    credits: title.credits,
    indiaAvailable: title.indiaAvailable,
    state: title.state,
    revision: title.revision,
    publishAt: title.publishAt,
    history: title.revisions?.map(({ staff, ...entry }) => ({
      ...entry,
      editor: staff?.displayName ?? "System",
    })),
    seasons: title.seasons?.map((season) => ({
      id: season.id,
      number: season.number,
      name: season.name,
      episodes: season.episodes?.map((episode) => ({
        id: episode.id,
        number: episode.number,
        name: episode.name,
        synopsis: episode.synopsis,
        assets: episode.assets,
      })),
    })),
    assets: title.assets,
    trailers: title.trailers,
    rights: title.rights,
    artworks: title.artworks?.map((artwork) => ({
      id: artwork.id,
      altText: artwork.altText,
      originalMime: artwork.originalMime,
      width: artwork.width,
      height: artwork.height,
      createdAt: artwork.createdAt,
      crops: artwork.crops?.map((crop) => ({
        id: crop.id,
        kind: crop.kind,
        altText: crop.altText,
        mime: crop.mime,
        width: crop.width,
        height: crop.height,
        url: `/api/v1/admin/library/artwork/${artwork.id}/${crop.kind.toLowerCase()}`,
      })),
      originalUrl: `/api/v1/admin/library/artwork/${artwork.id}/original`,
    })),
    createdAt: title.createdAt,
    updatedAt: title.updatedAt,
  };
}

export function titleInclude() {
  return {
    seasons: {
      orderBy: { number: "asc" as const },
      include: {
        episodes: {
          orderBy: { number: "asc" as const },
          include: { assets: true },
        },
      },
    },
    assets: true,
    trailers: { include: { asset: true } },
    revisions: {
      orderBy: { revision: "desc" as const },
      take: 20,
      omit: { titleId: true, staffId: true },
      include: { staff: { select: { displayName: true } } },
    },
    rights: true,
    artworks: {
      orderBy: { createdAt: "desc" as const },
      omit: { original: true },
      include: { crops: { omit: { bytes: true } } },
    },
  } as const;
}
