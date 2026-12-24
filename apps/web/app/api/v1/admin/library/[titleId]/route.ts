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
} from "../_lib";
import { editTitle } from "../publication";

const id = z.uuid();

export async function GET(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.read");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!id.safeParse(titleId).success) return invalid();
  try {
    const { missingRequirements } = await import("@matka/database/title");
    const title = await permission.db.title.findUnique({
      where: { id: titleId },
      include: titleInclude(),
    });
    if (!title) return invalid();
    const missing = await missingRequirements(permission.db, titleId);
    return response({ ...titleSummary(title), missing });
  } catch {
    return unavailable();
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ titleId: string }> }) {
  const permission = await auth(request, "admin.library.update");
  if (permission instanceof Response) return permission;
  const { titleId } = await context.params;
  if (!id.safeParse(titleId).success) return invalid();
  const parsed = titleInput.partial().safeParse(await json(request));
  if (!parsed.success) return invalid();
  try {
    const { rights, credits, ...input } = parsed.data;
    const edited = await editTitle(permission, titleId, "update", async (tx) => {
      if (rights) {
        await tx.titleRight.deleteMany({ where: { titleId } });
      }
      await tx.title.update({
        where: { id: titleId },
        data: {
          ...input,
          ...(credits !== undefined ? { credits: jsonValue(credits) } : {}),
          rights: rights ? { create: rights } : undefined,
        },
      });
    });
    if (edited instanceof Response) return edited;
    const title = await permission.db.title.findUniqueOrThrow({
      where: { id: titleId },
      include: titleInclude(),
    });
    return response(titleSummary(title));
  } catch {
    return unavailable();
  }
}
