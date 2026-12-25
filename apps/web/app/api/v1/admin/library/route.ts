import { z } from "zod";
import {
  auth,
  invalid,
  json,
  jsonValue,
  response,
  titleInclude,
  titleInput,
  titleSummary,
  unavailable,
} from "./_lib";
import { recordCreation } from "./publication";

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  format: z.enum(["SERIES", "MOVIE", "SHORT_FILM"]).optional(),
  state: z.enum(["DRAFT", "REVIEW", "READY", "SCHEDULED", "PUBLISHED", "WITHDRAWN"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function GET(request: Request) {
  const permission = await auth(request, "admin.library.list");
  if (permission instanceof Response) return permission;
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = listQuery.safeParse(params);
  if (!parsed.success) return invalid();
  try {
    const { q, format, state, limit, offset } = parsed.data;
    const rows = await permission.db.title.findMany({
      where: {
        ...(q ? { name: { contains: q, mode: "insensitive" } } : {}),
        ...(format ? { format } : {}),
        ...(state ? { state } : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      skip: offset,
      take: limit + 1,
      include: {
        artworks: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            crops: { where: { kind: "POSTER" }, select: { id: true } },
          },
        },
        _count: {
          select: {
            seasons: true,
            assets: true,
            trailers: true,
            artworks: true,
          },
        },
      },
    });
    return response({
      items: rows.slice(0, limit).map(({ artworks, ...row }) => ({
        ...row,
        posterUrl: artworks[0]?.crops.length
          ? `/api/v1/admin/library/artwork/${artworks[0].id}/poster`
          : null,
      })),
      page: {
        limit,
        offset,
        nextOffset: rows.length > limit ? offset + limit : null,
      },
    });
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  const permission = await auth(request, "admin.library.create");
  if (permission instanceof Response) return permission;
  const parsed = titleInput.safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const { rights, credits, ...input } = parsed.data;
    const title = await permission.db.$transaction(async (tx) => {
      const { id } = await tx.title.create({
        data: {
          ...input,
          ...(credits !== undefined ? { credits: jsonValue(credits) } : {}),
          rights: rights ? { create: rights } : undefined,
        },
      });
      await recordCreation(tx, permission.staffId, id);
      return tx.title.findUniqueOrThrow({
        where: { id },
        include: titleInclude(),
      });
    });
    return response(titleSummary(title), 201);
  } catch {
    return unavailable();
  }
}
