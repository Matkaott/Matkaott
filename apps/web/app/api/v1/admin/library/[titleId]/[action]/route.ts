import { scheduleTitleRequest, titleActionRequest, titleActions } from "@matka/contracts/v1";
import { z } from "zod";
import { authorize } from "../../../staff";
import { invalid, json, unavailable } from "../../_lib";
import { changeState } from "../../publication";

const params = z.object({ titleId: z.uuid(), action: z.enum(titleActions) });

export async function POST(
  request: Request,
  context: { params: Promise<{ titleId: string; action: string }> },
) {
  const target = params.safeParse(await context.params);
  if (!target.success) return invalid();
  const { titleId, action } = target.data;
  const permission = await authorize(
    request,
    action === "submit" ? "catalogue.write" : "publish.write",
    `admin.library.${action}`,
  );
  if (permission instanceof Response) return permission;
  const schema = action === "schedule" ? scheduleTitleRequest : titleActionRequest;
  const input = schema.safeParse(await json(request));
  if (!input.success) return invalid();
  return changeState(permission, titleId, action, input.data).catch(unavailable);
}
