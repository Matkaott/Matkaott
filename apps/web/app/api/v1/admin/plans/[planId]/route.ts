import "server-only";
import { PlanError, StalePlanError } from "../service";
import { z } from "zod";
import { apiError } from "../../../errors";
import { authorize } from "../../staff";
import { setPlanState } from "../service";

const invalid = () => apiError({ code: "INVALID_REQUEST" });

export async function PATCH(request: Request, context: { params: Promise<{ planId: string }> }) {
  const auth = await authorize(request, "plans.manage", "plans.state");
  if (auth instanceof Response) return auth;
  const { planId } = await context.params;
  if (!z.uuid().safeParse(planId).success) return invalid();
  const raw = await request.json().catch(() => null);
  const parsed = z
    .object({ archived: z.boolean(), version: z.int().nonnegative().optional() })
    .safeParse(raw);
  if (!parsed.success) return invalid();
  try {
    return Response.json(
      await setPlanState(auth.db, auth.staffId, planId, parsed.data.archived, parsed.data.version),
    );
  } catch (error) {
    return Response.json(
      {
        error: {
          code: error instanceof StalePlanError ? "STALE_VERSION" : "INVALID_REQUEST",
          message: error instanceof PlanError ? error.message : "Invalid state",
        },
      },
      { status: error instanceof StalePlanError ? 409 : 400 },
    );
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ planId: string }> }) {
  const auth = await authorize(request, "plans.manage", "plans.archive");
  if (auth instanceof Response) return auth;
  const { planId } = await context.params;
  if (!z.uuid().safeParse(planId).success) return invalid();
  try {
    return Response.json(await setPlanState(auth.db, auth.staffId, planId, true));
  } catch (error) {
    return Response.json(
      {
        error: {
          code: "INVALID_REQUEST",
          message: error instanceof PlanError ? error.message : "Invalid state",
        },
      },
      { status: 400 },
    );
  }
}
