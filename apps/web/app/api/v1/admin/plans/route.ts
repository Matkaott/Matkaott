import "server-only";
import { PlanError, StalePlanError } from "./service";
import { z } from "zod";
import { apiError } from "../../errors";
import { authorize } from "../staff";
import { adminPlans, planInput, reorderPlans, savePlan } from "./service";

const invalid = () => apiError({ code: "INVALID_REQUEST" });
const unavailable = () => apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });

async function body(request: Request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return null;
  return request.json().catch(() => null);
}

export async function GET(request: Request) {
  const auth = await authorize(request, "plans.manage", "plans.read");
  if (auth instanceof Response) return auth;
  try {
    return Response.json(await adminPlans(auth.db), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, "plans.manage", "plans.create");
  if (auth instanceof Response) return auth;
  const raw = await body(request);
  if (!raw || typeof raw !== "object") return invalid();
  const reorder = z.object({ order: z.array(z.uuid()).min(1) }).safeParse(raw);
  if (reorder.success) {
    try {
      return Response.json(await reorderPlans(auth.db, auth.staffId, reorder.data.order));
    } catch (error) {
      return Response.json(
        {
          error: {
            code: "INVALID_REQUEST",
            message: error instanceof PlanError ? error.message : "Invalid order",
          },
        },
        { status: 400 },
      );
    }
  }
  const parsed = planInput.safeParse(raw);
  if (!parsed.success) return invalid();
  try {
    return Response.json(await savePlan(auth.db, auth.staffId, parsed.data), {
      status: 201,
    });
  } catch (error) {
    return Response.json(
      {
        error: {
          code: error instanceof StalePlanError ? "STALE_VERSION" : "INVALID_REQUEST",
          message: error instanceof PlanError ? error.message : "Invalid plan",
        },
      },
      { status: error instanceof StalePlanError ? 409 : 400 },
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await authorize(request, "plans.manage", "plans.update");
  if (auth instanceof Response) return auth;
  const raw = await body(request);
  const parsed = planInput.safeParse(raw);
  if (!parsed.success) return invalid();
  try {
    return Response.json(await savePlan(auth.db, auth.staffId, parsed.data));
  } catch (error) {
    return Response.json(
      {
        error: {
          code: error instanceof StalePlanError ? "STALE_VERSION" : "INVALID_REQUEST",
          message: error instanceof PlanError ? error.message : "Invalid plan",
        },
      },
      { status: error instanceof StalePlanError ? 409 : 400 },
    );
  }
}
